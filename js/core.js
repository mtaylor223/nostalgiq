/* Nostalgiq — core logic with no DOM access:
 *  - building the prompt a person copies into an AI assistant
 *  - parsing the AI's JSON reply
 *  - checking each proposed sentence against the person's own answers
 *  - word and sentence diffs between saved versions
 */
(function (root) {
  'use strict';

  /* ---------- Text normalisation (with a map back to original indices) ---------- */

  const SINGLE_QUOTES = /[‘’‚‛′`´]/g;
  const DOUBLE_QUOTES = /[“”„‟″«»]/g;
  const DASHES = /[‐‑‒–—―−]/g;
  const WORD_CHAR = /[\p{L}\p{N}]/u;

  function normChar(c) {
    return c
      .normalize('NFKC')
      .toLowerCase()
      .replace(SINGLE_QUOTES, "'")
      .replace(DOUBLE_QUOTES, '"')
      .replace(DASHES, '-')
      .replace(/…/g, '...');
  }

  /** Lower-cases, unifies quotes/dashes and collapses whitespace.
   *  map[i] is the index in `str` that produced out[i]. */
  function normalizeWithMap(str) {
    str = String(str || '');
    let out = '';
    const map = [];
    let prevSpace = true; // trims leading whitespace
    for (let i = 0; i < str.length; i++) {
      let c = str[i];
      // keep surrogate pairs together
      const code = str.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) c = str.slice(i, i + 2);
      if (/\s/.test(c)) {
        if (!prevSpace) { out += ' '; map.push(i); prevSpace = true; }
      } else {
        prevSpace = false;
        for (const ch of normChar(c)) { out += ch; map.push(i); }
      }
      if (c.length === 2) i++;
    }
    if (out.endsWith(' ')) { out = out.slice(0, -1); map.pop(); }
    return { out, map };
  }

  const normalize = (s) => normalizeWithMap(s).out;

  /* ---------- Excerpt matching ---------- */

  const EDGE_QUOTES = /^[\s"'‘’“”«»]+|[\s"'‘’“”«»]+$/g;
  const ELLIPSIS_SPLIT = /\s*(?:\[\s*(?:\.\.\.|…)\s*\]|\.\.\.|…)\s*/;
  const EDGE_PUNCT = /^[\s.,;:!?\-]+|[\s.,;:!?\-]+$/g;

  function cleanExcerpt(ex) {
    return String(ex == null ? '' : ex).replace(EDGE_QUOTES, '').trim();
  }

  /** Excerpts may elide words with "..." — each part must appear, in order. */
  function excerptParts(ex) {
    return cleanExcerpt(ex)
      .split(ELLIPSIS_SPLIT)
      .map((p) => p.replace(EDGE_PUNCT, ''))
      .filter((p) => normalize(p).length > 0);
  }

  function isBoundary(text, idx) {
    return idx < 0 || idx >= text.length || !WORD_CHAR.test(text[idx]);
  }

  /** Find `needle` in `hay` starting at `from`, only on whole-word boundaries. */
  function indexOfWords(hay, needle, from) {
    let idx = hay.indexOf(needle, from);
    while (idx !== -1) {
      const startOk = !WORD_CHAR.test(needle[0]) || isBoundary(hay, idx - 1);
      const endOk = !WORD_CHAR.test(needle[needle.length - 1]) || isBoundary(hay, idx + needle.length);
      if (startOk && endOk) return idx;
      idx = hay.indexOf(needle, idx + 1);
    }
    return -1;
  }

  const MIN_EXCERPT_CHARS = 4;

  /** Returns {found, empty, tooShort, ranges:[[start,end]...]} — ranges index into `source`. */
  function findExcerpt(source, excerpt) {
    const parts = excerptParts(excerpt);
    if (!parts.length) return { found: false, empty: true, tooShort: false, ranges: [] };
    const total = parts.reduce((n, p) => n + normalize(p).replace(/[^\p{L}\p{N}]/gu, '').length, 0);
    const { out, map } = normalizeWithMap(source);
    const ranges = [];
    let from = 0;
    for (const p of parts) {
      const np = normalize(p);
      const idx = indexOfWords(out, np, from);
      if (idx < 0) return { found: false, empty: false, tooShort: total < MIN_EXCERPT_CHARS, ranges: [] };
      const start = map[idx];
      const lastSrc = map[idx + np.length - 1];
      // include the full code unit pair if the last char was a surrogate pair
      const end = lastSrc + (String(source).codePointAt(lastSrc) > 0xffff ? 2 : 1);
      ranges.push([start, end]);
      from = idx + np.length;
    }
    return { found: true, empty: false, tooShort: total < MIN_EXCERPT_CHARS, ranges };
  }

  /* ---------- Answer IDs ---------- */

  function normId(x) {
    let s = String(x == null ? '' : x).trim().toUpperCase();
    s = s.replace(/^[\[(]+|[\])]+$/g, '').trim();
    s = s.replace(/^ANSWER\s*#?\s*/, 'A').replace(/^A\s*#?\s*(?=\d)/, 'A');
    return s;
  }

  /* ---------- Prompt for the AI assistant ---------- */

  const LENGTHS = {
    short: '3 to 5 sentences',
    medium: '5 to 8 sentences',
    long: '8 to 12 sentences',
  };

  function usableAnswers(memory) {
    return (memory.answers || []).filter((a) => String(a.text || '').trim());
  }

  function buildPrompt(memory, opts) {
    opts = Object.assign({ length: 'medium', voice: 'first', questions: 4 }, opts || {});
    const answers = usableAnswers(memory);
    const voice = opts.voice === 'third'
      ? 'in the third person, using "they" for the person, while keeping their tone'
      : 'in the first person ("I"), in the person\'s own voice and tone';
    const lines = [];
    lines.push('You are helping someone revisit a personal memory. They will review every sentence you write against their own words, so accuracy to their answers matters more than polish.');
    lines.push('');
    lines.push('Ground rules:');
    lines.push('- Use ONLY what is in their answers below. Do not add names, dates, places, objects, events or feelings they did not mention.');
    lines.push('- Do not judge or correct whether the memory is historically accurate.');
    lines.push('- Keep their wording where you can. Be warm, plain and unembellished.');
    lines.push('');
    lines.push(`Memory title: ${memory.title || '(untitled)'}`);
    if (memory.when) lines.push(`When (their words): ${memory.when}`);
    if (memory.place) lines.push(`Where (their words): ${memory.place}`);
    lines.push('');
    lines.push('Their answers, each with an ID:');
    for (const a of answers) {
      lines.push('');
      lines.push(`[${a.id}] ${a.id === 'A1' ? 'Prompt' : 'Question'}: ${a.prompt}`);
      lines.push('"""');
      lines.push(String(a.text).trim());
      lines.push('"""');
    }
    const asked = (memory.questions || []).filter((q) => !q.answerId).map((q) => q.text);
    if (asked.length) {
      lines.push('');
      lines.push('Questions already suggested but not yet answered (do not repeat them):');
      asked.forEach((q) => lines.push(`- ${q}`));
    }
    lines.push('');
    lines.push('Tasks:');
    lines.push(`1. Suggest ${opts.questions} gentle, open follow-up questions that could help them recall more (senses, people, what happened before or after, how it felt). Do not ask about things they already answered.`);
    lines.push(`2. Write a short retelling of ${LENGTHS[opts.length] || LENGTHS.medium}, ${voice}.`);
    lines.push('   For EVERY sentence, list the answer ID(s) it draws on, and for each one copy an exact excerpt — word for word — from that answer that supports the sentence. Use "..." only to skip words inside an excerpt.');
    lines.push('');
    lines.push('Reply with ONLY this JSON and nothing else:');
    lines.push('{');
    lines.push('  "followUpQuestions": ["..."],');
    lines.push('  "retelling": [');
    lines.push('    { "sentence": "...", "sources": [ { "answerId": "A1", "excerpt": "exact words copied from A1" } ] }');
    lines.push('  ]');
    lines.push('}');
    return lines.join('\n');
  }

  /* ---------- Parsing the AI's reply ---------- */

  function extractJson(raw) {
    let s = String(raw || '').trim();
    if (!s) throw new Error('Paste the AI’s reply first.');
    const fence = s.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
    if (fence) s = fence[1].trim();
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('Couldn’t find a JSON object in the reply. Ask the AI to reply with only the JSON shown in the prompt.');
    s = s.slice(a, b + 1);
    try {
      return JSON.parse(s);
    } catch (e) {
      // Chat apps often copy text as Markdown, escaping characters like \[ \] \_ \*.
      // Those backslashes are never valid JSON escapes, so drop them; keep real ones (\" \\ \n …).
      const repaired = s
        .replace(/\\([\s\S])/g, (m, c) => ('"\\/bfnrtu'.includes(c) ? m : c))
        .replace(/[“”]/g, '"')
        .replace(/,\s*([}\]])/g, '$1');
      try {
        return JSON.parse(repaired);
      } catch (e2) {
        throw new Error('The reply isn’t valid JSON (' + e.message + '). Ask the AI to return only the JSON block.');
      }
    }
  }

  function pick(obj, keys) {
    for (const k of keys) if (obj && obj[k] != null) return obj[k];
    return undefined;
  }

  function parseAIReply(raw) {
    const obj = extractJson(raw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Expected a JSON object with "retelling" and "followUpQuestions".');
    const rawQs = pick(obj, ['followUpQuestions', 'follow_up_questions', 'followups', 'questions']) || [];
    const rawSentences = pick(obj, ['retelling', 'sentences', 'story']) || [];
    if (!Array.isArray(rawSentences)) throw new Error('"retelling" should be a list of sentences.');

    const sentences = rawSentences.map((item) => {
      if (typeof item === 'string') return { text: item.trim(), sources: [] };
      const text = String(pick(item, ['sentence', 'text']) || '').trim();
      let src = pick(item, ['sources', 'citations', 'cites', 'source']);
      if (src == null) src = [];
      if (!Array.isArray(src)) src = [src];
      const sources = src.map((x) => {
        if (typeof x === 'string' || typeof x === 'number') return { answerId: normId(x), excerpt: '' };
        return {
          answerId: normId(pick(x, ['answerId', 'answer_id', 'answer', 'id'])),
          excerpt: String(pick(x, ['excerpt', 'quote', 'text']) || ''),
        };
      });
      return { text, sources };
    }).filter((s) => s.text);

    const questions = (Array.isArray(rawQs) ? rawQs : [])
      .map((q) => (typeof q === 'string' ? q : pick(q, ['question', 'text']) || ''))
      .map((q) => String(q).trim())
      .filter(Boolean);

    if (!sentences.length && !questions.length) throw new Error('The reply has no retelling sentences and no follow-up questions.');
    return { sentences, questions };
  }

  /* ---------- Checking a sentence against its sources ---------- */

  function checkSentence(sentence, answersById) {
    const flags = [];
    const matches = [];
    if (sentence.origin === 'you') return { flags, matches };
    const sources = sentence.sources || [];
    if (!sources.length) {
      flags.push({ type: 'no-source', label: 'No source cited', detail: 'This sentence isn’t linked to any of your answers.' });
    }
    sources.forEach((src, i) => {
      const ans = answersById[src.answerId];
      if (!ans) {
        flags.push({
          type: 'unknown-answer', source: i,
          label: `Cites unknown answer “${src.answerId || '(blank)'}”`,
          detail: 'There is no answer with this ID in this memory.',
        });
        matches.push(null);
        return;
      }
      const m = findExcerpt(ans.text, src.excerpt);
      matches.push(m);
      if (m.empty) {
        flags.push({ type: 'no-excerpt', source: i, label: `No excerpt from ${ans.id}`, detail: 'The AI named an answer but didn’t quote it.' });
      } else if (!m.found) {
        flags.push({ type: 'excerpt-mismatch', source: i, label: `Excerpt doesn’t match ${ans.id}`, detail: 'The quoted words aren’t in your answer.' });
      } else if (m.tooShort) {
        flags.push({ type: 'excerpt-short', source: i, label: `Excerpt from ${ans.id} is too short to check`, detail: 'A word or two can match almost anything.' });
      }
    });
    return { flags, matches };
  }

  /* ---------- Diffs ---------- */

  function lcsOps(a, b, eq) {
    const n = a.length, m = b.length;
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] = eq(a[i], b[j]) ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    const ops = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (eq(a[i], b[j])) { ops.push({ op: 'eq', a: a[i], b: b[j] }); i++; j++; }
      else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) { ops.push({ op: 'del', a: a[i] }); i++; }
      else { ops.push({ op: 'add', b: b[j] }); j++; }
    }
    while (i < n) ops.push({ op: 'del', a: a[i++] });
    while (j < m) ops.push({ op: 'add', b: b[j++] });
    return ops;
  }

  /** Word-level diff: [{type:'eq'|'add'|'del', text}] */
  function diffWords(oldText, newText) {
    const a = String(oldText || '').match(/\s+|[^\s]+/g) || [];
    const b = String(newText || '').match(/\s+|[^\s]+/g) || [];
    if (a.length * b.length > 4e6) {
      return [{ type: 'del', text: a.join('') }, { type: 'add', text: b.join('') }];
    }
    const ops = lcsOps(a, b, (x, y) => x === y);
    const out = [];
    for (const o of ops) {
      const type = o.op;
      const text = type === 'add' ? o.b : o.a;
      const last = out[out.length - 1];
      if (last && last.type === type) last.text += text;
      else out.push({ type, text });
    }
    // whitespace-only changes are noise
    return out.map((p) => (p.type !== 'eq' && !p.text.trim() ? { type: 'eq', text: p.type === 'add' ? p.text : '' } : p));
  }

  /** Sentence-level change summary between two versions. */
  function diffSentences(oldList, newList) {
    const ops = lcsOps(oldList, newList, (x, y) => normalize(x) === normalize(y));
    let added = 0, removed = 0, changed = 0, same = 0;
    let dels = 0, adds = 0;
    const flush = () => {
      const pair = Math.min(dels, adds);
      changed += pair; removed += dels - pair; added += adds - pair;
      dels = 0; adds = 0;
    };
    for (const o of ops) {
      if (o.op === 'eq') { flush(); same++; }
      else if (o.op === 'del') dels++;
      else adds++;
    }
    flush();
    return { added, removed, changed, same };
  }

  const NQCore = {
    normalize, normalizeWithMap, cleanExcerpt, excerptParts, findExcerpt, normId,
    buildPrompt, usableAnswers, parseAIReply, checkSentence, diffWords, diffSentences,
  };
  root.NQCore = NQCore;
  if (typeof module !== 'undefined' && module.exports) module.exports = NQCore;
})(typeof window !== 'undefined' ? window : globalThis);
