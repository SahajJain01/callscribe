// Text merging and caption tracking shared by every platform adapter.
// Classic script (content scripts cannot import modules); also loadable from Node for tests.
(function (root) {
  "use strict"

  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim()
  // Scripts written without spaces between words: each character (with its marks) is a token.
  const NO_SPACE = "\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}"
  const TOKEN = new RegExp(`[${NO_SPACE}]\\p{M}*|[^\\s${NO_SPACE}]+`, "gu")
  const NO_SPACE_CHAR = new RegExp(`[${NO_SPACE}]`, "u")
  const key = (w) => w.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{M}\p{N}']+/gu, "")
  // Letters and digits only: compares renderings that differ in spacing, punctuation, case, hyphens.
  const ck = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "")
  // Tokens with a non-empty key, and where each starts in s (to cut s without re-joining tokens).
  function toks(s) {
    const out = []
    for (const m of s.matchAll(TOKEN)) {
      const k = key(m[0])
      if (k) out.push({ k, i: m.index })
    }
    return out
  }
  const keys = (s) => toks(norm(s)).map((t) => t.k)
  // Joining two pieces of text: no space between characters of scripts written without spaces.
  const join = (a, b) => (NO_SPACE_CHAR.test(a.slice(-1)) || NO_SPACE_CHAR.test(b[0]) ? a + b : a + " " + b)

  // How many of b's first n tokens line up with a starting at i (case/punctuation-insensitive).
  function matchAt(a, i, b, n) {
    let hits = 0
    for (let j = 0; j < n; j++) if (i + j < a.length && a[i + j] === b[j]) hits++
    return hits
  }

  // Share of a's tokens from i on that b repeats in order from its start, allowing a word or two
  // inserted, dropped or re-recognised along the way.
  function tailAgreement(a, i, b) {
    let x = i, y = 0, hits = 0
    while (x < a.length && y < b.length) {
      if (a[x] === b[y]) {
        hits++
        x++
        y++
        continue
      }
      let step = false
      for (let s = 1; s <= 2 && !step; s++) {
        if (a[x + s] === b[y]) { x += s; step = true }
        else if (a[x] === b[y + s]) { y += s; step = true }
      }
      if (!step) { x++; y++ }
    }
    return hits / (a.length - i)
  }

  // Smallest edit distance between a and any prefix of b (b may run on past a).
  function prefixDistance(a, b) {
    a = a.slice(0, 200)
    b = b.slice(0, a.length * 2 + 20)
    let row = Array.from({ length: b.length + 1 }, (_, j) => j)
    for (let i = 1; i <= a.length; i++) {
      const next = [i]
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      row = next
    }
    return Math.min(...row)
  }

  /**
   * No anchor between prev and next. Is next still a re-rendering of the same speech (numbers
   * written as digits, a filler or hyphen removed, the first word corrected)? A caption UI that
   * reuses a row for a new sentence shares none of this with it.
   */
  function reRendered(pk, nk, pc, nc) {
    // Mostly the same letters, allowing for a correction or two.
    if (pc.length >= 3 && 1 - prefixDistance(pc, nc) / pc.length >= 0.6) return true
    // The same opening letters (one word re-recognised: "I think" -> "I thought so").
    let common = 0
    while (common < pc.length && pc[common] === nc[common]) common++
    if (common >= 3 && common >= pc.length * 0.4) return true
    // prev's last two words appear early in next: the start was re-rendered, the rest carried on.
    if (pk.length >= 2) {
      const a = pk[pk.length - 2], b = pk[pk.length - 1]
      for (let j = 0; j + 1 < Math.min(nk.length, pk.length + 4); j++) if (nk[j] === a && nk[j + 1] === b) return true
    }
    return false
  }

  /**
   * Merge the latest rendering of a caption row into what we already hold for it.
   * Caption UIs grow a row as speech arrives, re-punctuate and fix earlier words as
   * recognition improves, and some trim the front of long rows. Find where the new
   * rendering starts inside the old one (fuzzy, token-level) and splice it in there.
   * Tokens are words, or single characters in scripts written without spaces (CJK, Thai).
   */
  function mergeText(prev, next) {
    return mergeRow(prev, next).text
  }

  // { text, appended }: appended = next was taken as new speech after prev, not a re-rendering of it.
  function mergeRow(prev, next) {
    prev = norm(prev)
    next = norm(next)
    if (!prev) return { text: next }
    if (!next || next === prev) return { text: prev }
    const pc = ck(prev), nc = ck(next)
    // The row grew, or was re-punctuated/re-spaced: newest wins. A shorter rendering is stale.
    if (nc.startsWith(pc)) return { text: next }
    if (pc.startsWith(nc)) return { text: prev }

    const pt = toks(prev), nt = toks(next)
    const pk = pt.map((t) => t.k), nk = nt.map((t) => t.k)
    if (!pk.length || !nk.length) return { text: join(prev, next), appended: true }
    const n = Math.min(6, nk.length)
    const need = n <= 2 ? n : n - 1 // allow one corrected token in the probe

    // A full re-rendering (same start, similar or greater length): newest wins. When next is
    // shorter it must line up with prev all along, or it would drop prev's later text.
    const m0 = Math.min(n, pk.length)
    if (matchAt(pk, 0, nk, m0) >= (m0 <= 2 ? m0 : m0 - 1) && nk.length >= pk.length * 0.6) {
      if (nk.length >= pk.length || matchAt(pk, 0, nk, nk.length) >= nk.length - Math.max(1, Math.floor(nk.length / 5))) return { text: next }
    }

    // Find where next begins inside prev; prefer the latest match (front-trimmed rows).
    let at = -1
    for (let i = pk.length - 1; i >= 1; i--) {
      const w = Math.min(n, pk.length - i)
      if (w < Math.min(3, n)) {
        // Only the last two words of prev are left to overlap: accept an exact two-word overlap.
        if (w === 2 && n >= 2 && pk[i].length > 1 && pk[i + 1].length > 1 && matchAt(pk, i, nk, 2) === 2) {
          at = i
          break
        }
        continue
      }
      // Near the end of prev only a short overlap is visible: require it exactly.
      if (matchAt(pk, i, nk, w) >= (w < n ? w : need)) {
        at = i
        break
      }
    }
    // That latest match can be wrong for a front-trimmed long row whose new first words also
    // occur earlier in prev ("Yeah. Yeah. Yeah.", a phrase said twice): anchoring there copies
    // everything after it again. A trimmed row holds all of prev's tail, so prefer the earliest
    // match where the rest of prev lines up with next (live Meet, 2026-11-10).
    if (at > 0) {
      for (let i = 1; i < at; i++) {
        if (pk.length - i > nk.length + 2) continue // prev's tail is longer than next: not a trim
        if (matchAt(pk, i, nk, n) < need) continue
        if (tailAgreement(pk, i, nk) >= 0.85) {
          at = i
          break
        }
      }
    }
    if (at > 0) {
      // Entirely inside prev already (stale fragment)?
      const covered = at + nk.length <= pk.length && matchAt(pk, at, nk, nk.length) >= nk.length - Math.floor(nk.length / 6)
      if (covered) return { text: prev }
      // A short row that lost its first word or two was re-rendered (a filler dropped); only
      // long rows get front-trimmed.
      if (at <= 2 && pk.length <= 6) return { text: next }
      return { text: prev.slice(0, pt[at].i) + next }
    }

    // No anchor: a re-rendering, or a genuinely different continuation.
    if (reRendered(pk, nk, pc, nc)) return { text: next }
    if (pc.includes(nc)) return { text: prev }
    return { text: join(prev, next), appended: true }
  }

  /**
   * One transcript from Meet's caption feed and the captions read from the page. Each source
   * may cover only part of the call (the feed starts late, or dies and CC takes over), so the
   * export is the union, and losing real speech is worse than a repeated fragment: when unsure,
   * both lines are kept.
   * - A page line is dropped only when the feed lines near it (within 3 s, same speaker) hold
   *   all of it, in order: the feed has better timing and speakers.
   * - Otherwise the page line is kept whole, and the feed lines it holds all of are dropped (the
   *   feed started late inside the row, or died mid-sentence).
   * "Holds all of" compares tokens in order (longest common subsequence) and counts only runs of
   * two or more tokens, so scattered shared words, or shared characters in scripts without
   * spaces (character pairs, in effect), don't make different speech the same. A long line may
   * differ in one token in ten inside it (a re-recognised word), never at its start or end and
   * never more than three tokens in a row (a missing sentence is not a re-recognised word).
   * A page token is used once: a feed line saying again what an earlier one matched is kept.
   * "Unknown…" and "You" match any speaker, and so do "Bob" and "Bob (Acme)"; the kept line shows
   * the fuller name. Sorted by start; extra fields are kept; the inputs are not changed.
   * A long page line (one person's long turn with CC on, past LONG_PAIR_CELLS) is not aligned
   * against its near feed lines joined: each feed line is found inside it (alignInPage), and the
   * page tokens they match are what the feed holds, so a pass costs time linear in its length.
   * stats (optional): { cells }, the alignment work done (see align); also keyed, the texts
   * tokenised in this pass (added to what it holds), and cacheSize and cacheCap, the alignment
   * cache's entries and limit when the pass ended.
   */
  const NEAR_MS = 3000
  const anyone = (s) => !s || /^unknown/i.test(s) || s === "You"
  const unnamed = (s) => !s || /^unknown/i.test(s)
  // "Bob (Acme)" -> "Bob": a trailing "(…)" (organisation, pronouns, guest) only one source shows.
  const bare = (s) => String(s || "").replace(/\s*\([^()]*\)$/, "").trim()
  const sameName = (a, b) => a === b || (Boolean(a) && Boolean(b) && (bare(a) === b || a === bare(b)))
  const sameSpeaker = (a, b) => sameName(a.speaker, b.speaker) || anyone(a.speaker) || anyone(b.speaker)
  // The name for a line both sources hold: a real name over an unnamed one, the fuller over the bare one.
  function fuller(a, b) {
    if (unnamed(a) && !anyone(b)) return b
    if (a !== b && sameName(a, b) && String(b).length > String(a).length) return b
    return a
  }
  // Token keys of a line, remembered: the same finished lines are compared on every save.
  // A text this long is mostly a page line still growing (one person's long turn, CC on): each
  // pass brings a new version, so it never enters the caches below; only its last few versions'
  // keys are kept, first in first out.
  // The key cache holds at least KEY_CACHE_MIN texts; a merge pass raises its limit to twice the
  // lines it is given, so a long call's lines all stay in it. Full, it is emptied whole.
  const LONG_TEXT = 2000
  const KEY_CACHE_MIN = 8192
  let keyCacheCap = KEY_CACHE_MIN
  let keyed = 0 // texts tokenised so far (a pass's stats.keyed is its share)
  const keyCache = new Map()
  const longKeys = new Map()
  function lineKeys(text) {
    const cache = text.length > LONG_TEXT ? longKeys : keyCache
    let k = cache.get(text)
    if (!k) {
      if (cache === longKeys && longKeys.size >= 16) longKeys.delete(longKeys.keys().next().value)
      if (cache === keyCache && keyCache.size >= keyCacheCap) keyCache.clear()
      keyed++
      k = keys(text)
      cache.set(text, k)
    }
    return k
  }
  // Alignment cost cap (tokens x tokens). Beyond it nothing counts as held, so both lines are kept.
  const MAX_CELLS = 2000000
  /**
   * Which of a's tokens b holds, in order: a's index -> index into b, or -1. Only runs of at
   * least two tokens that run together in both count (one token when a line has only one).
   * stats (optional): { cells }, increased by the size of each alignment computed.
   * endFrom (windows of a long line): end the match at the first token of b, from this index on,
   * where all of it is reached. Otherwise a's last word ("the", "we") is taken from a later copy
   * of it in the window, which cuts it off from the run it ends; and from this index on, so a
   * line said again ("and to") is not matched to an earlier copy inside the previous line.
   */
  function align(a, b, stats, endFrom) {
    const n = a.length, m = b.length
    const at = new Int32Array(n).fill(-1)
    if (!n || !m || n * m > MAX_CELLS) return at
    if (stats) stats.cells += n * m
    const w = m + 1
    const dp = new Uint32Array((n + 1) * w)
    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        dp[i * w + j] = a[i - 1] === b[j - 1] ? dp[(i - 1) * w + j - 1] + 1 : Math.max(dp[(i - 1) * w + j], dp[i * w + j - 1])
      }
    }
    let end = m
    if (endFrom !== undefined) {
      const full = dp[n * w + m]
      end = Math.min(m, Math.max(1, endFrom + 1))
      while (end < m && dp[n * w + end] < full) end++
    }
    const pairs = []
    for (let i = n, j = end; i > 0 && j > 0;) {
      if (a[i - 1] === b[j - 1] && dp[i * w + j] === dp[(i - 1) * w + j - 1] + 1) {
        pairs.push([i - 1, j - 1])
        i--
        j--
      } else if (dp[(i - 1) * w + j] >= dp[i * w + j - 1]) i--
      else j--
    }
    pairs.reverse()
    const minRun = Math.min(2, n, m)
    for (let s = 0; s < pairs.length;) {
      let e = s + 1
      while (e < pairs.length && pairs[e][0] === pairs[e - 1][0] + 1 && pairs[e][1] === pairs[e - 1][1] + 1) e++
      if (e - s >= minRun) for (let r = s; r < e; r++) at[pairs[r][0]] = pairs[r][1]
      s = e
    }
    return at
  }
  // Does b hold all of a? Up to one token in ten may differ inside a, never its first or last,
  // and never more than MAX_MISS_RUN in a row: the allowance is for re-recognised words, not for a
  // missing sentence (lost speech is worse than a repeated fragment).
  // A line of one or two tokens is only held by one about as short ("No." is not inside a long line).
  const MAX_MISS_RUN = 3
  function holds(at, bLength) {
    const n = at.length
    if (!n) return true
    if (n <= 2 && bLength > n + 2) return false
    if (at[0] < 0 || at[n - 1] < 0) return false
    let miss = 0, run = 0
    for (let i = 0; i < n; i++) {
      if (at[i] >= 0) run = 0
      else if (++run > MAX_MISS_RUN) return false
      else miss++
    }
    return miss <= Math.floor(n / 10)
  }
  // Alignments remembered: the overlay and every save compare the same finished lines again.
  // Not for long texts (see LONG_TEXT): a growing line would fill it with versions of itself.
  // It holds at least ALIGN_CACHE_MIN alignments; after a merge pass its limit is twice what that
  // pass looked up, so the next pass finds them all, and a short call brings it back to the floor.
  // Full, it is emptied whole.
  const ALIGN_CACHE_MIN = 4096
  let alignCacheCap = ALIGN_CACHE_MIN
  let lookups = 0 // cacheable alignTexts calls so far, hits and misses alike
  const alignCache = new Map()
  function alignTexts(aText, bTexts, stats) {
    const cacheable = aText.length <= LONG_TEXT && bTexts.every((t) => t.length <= LONG_TEXT)
    const id = cacheable ? aText + "\u0000" + bTexts.join("\u0001") : ""
    if (cacheable) lookups++
    let r = cacheable ? alignCache.get(id) : undefined
    if (!r) {
      const b = [].concat(...bTexts.map(lineKeys))
      r = { at: align(lineKeys(aText), b, stats), length: b.length }
      if (cacheable) {
        if (alignCache.size >= alignCacheCap) alignCache.clear()
        alignCache.set(id, r)
      }
    }
    return r
  }
  function holdsText(aText, bText, stats) {
    // Too few tokens in b to hold a (more than one in ten of a's would be missing): no need to align.
    const n = lineKeys(aText).length
    if (lineKeys(bText).length < n - Math.floor(n / 10)) return false
    const r = alignTexts(aText, [bText], stats)
    return holds(r.at, r.length)
  }
  /**
   * Finding a short line inside a much longer one (a feed line in one person's long page line).
   * Aligning against all of the long line would cost its whole length for every short line, and
   * the in-order match would scatter the short line's common words ("the", "to") over it. So
   * the short line's token pairs vote for where it starts in the long line (a pair index built
   * once per long line per pass), and it is aligned inside a window there only. Starts within
   * one vote of the best go to the one closest to where the previous short line ended.
   * A pair found more than PAIR_COMMON times in the long line (a repetitive row: "yeah yeah",
   * laughter, a recogniser loop) votes only with its occurrences within VOTE_BAND of that cursor,
   * and only once per short line however often the short line repeats it, so a pass stays
   * bounded. stats.votes counts the votes cast.
   */
  const PAIR_COMMON = 16
  const VOTE_BAND = (n) => 4 * n + 64
  // First index of the sorted list at or after x.
  function lowerBound(list, x) {
    let lo = 0, hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (list[mid] < x) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const muchLonger = (n, m) => m > 4 * n + 32
  function pairIndex(b) {
    const idx = new Map()
    for (let j = 0; j + 1 < b.length; j++) {
      const pair = b[j] + "\u0000" + b[j + 1]
      const at = idx.get(pair)
      if (at) at.push(j)
      else idx.set(pair, [j])
    }
    return idx
  }
  function alignInside(a, b, idx, cursor, stats) {
    const n = a.length
    const at = new Int32Array(n).fill(-1)
    const votes = new Map()
    const band = VOTE_BAND(n)
    let cast = 0
    const seen = new Set()
    for (let i = 0; i + 1 < n; i++) {
      const pair = a[i] + "\u0000" + a[i + 1]
      const hits = idx.get(pair)
      if (!hits) continue
      let from = 0, to = hits.length
      if (to > PAIR_COMMON) {
        // A common pair said again in the short line ("yeah yeah yeah") votes once.
        if (seen.has(pair)) continue
        seen.add(pair)
        from = lowerBound(hits, cursor - band)
        to = lowerBound(hits, cursor + band + 1)
      }
      for (let h = from; h < to; h++) votes.set(hits[h] - i, (votes.get(hits[h] - i) || 0) + 1)
      cast += to - from
    }
    if (stats) stats.votes = (stats.votes || 0) + cast
    if (!votes.size) return at // no pair in common: nothing is held
    let best = 0
    for (const v of votes.values()) best = Math.max(best, v)
    let start = 0, dist = Infinity
    for (const [s, v] of votes) {
      if (v >= best - 1 && Math.abs(s - cursor) < dist) {
        start = s
        dist = Math.abs(s - cursor)
      }
    }
    const lo = Math.max(0, start - (n + 8)), hi = Math.min(b.length, start + 2 * n + 9)
    const w = align(a, b.slice(lo, hi), stats, start + n - 1 - lo)
    for (let i = 0; i < n; i++) if (w[i] >= 0) at[i] = w[i] + lo
    return at
  }
  // Which of the tokens of the line aText the page line holds (indexes into page.keys): inside
  // a window when the page line is much longer, else against all of it. page: { text, keys,
  // idx, cursor }, cursor = where the previous line's match ended.
  function alignInPage(aText, page, stats) {
    const a = lineKeys(aText)
    let at
    if (muchLonger(a.length, page.keys.length)) {
      if (!page.idx) page.idx = pairIndex(page.keys)
      at = alignInside(a, page.keys, page.idx, page.cursor, stats)
    } else {
      at = alignTexts(aText, [page.text], stats).at
    }
    let end = -1
    for (const j of at) end = Math.max(end, j)
    if (end >= 0) page.cursor = end + 1
    return at
  }
  // Above this many cells (page tokens x near feed tokens) a page line is not aligned against its
  // near feed lines joined: each feed line is looked for inside it instead (alignInPage).
  const LONG_PAIR_CELLS = 40000
  function mergeSources(feed, dom, stats) {
    feed = feed || []
    dom = dom || []
    if (!dom.length) return feed.slice()
    if (!feed.length) return dom.slice()
    keyCacheCap = Math.max(KEY_CACHE_MIN, 2 * (feed.length + dom.length))
    const keyedBefore = keyed, lookupsBefore = lookups
    // Feed lines by start, so each page line only looks at the few near it (long calls).
    const fs = feed.slice().sort((x, y) => x.start - y.start)
    const longest = fs.reduce((m, f) => Math.max(m, f.end - f.start), 0)
    const dropped = new Set()
    const rename = new Map()
    const kept = []
    for (const d of dom) {
      // Last feed line starting by d.end + NEAR_MS, then back while one could still end near d.
      let lo = 0, hi = fs.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (fs[mid].start <= d.end + NEAR_MS) lo = mid + 1
        else hi = mid
      }
      const near = []
      for (let i = lo - 1; i >= 0 && fs[i].start >= d.start - NEAR_MS - longest; i--) {
        const f = fs[i]
        if (f.end >= d.start - NEAR_MS && sameSpeaker(f, d)) near.push(f)
      }
      if (!near.length) {
        kept.push(d)
        continue
      }
      near.reverse() // start order: the near feed lines read as one run of speech
      // A long page line (one person's long turn): each near feed line is looked for inside it,
      // and the page tokens they match are the ones the feed holds. Otherwise the page line is
      // aligned against the near feed lines read as one run. A line has no more tokens than
      // characters, so most lines are seen to be short without counting their tokens.
      const pageOf = () => ({ text: d.text, keys: lineKeys(d.text), idx: null, cursor: 0 })
      let page = null
      let nearTokens = 0
      if (d.text.length * near.reduce((s, f) => s + f.text.length, 0) > LONG_PAIR_CELLS) {
        page = pageOf()
        nearTokens = near.reduce((s, f) => s + lineKeys(f.text).length, 0)
      }
      let inPage = null
      let held, owner
      if (page && page.keys.length * nearTokens > LONG_PAIR_CELLS) {
        inPage = near.map((f) => alignInPage(f.text, page, stats))
        const cover = new Int32Array(page.keys.length).fill(-1)
        inPage.forEach((at, x) => { for (const j of at) if (j >= 0) cover[j] = x })
        held = holds(cover, nearTokens)
        owner = (j) => cover[j]
      } else {
        const { at, length } = alignTexts(d.text, near.map((f) => f.text), stats)
        held = holds(at, length)
        let byToken = null // joined feed token -> its near feed line, built only if needed
        owner = (i) => {
          if (!byToken) {
            byToken = []
            near.forEach((f, x) => { for (let k = lineKeys(f.text).length; k > 0; k--) byToken.push(x) })
          }
          return at[i] >= 0 ? byToken[at[i]] : -1
        }
      }
      if (held) {
        // The feed has all of it. The feed lines holding it take the page's name if fuller.
        // A feed line already carrying this person's name owns the page line: then no unnamed
        // line is renamed (it may be someone else saying the same words). An unnamed line takes
        // the name only if it overlaps the page line in time and no other name was given to it.
        const named = near.find((f) => !anyone(f.speaker) && sameName(f.speaker, d.speaker) && holdsText(d.text, f.text, stats))
        const owners = new Set(named ? [named] : [])
        if (!named) {
          for (let i = 0, n = lineKeys(d.text).length; i < n; i++) {
            const x = owner(i)
            if (x >= 0) owners.add(near[x])
          }
        }
        for (const f of owners) {
          const current = rename.has(f) ? rename.get(f) : f.speaker
          if (unnamed(current) && !(f.start <= d.end && f.end >= d.start)) continue
          const name = fuller(current, d.speaker)
          if (name !== current) rename.set(f, name)
        }
        continue
      }
      // The page line has speech the feed lacks: keep it whole, drop the feed lines it holds.
      // A page token is used once: a feed line matching only tokens an earlier feed line already
      // matched is the same words said again, which the page line holds once, so it is kept.
      let speaker = d.speaker
      if (!page) page = pageOf()
      const used = new Uint8Array(page.keys.length)
      near.forEach((f, x) => {
        const at = inPage ? inPage[x] : alignInPage(f.text, page, stats)
        let fresh = false
        for (const j of at) {
          if (j < 0) continue
          if (!used[j]) fresh = true
          used[j] = 1
        }
        if (!fresh || !holds(at, page.keys.length)) return
        dropped.add(f)
        speaker = fuller(speaker, f.speaker)
      })
      kept.push(speaker === d.speaker ? d : { ...d, speaker })
    }
    const out = []
    for (const f of feed) if (!dropped.has(f)) out.push(rename.has(f) ? { ...f, speaker: rename.get(f) } : f)
    alignCacheCap = Math.max(ALIGN_CACHE_MIN, 2 * (lookups - lookupsBefore))
    if (stats) {
      stats.keyed = (stats.keyed || 0) + keyed - keyedBefore
      stats.cacheSize = alignCache.size
      stats.cacheCap = alignCacheCap
    }
    // Array sort is stable: lines starting together keep feed-then-page order.
    return out.concat(kept).sort((a, b) => a.start - b.start)
  }

  /**
   * Turns repeated snapshots of visible caption rows into a list of utterances.
   * rows: [{ key, speaker, text }] where key identifies one on-screen row (usually its element).
   */
  // Speech is ~150 words a minute; used only to backdate captions that arrive in a batch.
  const MS_PER_WORD = 400
  const MIN_TURN_MS = 1000
  // A row that first shows up already this long was not seen while it was being spoken.
  const LONG_FIRST_SIGHT_WORDS = 12
  // Roughly how many words: characters of scripts without spaces count as half a word each.
  function wordCount(s) {
    let n = 0
    for (const t of toks(norm(s))) n += NO_SPACE_CHAR.test(t.k) ? 0.5 : 1
    return n
  }
  // A row re-rendered in a fresh element is joined to the entry it continues within this long.
  const REATTACH_MS = 15000
  // A short line (a word or three) is only joined when it is that recent: "Yes." said again is new.
  const REATTACH_SHORT_MS = 3000
  const SHORT_TOKENS = 3
  // Meet labels your own captions "You", and your name once it knows it.
  const SELF = "You"

  class CaptionTracker {
    constructor(now = () => Date.now()) {
      this.now = now
      this.startedAt = now() // lower bound for any backdated caption
      this.entries = []
      this.live = new Map()
      this.selfName = ""
      this.seen = new WeakMap() // entry -> { created, updated }: read times, never backdated
      this.refs = 0 // numbers each line's ref (see snapshot)
      this.dirty = false
    }

    update(rows) {
      const t = this.now()
      const seen = new Set(rows.filter((r) => norm(r.text)).map((r) => r.key))
      for (const k of [...this.live.keys()]) if (!seen.has(k)) this.live.delete(k)
      const firstNew = this.entries.length
      for (const row of rows) {
        const text = norm(row.text)
        if (!text) continue
        let speaker = norm(row.speaker) || "Unknown"
        if (speaker === SELF && this.selfName) speaker = this.selfName
        let entry = this.live.get(row.key)
        if (entry && speaker !== "Unknown" && entry.speaker !== speaker && entry.speaker !== "Unknown") {
          // The UI reused this row for someone else, unless "You" just got your name and the
          // row carries on the same speech.
          const self = (entry.speaker === SELF) !== (speaker === SELF)
          if (self && !mergeRow(entry.text, text).appended) {
            if (speaker !== SELF) this._learnSelf(speaker)
          } else {
            entry = undefined
          }
        }
        if (!entry) {
          entry = this._reattach(speaker, text, t)
          if (!entry) {
            entry = { ref: `p${++this.refs}`, speaker, text: "", start: t, end: t }
            this.entries.push(entry)
            this.seen.set(entry, { created: t, updated: t })
          }
          this.live.set(row.key, entry)
        }
        if (entry.speaker === "Unknown" && speaker !== "Unknown") {
          entry.speaker = speaker
          this.dirty = true
        }
        const merged = mergeText(entry.text, text)
        if (merged !== entry.text) {
          entry.text = merged
          entry.end = t
          this.seen.get(entry).updated = t
          this.dirty = true
        }
      }
      this._backdate(this.entries.slice(firstNew), t, firstNew)
    }

    // "You" is this name: relabel what was captured as "You" so far.
    _learnSelf(name) {
      this.selfName = name
      for (const e of this.entries) if (e.speaker === SELF) e.speaker = name
      this.dirty = true
    }

    /**
     * Captions normally appear a few words at a time, so "first seen" is "when it was said".
     * When the page applies a backlog at once (tab not drawn, extension attached mid-call),
     * several turns, or one already-long turn, appear in a single read. Instead of stamping
     * them all with the read time, lay them out backwards from it by their length, never
     * before the last caption we saw live (or the session start), and flag them as estimates.
     */
    _backdate(fresh, t, firstNew) {
      if (!fresh.length) return
      const len = (e) => Math.max(MIN_TURN_MS, wordCount(e.text) * MS_PER_WORD)
      const isBatch = fresh.length >= 2 || wordCount(fresh[0].text) > LONG_FIRST_SIGHT_WORDS
      if (!isBatch) return
      const prev = this.entries[firstNew - 1]
      const floor = Math.max(this.startedAt, prev ? prev.end : -Infinity)
      const total = fresh.reduce((s, e) => s + len(e), 0)
      const span = Math.max(0, t - floor)
      const scale = total > span ? span / total : 1
      let cursor = t
      for (let i = fresh.length - 1; i >= 0; i--) {
        const e = fresh[i]
        const d = len(e) * scale
        e.end = Math.round(cursor)
        e.start = Math.round(cursor - d)
        cursor -= d
        if (t - e.start > 2000) e.estimated = true
      }
      // Keep starts strictly increasing even when squeezed into a tiny window.
      for (let i = 1; i < fresh.length; i++) if (fresh[i].start <= fresh[i - 1].start) fresh[i].start = fresh[i - 1].start + 1
      this.dirty = true
    }

    /**
     * A row re-rendered in a fresh element continues a recent entry instead of duplicating it.
     * Only an entry nobody else has spoken after (a row first read after its last update)
     * qualifies, and a short line only when it is very recent: the same short answer said
     * again ("Yes.", "OK.") is a new line.
     */
    _reattach(speaker, text, t) {
      const live = new Set(this.live.values())
      const tk = keys(text)
      const short = tk.length <= SHORT_TOKENS
      for (let i = this.entries.length - 1; i >= 0 && i >= this.entries.length - 6; i--) {
        const e = this.entries[i]
        if (e.speaker !== speaker) continue
        const updated = this.seen.get(e).updated
        if (live.has(e) || t - updated > (short ? REATTACH_SHORT_MS : REATTACH_MS)) continue
        if (this.entries.slice(i + 1).some((o) => o.speaker !== speaker && this.seen.get(o).created > updated)) break
        const ek = keys(e.text)
        const n = Math.min(4, tk.length, ek.length)
        if (n && matchAt(ek, 0, tk, n) >= n - (n > 2 ? 1 : 0)) return e
        if (!short && ck(e.text).includes(ck(text))) return e
      }
      return undefined
    }

    // ref: the line's identity, kept while its speaker, text and start change (a carried-on
    // session skips what an earlier one stored by it). Not for display: view() has none.
    snapshot() {
      this.dirty = false
      return this.entries.filter((e) => e.text).map((e) => ({ ...e }))
    }

    // Same entries as snapshot(), for display: leaves dirty alone so autosave still fires.
    view() {
      const live = new Set(this.live.values())
      return this.entries
        .filter((e) => e.text)
        .map((e) => ({ speaker: e.speaker, text: e.text, start: e.start, end: e.end, live: live.has(e) }))
    }
  }

  // Common leading letters of two strings.
  function commonPrefix(a, b) {
    let i = 0
    while (i < a.length && a[i] === b[i]) i++
    return i
  }
  // One letter string holds the other's beginning (or they are equal).
  const prefixRelated = (a, b) => commonPrefix(a, b) === Math.min(a.length, b.length)
  // Two copies are compared on at most this many leading tokens each, so a long utterance with a
  // revision only one copy took costs bounded work per update.
  const COMPARE_TOKENS = 40

  // Two texts under one line's ids are different speech, not copies of one: neither holds the
  // other's beginning, the shorter has 2+ tokens and the longer 4+, and at most half the shorter
  // one's tokens recur in order in the longer one (first COMPARE_TOKENS tokens of each).
  function differentSpeech(x, y, stats) {
    if (prefixRelated(ck(x), ck(y))) return false
    let a = keys(x).slice(0, COMPARE_TOKENS), b = keys(y).slice(0, COMPARE_TOKENS)
    if (a.length > b.length) [a, b] = [b, a]
    if (a.length < 2 || b.length < 4) return false
    let p = 0
    while (p < a.length && a[p] === b[p]) p++
    if (p * 2 > a.length) return false
    return (p + lcsLength(a.slice(p), b.slice(p), stats)) * 2 <= a.length
  }

  // Length of the longest common subsequence of two token lists. stats (optional): { cells }.
  function lcsLength(a, b, stats) {
    if (stats) stats.cells += a.length * b.length
    let row = new Array(b.length + 1).fill(0)
    for (let i = 0; i < a.length; i++) {
      const next = [0]
      for (let j = 0; j < b.length; j++) next[j + 1] = a[i] === b[j] ? row[j] + 1 : Math.max(row[j + 1], next[j])
      row = next
    }
    return row[b.length]
  }

  // A key record's text; released records (see _release) read as their line's text.
  const recText = (e, r) => (r.text === undefined ? e.text : r.text)

  // A non-final utterance cut off by a stream restart is continued by the new stream within this long.
  const RESTART_CONTINUE_MS = 15000
  // Copies of one utterance under two ids start this close together.
  const TWIN_MS = 2000
  // A stream restart carries on one of the speaker's latest this many lines.
  const CONTINUE_SCAN = 4

  /**
   * Utterances from a structured caption stream (Meet's captions_v2 channel), where every update
   * carries an utterance's whole current text and a version. No text merging is needed: the
   * highest version wins. Timed by arrival; speakers are device ids, named at snapshot time.
   * u: { id, version, text, final, device, epoch } (epoch separates resubscriptions, which may
   * reuse ids).
   *
   * A line fed under several ids (the same speech delivered twice, see _twin) keeps one record per
   * id: { text, first, last, final, finalOrder, epoch, stale }. `src` is the id its text came from;
   * `splits` the entries split off it as different speech (they may fold back); `finalSplits` the
   * entries split off it by differing finals (they rejoin once the finals agree, see _rejoin). An id of an older stream that a
   * new stream carried on is `stale`: still written through, but left out of every comparison.
   * stats (optional, set by tests): { cells }, the comparison work done.
   */
  class UtteranceTracker {
    constructor(now = () => Date.now()) {
      this.now = now
      this.entries = []
      this.byKey = new Map()
      this.names = new Map()
      this.unnamed = new Map() // device -> number in first-seen order, for "Unknown speaker N"
      this.versions = new Map() // key -> latest version seen under that key (copies share an entry)
      this.finalCount = 0 // orders the finals of copies (finals decide, see _decideFinals)
      this.refs = 0 // numbers each line's ref (see snapshot)
      this.stats = undefined
      this.dirty = false
    }

    // Copies currently folded into another id's line (live ids beyond the first of each line).
    get twins() {
      let n = 0
      for (const e of this.entries) {
        if (!e.keys) continue
        let live = 0
        for (const r of e.keys.values()) if (!r.stale) live++
        if (live > 1) n += live - 1
      }
      return n
    }

    add(u, t = this.now()) {
      const text = norm(u.text)
      const epoch = u.epoch || 0
      const key = `${epoch}|${u.device}|${u.id}`
      const e = this.byKey.get(key)
      if (e && e.keys) {
        // A line fed under several ids: each id keeps its own versions and text (see _update).
        const rec = e.keys.get(key)
        if (!rec) return
        const last = this.versions.get(key) || 0
        if (u.version < last) {
          // Ids restarted under us (as below): the id leaves the line for a new utterance.
          if (!(last - u.version > 1 && text && commonPrefix(ck(text), ck(recText(e, rec))) < 2)) return
          this._dropKey(e, key)
          return this.add(u, t)
        }
        this.versions.set(key, u.version)
        this._update(e, key, text, !!u.final, t, u.version > last)
        return
      }
      if (e) {
        if (u.version < e.version) {
          // Ids restarted under us (a resubscription we didn't see): a much lower version with
          // unrelated text is a new utterance, not a late copy of this one.
          if (!(e.version - u.version > 1 && text && commonPrefix(ck(text), ck(e.text)) < 2)) return
          this.byKey.delete(key)
          return this.add(u, t)
        }
        // A re-delivery of the same version never turns a final line live again.
        e.final = u.version === e.version ? e.final || !!u.final : !!u.final
        e.version = u.version
        if (text && text !== e.text) {
          e.text = text
          e.end = t
          this.dirty = true
        }
        return
      }
      if (!text) return
      // The stream restarted mid-utterance: the new stream carries on the old, unfinished one.
      const cont = this._continued(u.device, epoch, u.id, text, t)
      if (cont) {
        this.byKey.set(key, cont)
        cont.epoch = epoch
        cont.version = u.version
        cont.final = !!u.final
        const longer = ck(text).length >= ck(cont.text).length
        if (longer) cont.text = text
        cont.end = t
        this.dirty = true
        if (cont.keys) {
          // The old stream's ids are carried on by the new one: their late updates are still
          // written through, but they no longer take part in comparisons.
          for (const r of cont.keys.values()) r.stale = true
          cont.keys.set(key, this._record(text, t, epoch, !!u.final))
          this.versions.set(key, u.version)
          if (longer) cont.src = key
          this._settle(cont, t)
        }
        return
      }
      // The same utterance under a second id (seen live 2026-11-12, trigger unknown): fold it in.
      // Folding is eager; _update splits the id off again once its text turns out to be other speech.
      const twin = this._twin(u.device, text, t)
      if (twin) {
        if (!twin.keys) this._keyed(twin)
        this.byKey.set(key, twin)
        this.versions.set(key, u.version)
        twin.keys.set(key, this._record(text, t, epoch, false))
        this._update(twin, key, text, !!u.final, t, true)
        return
      }
      if (!this.unnamed.has(u.device)) this.unnamed.set(u.device, this.unnamed.size + 1)
      const entry = { ref: `f${++this.refs}`, device: u.device, epoch, text, start: t, end: t, version: u.version, final: !!u.final }
      this.byKey.set(key, entry)
      this.entries.push(entry)
      this.dirty = true
    }

    _record(text, t, epoch, final) {
      return { text, first: t, last: t, final, finalOrder: final ? ++this.finalCount : 0, epoch, stale: false }
    }

    // Line e is about to be fed under a second id: give each id it has a record. Ids of an older
    // stream (the line was carried on by a new one) are stale.
    _keyed(e) {
      e.keys = new Map()
      e.splits = new Set()
      e.finalSplits = new Set()
      const current = `${e.epoch}|`
      for (const [k, x] of this.byKey) {
        if (x !== e) continue
        const stale = !k.startsWith(current)
        const r = this._record(e.text, e.start, e.epoch, false)
        r.last = e.end
        r.stale = stale
        e.keys.set(k, r)
        this.versions.set(k, stale ? 0 : e.version)
        if (!stale) e.src = k
      }
    }

    // A live line by the same device that began within TWIN_MS, whose text starts the same way
    // as this one (one holds the other's beginning): the same speech delivered twice.
    _twin(device, text, t) {
      const b = ck(text)
      for (let i = this.entries.length - 1; i >= 0; i--) {
        const e = this.entries[i]
        if (t - e.start > TWIN_MS) return undefined
        if (e.device !== device || e.final) continue
        const a = ck(e.text)
        const n = Math.min(a.length, b.length)
        if (n >= 1 && commonPrefix(a, b) === n) return e
      }
      return undefined
    }

    // One of the device's latest CONTINUE_SCAN lines from an earlier stream, unfinished and
    // recent, whose text starts the same way as the new text. Meet keeps an utterance unfinished
    // for a moment after the next one starts, so a restart can fall between two live lines. The
    // device's newest line needs only the same opening; an older one must also have been stored
    // under this utterance id and the new text must begin with its whole text, so a new sentence
    // that opens like it does not overwrite it.
    _continued(device, epoch, id, text, t) {
      const b = ck(text)
      let seen = 0
      for (let i = this.entries.length - 1; i >= 0 && seen < CONTINUE_SCAN; i--) {
        const e = this.entries[i]
        if (e.device !== device) continue
        seen++
        if (e.epoch === epoch || e.final || t - e.end > RESTART_CONTINUE_MS) continue
        const a = ck(e.text)
        if (Math.min(a.length, b.length) < 2 || !(b.startsWith(a) || a.startsWith(b))) continue
        if (seen === 1) return e // seen === 1: the device's newest line, not the first one left by the filters
        // An older line: the same id, and the new text carries on its whole text (a reused id that
        // starts a new sentence makes a new line, a repeat at worst, never a loss).
        if (this.byKey.get(`${e.epoch}|${device}|${id}`) === e && b.startsWith(a)) return e
      }
      return undefined
    }

    // An update under one id of a line fed under several. The id's own text is recorded; if it is
    // different speech from another live id's text, the id leaves the line (_split). Otherwise the
    // line's text is written (_write), then finals, refolds and releases are settled (_settle).
    // The id's final flag follows its latest version (`higher`: above the last one seen under key):
    // a higher version that is not final clears it, as on a line with one id; a re-delivery never
    // does. A released line gets its per-id texts back before an update changes it.
    _update(e, key, text, final, t, higher) {
      const rec = e.keys.get(key)
      const reopened = higher && !final && rec.final
      if (e.released && (reopened || (text && text !== e.text))) this._unrelease(e)
      rec.last = t
      if (reopened) {
        rec.final = false
        rec.finalOrder = 0
      } else if (final && !rec.final) {
        rec.final = true
        rec.finalOrder = ++this.finalCount
      }
      if (text) {
        if (!e.released) rec.text = text
        if (!rec.stale) {
          for (const [k, o] of e.keys) {
            if (k === key || o.stale || !differentSpeech(text, recText(e, o), this.stats)) continue
            const x = this._split(e, [key], false, t)
            this._settle(e, t)
            if (!x.gone) this._settle(x, t)
            return
          }
        }
        this._write(e, key, text, t)
      }
      this._settle(e, t)
    }

    // Writes text under `key` to line e when the line's text came from that id, when every other
    // live id carries the same letters, or when it carries the line on. Otherwise a shorter prefix
    // never shortens the line (a lagging copy), and a text under half the line's letters does not
    // replace it (a stray short revision never wipes out a long sentence).
    _write(e, key, text, t) {
      if (text === e.text) {
        e.src = key
        return
      }
      const a = ck(e.text), b = ck(text)
      let agreed = true
      for (const [k, r] of e.keys) if (k !== key && !r.stale && ck(recText(e, r)) !== b) agreed = false
      if (key === e.src || agreed || b.startsWith(a) || (!a.startsWith(b) && 2 * b.length >= a.length)) {
        e.text = text
        e.src = key
        e.end = t
        this.dirty = true
      }
    }

    // After a change to line e: finals decide, then it and the entries split off it fold back
    // where they start the same way again (or, split by finals, where the finals agree again),
    // then texts nobody needs are released.
    _settle(e, t) {
      if (e.gone) return
      this._decideFinals(e, t)
      e.final = [...e.keys.values()].some((r) => r.final)
      if (e.splitFrom && this._refold(e)) return this._settle(e.splitFrom, t)
      if (e.finalFrom && this._rejoin(e)) return this._settle(e.finalFrom, t)
      for (const s of e.splits) if (this._refold(s)) return this._settle(e, t)
      for (const s of e.finalSplits) if (this._rejoin(s)) return this._settle(e, t)
      this._release(e)
    }

    // Finals decide: a final is Meet's complete text for one id, and copies carry the same one. When
    // live ids of the line went final with different letters, each group of equal finals other than
    // the first to go final leaves the line (joining an earlier one split off with the same final).
    _decideFinals(e, t) {
      const groups = new Map()
      for (const [k, r] of e.keys) {
        if (!r.final || r.stale) continue
        const c = ck(recText(e, r))
        if (!groups.has(c)) groups.set(c, [])
        groups.get(c).push([k, r])
      }
      if (groups.size < 2) return
      const order = (g) => Math.min(...g.map(([, r]) => r.finalOrder))
      const sorted = [...groups.values()].sort((x, y) => order(x) - order(y))
      for (const g of sorted.slice(1)) this._release(this._split(e, g.map(([k]) => k), true, t))
    }

    // Ids `ks` leave line e for an entry of their own, starting when they were first heard. The
    // line keeps its other ids: their longest text, from the earliest of their starts to the latest
    // of their updates. A different-speech split may fold back (splits); a finals one rejoins once
    // the finals agree again (_rejoin), and later ids with the same final join it while its text
    // still has those letters (finalSplits).
    _split(e, ks, byFinals, t) {
      this._unrelease(e)
      const recs = ks.map((k) => [k, e.keys.get(k)])
      for (const [k] of recs) e.keys.delete(k)
      const [k0, r0] = recs[0]
      const text = recText(e, r0)
      const c = ck(text)
      let x = byFinals ? [...e.finalSplits].find((s) => !s.gone && ck(s.text) === c) : undefined
      if (x) {
        this._unrelease(x)
        for (const [k, r] of recs) x.keys.set(k, r)
      } else {
        x = { ref: e.ref, device: e.device, epoch: r0.epoch, text, start: t, end: t, version: this.versions.get(k0) || 0, final: false,
          keys: new Map(recs), src: k0, splits: new Set(), finalSplits: new Set() }
        if (byFinals) {
          x.finalFrom = e
          e.finalSplits.add(x)
        } else {
          x.splitFrom = e
          e.splits.add(x)
        }
      }
      for (const [k] of recs) this.byKey.set(k, x)
      this._reshape(x)
      let src = null
      for (const [k, r] of e.keys) if (!src || ck(recText(e, r)).length > ck(recText(e, src[1])).length) src = [k, r]
      e.text = recText(e, src[1])
      e.src = src[0]
      this._reshape(e)
      this.dirty = true
      return x
    }

    // An entry's start, end, final and place from its records.
    _reshape(e) {
      const rs = [...e.keys.values()]
      e.start = Math.min(...rs.map((r) => r.first))
      e.end = Math.max(e.start, ...rs.map((r) => r.last))
      e.final = rs.some((r) => r.final)
      this._place(e)
    }

    // Entry s, split off its line as different speech, joins it again once the two start the same
    // way (one holds the other's beginning), no live id of one is different speech from one of the
    // other, and no two of their finals differ (finals decide).
    _refold(s) {
      const line = s.splitFrom
      if (s.gone || line.gone || !prefixRelated(ck(s.text), ck(line.text))) return false
      for (const r of s.keys.values()) {
        if (r.stale) continue
        for (const o of line.keys.values()) {
          if (o.stale) continue
          if (r.final && o.final && ck(recText(s, r)) !== ck(recText(line, o))) return false
          if (differentSpeech(recText(s, r), recText(line, o), this.stats)) return false
        }
      }
      this._join(s, line)
      return true
    }

    // Entry s, split off its line by finals, joins it again once each of the two has a live final
    // and all live finals of both have the same letters (finals decide, on the finals as they
    // stand: an id may send another final after its first).
    _rejoin(s) {
      const line = s.finalFrom
      if (s.gone || line.gone) return false
      let c
      for (const e of [s, line]) {
        let seen = false
        for (const r of e.keys.values()) {
          if (r.stale || !r.final) continue
          const f = ck(recText(e, r))
          if (c === undefined) c = f
          else if (f !== c) return false
          seen = true
        }
        if (!seen) return false
      }
      this._join(s, line)
      return true
    }

    // Entry s is gone for good: its ids, and every entry split off it (splits and finalSplits),
    // move to line and point at it, so line's settles keep checking them.
    _join(s, line) {
      this._unrelease(s)
      this._unrelease(line)
      this.entries.splice(this.entries.indexOf(s), 1)
      s.gone = true
      line.splits.delete(s)
      line.finalSplits.delete(s)
      for (const [k, r] of s.keys) {
        line.keys.set(k, r)
        this.byKey.set(k, line)
      }
      for (const x of s.splits) {
        x.splitFrom = line
        line.splits.add(x)
      }
      for (const x of s.finalSplits) {
        x.finalFrom = line
        line.finalSplits.add(x)
      }
      if (ck(s.text).startsWith(ck(line.text)) && s.text !== line.text) {
        line.text = s.text
        line.src = s.src
      }
      this._reshape(line)
      this.dirty = true
    }

    // Id `key` restarted under us: it leaves line e without taking anything with it.
    _dropKey(e, key) {
      this._unrelease(e)
      e.keys.delete(key)
      this.byKey.delete(key)
      this.versions.delete(key)
      if (e.src === key) e.src = e.keys.keys().next().value
    }

    // Once every id of a line is final with the line's letters, nothing is left to decide: the
    // per-id texts are dropped (they read as the line's text, see recText).
    _release(e) {
      if (e.released) return
      const c = ck(e.text)
      for (const r of e.keys.values()) if (!r.final || ck(recText(e, r)) !== c) return
      for (const r of e.keys.values()) r.text = undefined
      e.released = true
    }

    _unrelease(e) {
      if (!e.released) return
      for (const r of e.keys.values()) if (r.text === undefined) r.text = e.text
      e.released = false
    }

    // Puts e at its place in entries, which stay ordered by start.
    _place(e) {
      const i = this.entries.indexOf(e)
      if (i >= 0) this.entries.splice(i, 1)
      let j = this.entries.length
      while (j > 0 && this.entries[j - 1].start > e.start) j--
      this.entries.splice(j, 0, e)
    }

    setName(device, name) {
      name = norm(name)
      if (!device || !name || this.names.get(device) === name) return
      this.names.set(device, name)
      if (this.entries.some((e) => e.device === device)) this.dirty = true
    }

    // A device nobody has named is "Unknown speaker N", numbered in the order they first spoke,
    // so two unnamed people are never read as one.
    speaker(device) {
      return this.names.get(device) || `Unknown speaker ${this.unnamed.get(device) || 1}`
    }

    // ref: the line's identity, kept while its speaker, text and start change; an entry split off
    // a line has the line's ref. A carried-on session skips what an earlier one stored by it.
    snapshot() {
      this.dirty = false
      return this.entries
        .filter((e) => e.text)
        .map((e) => ({ ref: e.ref, speaker: this.speaker(e.device), device: e.device, text: e.text, start: e.start, end: e.end }))
    }

    // Same entries as snapshot(), for display: leaves dirty alone so autosave still fires.
    view() {
      return this.entries
        .filter((e) => e.text)
        .map((e) => ({ speaker: this.speaker(e.device), device: e.device, text: e.text, start: e.start, end: e.end, live: !e.final }))
    }
  }

  const api = { mergeText, mergeSources, CaptionTracker, UtteranceTracker, norm }
  root.CallScribe = Object.assign(root.CallScribe || {}, api)
  if (typeof module !== "undefined" && module.exports) module.exports = api
})(typeof globalThis !== "undefined" ? globalThis : this)
