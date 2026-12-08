/* Nostalgiq — user interface.
 * Vanilla JS, hash routing, everything stored in IndexedDB (see db.js).
 */
(function () {
  'use strict';

  const C = window.NQCore;
  const A = window.NQAtmos;
  const S = window.NQSound;
  const $app = document.getElementById('app');
  const $toast = document.getElementById('toast');

  const state = { memories: [] };
  const ui = {
    search: '',
    editingSentence: null,
    editDetails: false,
    reviewFilter: 'all',
    aiOpts: { length: 'medium', voice: 'first', questions: 4 },
    aiError: '',
    aiReply: '',
    openDiff: {},
    compareWith: {},
    showDismissed: false,
    bookPage: {},
  };
  let objectUrls = [];
  let activeRecorder = null;
  let lastRoute = '';

  /* ================= helpers ================= */

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : String(c));
    }
    return el;
  }

  const uid = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const now = () => new Date().toISOString();
  const fmtDate = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const fmtDay = (iso) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  function fmtDur(sec) {
    if (!isFinite(sec) || sec <= 0) return '';
    const s = Math.round(sec);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  function rowsFor(text, min = 3, max = 16) {
    const lines = String(text || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 80)), 0);
    return Math.min(max, Math.max(min, lines + 1));
  }
  function slug(s) {
    return String(s || 'memory').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'memory';
  }

  let toastTimer;
  function toast(msg, kind) {
    $toast.textContent = msg;
    $toast.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $toast.className = 'toast'; }, 3200);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied to clipboard');
    } catch {
      const ta = h('textarea', { value: text, style: 'position:fixed;opacity:0' });
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      toast(ok ? 'Copied to clipboard' : 'Couldn’t copy — select the text and copy it manually', ok ? '' : 'warn');
    }
  }

  function highlight(text, terms) {
    text = String(text || '');
    if (!terms.length) return [text];
    const re = new RegExp('(' + terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
    return text.split(re).map((part, i) => (i % 2 ? h('mark', {}, part) : part));
  }

  function markRanges(text, ranges) {
    const out = [];
    let pos = 0;
    for (const [s, e] of [...ranges].sort((a, b) => a[0] - b[0])) {
      if (s < pos) continue;
      if (s > pos) out.push(text.slice(pos, s));
      out.push(h('mark', { class: 'cite' }, text.slice(s, e)));
      pos = e;
    }
    if (pos < text.length) out.push(text.slice(pos));
    return out;
  }

  /* ================= data ================= */

  function getMem(id) { return state.memories.find((m) => m.id === id); }

  function upgrade(m) {
    m.answers = m.answers || [];
    m.questions = m.questions || [];
    m.versions = m.versions || [];
    m.tags = m.tags || [];
    m.answers.forEach((a) => { a.audioIds = a.audioIds || []; });
    m.photos = m.photos || [];
    m.book = m.book || null;
    if (!m.nextAnswerNum) m.nextAnswerNum = m.answers.length + 1;
    return m;
  }

  async function saveMem(m) {
    m.updatedAt = now();
    await DB.put('memories', m);
    const i = state.memories.findIndex((x) => x.id === m.id);
    if (i < 0) state.memories.push(m); else state.memories[i] = m;
  }

  async function deleteMemory(m) {
    await DB.deleteAudioForMemory(m.id);
    await DB.deleteForMemory('photos', m.id);
    m.photos.forEach((p) => forgetPhotoURL(p.id));
    await DB.del('memories', m.id);
    state.memories = state.memories.filter((x) => x.id !== m.id);
  }

  function answersById(m) {
    return Object.fromEntries(m.answers.map((a) => [a.id, a]));
  }

  function latestVersion(m) { return m.versions[m.versions.length - 1] || null; }

  function draftStats(m) {
    const d = m.draft;
    if (!d) return null;
    const byId = answersById(m);
    const st = { total: d.sentences.length, pending: 0, accepted: 0, edited: 0, rejected: 0, flagged: 0, flaggedKept: 0 };
    for (const s of d.sentences) {
      st[s.status] = (st[s.status] || 0) + 1;
      const f = C.checkSentence(s, byId).flags.length;
      if (f) { st.flagged++; if (s.status === 'accepted' || s.status === 'edited') st.flaggedKept++; }
    }
    return st;
  }

  function addQuestions(m, texts, source) {
    const existing = new Set(m.questions.map((q) => C.normalize(q.text)));
    m.answers.forEach((a) => existing.add(C.normalize(a.prompt)));
    let added = 0;
    for (const t of texts) {
      const n = C.normalize(t);
      if (!n || existing.has(n)) continue;
      existing.add(n);
      m.questions.push({ id: uid('q'), text: t.trim(), source, answerId: null, dismissed: false, createdAt: now() });
      added++;
    }
    return added;
  }

  function createAnswer(m, prompt, text, questionId) {
    const a = { id: 'A' + m.nextAnswerNum++, prompt, questionId: questionId || null, text: text || '', audioIds: [], createdAt: now(), updatedAt: now() };
    m.answers.push(a);
    if (questionId) {
      const q = m.questions.find((x) => x.id === questionId);
      if (q) q.answerId = a.id;
    }
    return a;
  }

  /* ================= audio ================= */

  function pickMime() {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/aac'];
    return types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
  }

  function stopActiveRecorder() {
    if (activeRecorder && activeRecorder.state === 'recording') activeRecorder.stop();
  }

  /** A record/stop button. onSave(blob, seconds) is called when recording stops. */
  function recorder(onSave, label) {
    let mr = null, stream = null, chunks = [], t0 = 0, timer = null;
    const time = h('span', { class: 'rec-time', 'aria-live': 'off' });
    const btn = h('button', { type: 'button', class: 'btn btn-rec' }, h('span', { class: 'rec-dot', 'aria-hidden': 'true' }), label || 'Record audio');
    const wrap = h('span', { class: 'recorder' }, btn, time);

    btn.addEventListener('click', async () => {
      if (mr && mr.state === 'recording') { mr.stop(); return; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
        toast('Audio recording isn’t supported in this browser.', 'warn');
        return;
      }
      stopActiveRecorder();
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (e) {
        toast(e && e.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in your browser to record.' : 'Couldn’t start the microphone.', 'warn');
        return;
      }
      const mime = pickMime();
      try {
        mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      } catch {
        mr = new MediaRecorder(stream);
      }
      chunks = [];
      mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      mr.onstop = async () => {
        clearInterval(timer);
        stream.getTracks().forEach((t) => t.stop());
        wrap.classList.remove('recording');
        btn.lastChild.textContent = label || 'Record audio';
        time.textContent = '';
        if (activeRecorder === mr) activeRecorder = null;
        const seconds = (Date.now() - t0) / 1000;
        const blob = new Blob(chunks, { type: mr.mimeType || mime || 'audio/webm' });
        if (!blob.size) { toast('Nothing was recorded.', 'warn'); return; }
        try { await onSave(blob, seconds); } catch (err) { console.error(err); toast('Couldn’t save the recording: ' + err.message, 'warn'); }
      };
      mr.start(1000);
      activeRecorder = mr;
      t0 = Date.now();
      wrap.classList.add('recording');
      btn.lastChild.textContent = 'Stop recording';
      time.textContent = '0:00';
      timer = setInterval(() => { time.textContent = fmtDur((Date.now() - t0) / 1000) || '0:00'; }, 500);
    });
    return wrap;
  }

  function clipPlayer(blob, meta, onDelete) {
    const url = URL.createObjectURL(blob);
    objectUrls.push(url);
    const ext = (blob.type.split('/')[1] || 'webm').split(';')[0];
    return h('div', { class: 'clip' },
      h('audio', { controls: true, preload: 'metadata', src: url }),
      h('div', { class: 'clip-meta' },
        h('span', {}, [meta.duration ? fmtDur(meta.duration) : null, meta.createdAt ? fmtDate(meta.createdAt) : 'Not saved yet'].filter(Boolean).join(' · ')),
        h('a', { href: url, download: `${meta.name || 'recording'}.${ext}`, class: 'link' }, 'Download'),
        onDelete ? h('button', { type: 'button', class: 'link danger', onclick: onDelete }, 'Delete') : null));
  }

  function clipList(m, answer) {
    const box = h('div', { class: 'clips' });
    if (!answer.audioIds.length) return box;
    box.append(h('p', { class: 'muted small' }, 'Loading recordings…'));
    Promise.all(answer.audioIds.map((id) => DB.get('audio', id))).then((clips) => {
      box.replaceChildren();
      clips.forEach((clip, i) => {
        if (!clip) {
          box.append(h('p', { class: 'muted small' }, 'A recording is missing from storage.'));
          return;
        }
        box.append(clipPlayer(clip.blob, { duration: clip.duration, createdAt: clip.createdAt, name: `${slug(m.title)}-${answer.id}-${i + 1}` }, async () => {
          if (!confirm('Delete this recording? This can’t be undone.')) return;
          await DB.del('audio', clip.id);
          answer.audioIds = answer.audioIds.filter((x) => x !== clip.id);
          await saveMem(m);
          toast('Recording deleted');
          render();
        }));
      });
    });
    return box;
  }

  /* ================= router ================= */

  function route() {
    return location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  }

  function go(hash) {
    if (location.hash === hash) render(); else location.hash = hash;
  }

  function render() {
    stopActiveRecorder();
    objectUrls.forEach((u) => URL.revokeObjectURL(u));
    objectUrls = [];
    const [a, b, c] = route();
    const key = location.hash;
    if (S.owner && !(a === 'm' && c === 'book' && S.owner === b)) S.stop();
    let view;
    if (!a) view = viewLibrary();
    else if (a === 'new') view = viewNew();
    else if (a === 'backup') view = viewBackup();
    else if (a === 'm' && b && getMem(b)) view = viewMemory(getMem(b), c || 'words');
    else view = h('section', { class: 'empty' }, h('h1', {}, 'Not found'), h('p', {}, 'That memory doesn’t exist in this browser.'), h('a', { class: 'btn', href: '#/' }, 'Back to memories'));

    const y = window.scrollY;
    $app.replaceChildren(view);
    document.querySelectorAll('[data-nav]').forEach((n) => {
      const on = (n.dataset.nav === 'home' && (!a || a === 'm')) || n.dataset.nav === a;
      n.classList.toggle('active', on);
      if (on) n.setAttribute('aria-current', 'page'); else n.removeAttribute('aria-current');
    });
    const routeKey = [a, b, c].join('/');
    if (routeKey !== lastRoute) { window.scrollTo(0, 0); lastRoute = routeKey; } else window.scrollTo(0, y);
    const m = a === 'm' && getMem(b);
    document.title = m ? `${m.title} — Nostalgiq` : a === 'new' ? 'New memory — Nostalgiq' : a === 'backup' ? 'Backup — Nostalgiq' : 'Nostalgiq';
    void key;
  }

  /* ================= library + search ================= */

  function searchFields(m) {
    const f = [
      { label: 'Title', text: m.title },
      { label: 'When', text: m.when },
      { label: 'Where', text: m.place },
      { label: 'Tags', text: m.tags.join(', ') },
    ];
    m.answers.forEach((a) => f.push({ label: a.id, text: a.text }));
    m.answers.forEach((a) => f.push({ label: `${a.id} question`, text: a.prompt }));
    const v = latestVersion(m);
    if (v) f.push({ label: `Story v${v.n}`, text: v.text });
    m.photos.forEach((p) => { if (p.caption) f.push({ label: 'Photo', text: p.caption }); });
    m.questions.filter((q) => !q.answerId && !q.dismissed).forEach((q) => f.push({ label: 'Question', text: q.text }));
    return f.filter((x) => x.text);
  }

  function matchMemory(m, terms) {
    const fields = searchFields(m);
    const hay = fields.map((f) => f.text.toLowerCase()).join('\n');
    if (!terms.every((t) => hay.includes(t))) return null;
    // snippet: first non-title field containing a term
    for (const f of fields.slice(1)) {
      const low = f.text.toLowerCase();
      const idx = Math.min(...terms.map((t) => { const i = low.indexOf(t); return i < 0 ? Infinity : i; }));
      if (isFinite(idx)) {
        const start = Math.max(0, idx - 70);
        const end = Math.min(f.text.length, idx + 130);
        return { label: f.label, text: (start ? '…' : '') + f.text.slice(start, end) + (end < f.text.length ? '…' : '') };
      }
    }
    return { label: '', text: '' };
  }

  function memoryCard(m, terms, snip) {
    const v = latestVersion(m);
    const st = draftStats(m);
    const clips = m.answers.reduce((n, a) => n + a.audioIds.length, 0);
    const lead = snip && snip.text ? snip : { label: v ? `Story v${v.n}` : 'A1', text: (v ? v.text : (m.answers[0] && m.answers[0].text) || '').slice(0, 200) };
    return h('a', { class: 'mem-card', href: `#/m/${encodeURIComponent(m.id)}` },
      h('div', { class: 'mem-card-head' },
        h('h3', {}, highlight(m.title || 'Untitled memory', terms)),
        h('span', { class: 'muted small' }, fmtDay(m.updatedAt))),
      (m.when || m.place) ? h('p', { class: 'mem-meta' }, highlight([m.when, m.place].filter(Boolean).join(' · '), terms)) : null,
      lead.text ? h('p', { class: 'mem-snippet' }, lead.label ? h('span', { class: 'snip-label' }, lead.label) : null, highlight(lead.text, terms)) : null,
      h('div', { class: 'badges' },
        h('span', { class: 'badge' }, plural(m.answers.length, 'answer')),
        clips ? h('span', { class: 'badge' }, '♪ ' + plural(clips, 'recording')) : null,
        m.photos.length ? h('span', { class: 'badge' }, '▣ ' + plural(m.photos.length, 'photo')) : null,
        st ? h('span', { class: 'badge badge-ir' }, st.pending ? `Retelling: ${st.pending} to review` : 'Retelling ready to approve') : null,
        st && st.flagged ? h('span', { class: 'badge badge-warn' }, plural(st.flagged, 'flag')) : null,
        v ? h('span', { class: 'badge badge-ok' }, `Approved v${v.n}`) : null,
        m.tags.map((t) => h('span', { class: 'badge badge-tag' }, highlight('#' + t, terms)))));
  }

  function viewLibrary() {
    if (!state.memories.length) {
      return h('section', { class: 'hero' },
        h('p', { class: 'eyebrow' }, 'Welcome to Nostalgiq'),
        h('h1', {}, 'Your memories, ', h('em', {}, 'in your own words.')),
        h('p', { class: 'lead' }, 'Write a memory down, add your voice if you like, and get help turning it into a short story — while you stay in charge of every sentence.'),
        h('a', { class: 'btn btn-primary btn-lg', href: '#/new' }, 'Write your first memory'),
        h('ol', { class: 'steps' },
          h('li', {}, h('strong', {}, 'Write & record'), h('span', {}, 'Tell it your way. Recordings are optional.')),
          h('li', {}, h('strong', {}, 'Prepare for AI'), h('span', {}, 'Copy a prompt into any AI assistant for follow-up questions and a short retelling.')),
          h('li', {}, h('strong', {}, 'Check every sentence'), h('span', {}, 'See where each line came from, fix or reject it, then approve the story yourself.')),
          h('li', {}, h('strong', {}, 'Make a memory book'), h('span', {}, 'Add a few photos and turn the pages with the scenery and sounds you described.'))));
    }

    const list = h('div', { class: 'mem-list' });
    const count = h('p', { class: 'muted small result-count', 'aria-live': 'polite' });
    const sortSel = h('select', { class: 'select', 'aria-label': 'Sort memories', onchange: (e) => { ui.sort = e.target.value; fill(); } },
      h('option', { value: 'updated' }, 'Recently changed'),
      h('option', { value: 'created' }, 'Recently added'),
      h('option', { value: 'title' }, 'Title A–Z'));
    sortSel.value = ui.sort || 'updated';

    function fill() {
      const terms = ui.search.toLowerCase().split(/\s+/).filter(Boolean);
      let items = state.memories.map((m) => ({ m, snip: terms.length ? matchMemory(m, terms) : null }))
        .filter((x) => !terms.length || x.snip);
      const sort = ui.sort || 'updated';
      items.sort((x, y) => sort === 'title' ? (x.m.title || '').localeCompare(y.m.title || '')
        : sort === 'created' ? y.m.createdAt.localeCompare(x.m.createdAt)
          : y.m.updatedAt.localeCompare(x.m.updatedAt));
      list.replaceChildren(...items.map((x) => memoryCard(x.m, terms, x.snip)));
      if (!items.length) list.append(h('div', { class: 'empty small-empty' }, h('p', {}, `No memories match “${ui.search}”.`)));
      count.textContent = terms.length ? `${plural(items.length, 'memory', 'memories')} found` : plural(items.length, 'memory', 'memories');
    }

    const input = h('input', {
      type: 'search', class: 'search', placeholder: 'Search words, people, places, stories…', value: ui.search, 'aria-label': 'Search memories',
      oninput: (e) => { ui.search = e.target.value; fill(); },
    });
    fill();
    setTimeout(() => { if (ui.search) input.focus(); }, 0);

    return h('section', {},
      h('div', { class: 'page-head' },
        h('div', {}, h('h1', {}, 'Memories'), count),
        h('a', { class: 'btn btn-primary', href: '#/new' }, '+ New memory')),
      h('div', { class: 'search-row' }, input, sortSel),
      list);
  }

  /* ================= new memory ================= */

  function detailFields(m) {
    return {
      title: h('input', { class: 'input', id: 'f-title', value: m.title || '', placeholder: 'e.g. The summer we built the raft', maxlength: 140 }),
      when: h('input', { class: 'input', id: 'f-when', value: m.when || '', placeholder: 'e.g. Summer 1974, or “when I was about seven”' }),
      place: h('input', { class: 'input', id: 'f-place', value: m.place || '', placeholder: 'e.g. Grandma’s farm' }),
      tags: h('input', { class: 'input', id: 'f-tags', value: (m.tags || []).join(', '), placeholder: 'family, summer, school' }),
    };
  }
  const parseTags = (s) => [...new Set(String(s).split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean))];

  function field(label, input, hint) {
    return h('label', { class: 'field', for: input.id }, h('span', { class: 'field-label' }, label), input, hint ? h('span', { class: 'hint' }, hint) : null);
  }

  function viewNew() {
    const f = detailFields({});
    const text = h('textarea', { class: 'textarea story-input', id: 'f-text', rows: 12, placeholder: 'Start anywhere. What do you remember? Who was there, what could you see or hear, how did it feel?' });
    const pending = [];
    const clipsBox = h('div', { class: 'clips' });
    function drawClips() {
      clipsBox.replaceChildren(...pending.map((p, i) => clipPlayer(p.blob, { duration: p.seconds, name: 'recording-' + (i + 1) }, () => { pending.splice(i, 1); drawClips(); })));
    }
    const rec = recorder(async (blob, seconds) => { pending.push({ blob, seconds }); drawClips(); toast('Recording added — it’s saved when you save the memory'); });
    const pendingPhotos = [];
    const photosBox = h('div', { class: 'photo-grid compact' });
    function drawPhotos() {
      photosBox.replaceChildren(...pendingPhotos.map((p, i) => h('figure', { class: 'photo-tile' },
        h('img', { src: p.url, alt: `Photo ${i + 1}` }),
        h('figcaption', {}, h('button', { type: 'button', class: 'link danger', onclick: () => { URL.revokeObjectURL(p.url); pendingPhotos.splice(i, 1); drawPhotos(); } }, 'Remove')))));
    }
    const photoIn = h('input', {
      type: 'file', accept: 'image/*', multiple: true, id: 'f-photos', class: 'visually-hidden',
      onchange: (e) => {
        const files = [...e.target.files].filter(isImageFile);
        if (e.target.files.length && !files.length) toast('Those files aren’t pictures.', 'warn');
        files.forEach((f) => pendingPhotos.push({ file: f, url: URL.createObjectURL(f) }));
        e.target.value = '';
        drawPhotos();
      },
    });

    async function save() {
      const title = f.title.value.trim();
      const body = text.value.trim();
      if (!body && !pending.length) { toast('Write something or record audio first.', 'warn'); text.focus(); return; }
      const m = upgrade({
        id: uid('m'),
        title: title || (body ? body.split(/[.!?\n]/)[0].slice(0, 60) : 'Untitled memory'),
        when: f.when.value.trim(), place: f.place.value.trim(), tags: parseTags(f.tags.value),
        createdAt: now(), updatedAt: now(),
        answers: [], questions: [], versions: [], draft: null, nextAnswerNum: 1,
      });
      const a = createAnswer(m, 'Your memory, in your own words', text.value.replace(/\s+$/, ''));
      for (const p of pending) {
        const id = uid('au');
        await DB.put('audio', { id, memoryId: m.id, answerId: a.id, blob: p.blob, mime: p.blob.type, duration: p.seconds, createdAt: now() });
        a.audioIds.push(id);
      }
      const added = await storePhotos(m, pendingPhotos.map((p) => p.file));
      pendingPhotos.forEach((p) => URL.revokeObjectURL(p.url));
      await saveMem(m);
      toast(added ? `Memory saved with ${plural(added, 'photo')}` : 'Memory saved');
      go(`#/m/${encodeURIComponent(m.id)}/words`);
    }

    return h('section', { class: 'narrow' },
      h('a', { class: 'back', href: '#/' }, '← All memories'),
      h('h1', {}, 'A new memory'),
      h('p', { class: 'lead' }, 'Write it the way you’d tell it. There’s no right length and no need to be sure of every detail.'),
      h('div', { class: 'card form' },
        field('Title', f.title, 'Optional — we’ll use your first line if you leave it blank.'),
        h('div', { class: 'grid-2' }, field('When', f.when), field('Where', f.place)),
        field('Your memory', text),
        h('div', { class: 'audio-block' },
          h('div', {}, h('span', { class: 'field-label' }, 'Your voice (optional)'), h('p', { class: 'hint' }, 'Record yourself telling it. Recordings stay in this browser.')),
          rec),
        clipsBox,
        h('div', { class: 'audio-block' },
          h('div', {}, h('span', { class: 'field-label' }, 'Photos (optional)'), h('p', { class: 'hint' }, 'Do you have a few pictures from this day? They’ll appear in your memory book.')),
          photoIn,
          h('label', { class: 'btn', for: 'f-photos', tabindex: '0', onkeydown: keyClick }, '+ Add photos')),
        photosBox,
        field('Tags', f.tags, 'Comma-separated.'),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn btn-primary', onclick: save }, 'Save memory'),
          h('a', { class: 'btn btn-ghost', href: '#/' }, 'Cancel'))));
  }

  /* ================= memory page ================= */

  function viewMemory(m, tab) {
    const st = draftStats(m);
    const tabs = [
      ['words', 'Your words', String(m.answers.length)],
      ['ai', 'Prepare with AI', null],
      ['review', 'Review retelling', st ? (st.flagged ? `${st.pending} · ${st.flagged}⚑` : String(st.pending)) : null],
      ['versions', 'Versions', m.versions.length ? String(m.versions.length) : null],
      ['book', 'Memory book', null],
    ];
    if (!tabs.some((t) => t[0] === tab)) tab = 'words';
    const base = `#/m/${encodeURIComponent(m.id)}/`;
    const body = tab === 'ai' ? tabAI(m) : tab === 'review' ? tabReview(m) : tab === 'versions' ? tabVersions(m) : tab === 'book' ? tabBook(m) : tabWords(m);

    return h('section', {},
      h('a', { class: 'back', href: '#/' }, '← All memories'),
      ui.editDetails ? detailsEditor(m) : h('header', { class: 'mem-head' },
        h('div', {},
          h('h1', {}, m.title || 'Untitled memory'),
          h('p', { class: 'mem-meta' }, [m.when, m.place].filter(Boolean).join(' · ') || h('span', { class: 'muted' }, 'No date or place yet'),
            m.tags.map((t) => h('span', { class: 'badge badge-tag' }, '#' + t)))),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { ui.editDetails = true; render(); } }, 'Edit details')),
      h('nav', { class: 'tabs', role: 'tablist' },
        tabs.map(([id, label, count]) => h('a', { href: base + id, role: 'tab', class: 'tab' + (tab === id ? ' active' : ''), 'aria-selected': tab === id ? 'true' : 'false' },
          label, count ? h('span', { class: 'tab-count' }, count) : null))),
      h('div', { class: 'tab-body', role: 'tabpanel' }, body));
  }

  function detailsEditor(m) {
    const f = detailFields(m);
    return h('div', { class: 'card form details-editor' },
      field('Title', f.title),
      h('div', { class: 'grid-2' }, field('When', f.when), field('Where', f.place)),
      field('Tags', f.tags, 'Comma-separated.'),
      h('div', { class: 'actions spread' },
        h('div', { class: 'actions' },
          h('button', {
            type: 'button', class: 'btn btn-primary', onclick: async () => {
              m.title = f.title.value.trim() || 'Untitled memory';
              m.when = f.when.value.trim(); m.place = f.place.value.trim(); m.tags = parseTags(f.tags.value);
              await saveMem(m); ui.editDetails = false; toast('Details saved'); render();
            },
          }, 'Save details'),
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { ui.editDetails = false; render(); } }, 'Cancel')),
        h('button', {
          type: 'button', class: 'btn btn-danger-ghost', onclick: async () => {
            if (!confirm(`Delete “${m.title}”, its recordings, photos and all its versions from this browser? This can’t be undone.`)) return;
            await deleteMemory(m); ui.editDetails = false; toast('Memory deleted'); go('#/');
          },
        }, 'Delete memory')));
  }

  /* ---------- tab: your words ---------- */

  function answerCard(m, a) {
    const ta = h('textarea', { class: 'textarea', rows: rowsFor(a.text, 4), value: a.text, 'aria-label': `Answer ${a.id}`, placeholder: a.audioIds.length ? 'Optional: write down what you said, so the AI can use it.' : 'Write your answer…' });
    const saveBtn = h('button', { type: 'button', class: 'btn btn-sm', disabled: true }, 'Save changes');
    const dirty = h('span', { class: 'muted small' });
    ta.addEventListener('input', () => {
      const changed = ta.value !== a.text;
      saveBtn.disabled = !changed;
      dirty.textContent = changed ? 'Unsaved changes' : '';
    });
    saveBtn.addEventListener('click', async () => {
      a.text = ta.value.replace(/\s+$/, ''); a.updatedAt = now();
      await saveMem(m); toast(`${a.id} saved`); render();
    });
    const rec = recorder(async (blob, seconds) => {
      if (ta.value !== a.text) { a.text = ta.value.replace(/\s+$/, ''); a.updatedAt = now(); }
      const id = uid('au');
      await DB.put('audio', { id, memoryId: m.id, answerId: a.id, blob, mime: blob.type, duration: seconds, createdAt: now() });
      a.audioIds.push(id);
      await saveMem(m); toast('Recording saved'); render();
    });
    const v = latestVersion(m);
    const changedSince = v && v.answersAtApproval && a.id in v.answersAtApproval && v.answersAtApproval[a.id] !== a.text;

    return h('article', { class: 'card answer', id: 'ans-' + a.id },
      h('header', { class: 'answer-head' },
        h('span', { class: 'id-chip' }, a.id),
        h('div', {},
          h('p', { class: 'answer-prompt' }, a.prompt),
          h('p', { class: 'muted small' }, `Added ${fmtDate(a.createdAt)}`, a.updatedAt !== a.createdAt ? ` · edited ${fmtDate(a.updatedAt)}` : '')),
        changedSince ? h('span', { class: 'badge badge-warn', title: `Changed since version ${v.n} was approved` }, `Edited since v${v.n}`) : null),
      ta,
      h('div', { class: 'actions spread' },
        h('div', { class: 'actions' }, saveBtn, dirty),
        h('div', { class: 'actions' }, rec,
          a.id !== 'A1' ? h('button', {
            type: 'button', class: 'link danger', onclick: async () => {
              if (!confirm(`Delete answer ${a.id} and its recordings? Sentences that cite ${a.id} will be flagged.`)) return;
              for (const id of a.audioIds) await DB.del('audio', id);
              m.answers = m.answers.filter((x) => x !== a);
              const q = m.questions.find((x) => x.answerId === a.id);
              if (q) q.answerId = null;
              await saveMem(m); toast(`${a.id} deleted`); render();
            },
          }, 'Delete answer') : null)),
      clipList(m, a));
  }

  function questionCard(m, q) {
    const ta = h('textarea', { class: 'textarea', rows: 3, placeholder: 'Your answer…', 'aria-label': q.text });
    return h('article', { class: 'card question' + (q.dismissed ? ' dismissed' : '') },
      h('header', { class: 'answer-head' },
        h('span', { class: 'id-chip ghost' }, '?'),
        h('div', {},
          h('p', { class: 'answer-prompt' }, q.text),
          h('p', { class: 'muted small' }, q.source === 'ai' ? 'Suggested by the AI — answer only if it’s useful to you' : 'Your own question'))),
      q.dismissed ? null : ta,
      h('div', { class: 'actions' },
        q.dismissed
          ? h('button', { type: 'button', class: 'btn btn-sm', onclick: async () => { q.dismissed = false; await saveMem(m); render(); } }, 'Bring back')
          : [
            h('button', {
              type: 'button', class: 'btn btn-primary btn-sm', onclick: async () => {
                if (!ta.value.trim()) { toast('Write an answer first, or use “Answer by voice”.', 'warn'); ta.focus(); return; }
                const a = createAnswer(m, q.text, ta.value.replace(/\s+$/, ''), q.id);
                await saveMem(m); toast(`Saved as ${a.id}`); render();
              },
            }, 'Save answer'),
            h('button', {
              type: 'button', class: 'btn btn-sm', onclick: async () => {
                const a = createAnswer(m, q.text, ta.value.replace(/\s+$/, ''), q.id);
                await saveMem(m); render();
                const el = document.getElementById('ans-' + a.id);
                if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.querySelector('.btn-rec').focus(); }
                toast(`Created ${a.id} — press Record audio to answer by voice`);
              },
            }, 'Answer by voice'),
            h('button', { type: 'button', class: 'link', onclick: async () => { q.dismissed = true; await saveMem(m); render(); } }, 'Not now'),
          ]));
  }

  function tabWords(m) {
    const open = m.questions.filter((q) => !q.answerId && !q.dismissed);
    const dismissed = m.questions.filter((q) => !q.answerId && q.dismissed);
    const own = h('input', { class: 'input', placeholder: 'Add a question you’d like to answer, e.g. “What did the kitchen smell like?”', 'aria-label': 'Add your own question' });
    const addOwn = async () => {
      if (!own.value.trim()) return;
      const n = addQuestions(m, [own.value], 'you');
      if (!n) { toast('That question is already here.', 'warn'); return; }
      await saveMem(m); render();
    };
    own.addEventListener('keydown', (e) => { if (e.key === 'Enter') addOwn(); });

    return h('div', { class: 'stack' },
      h('p', { class: 'muted' }, 'Each answer has an ID (A1, A2…). The AI must cite these IDs, so you can check every sentence it proposes against what you actually said.'),
      m.answers.map((a) => answerCard(m, a)),
      photosCard(m),
      h('div', { class: 'section-head' },
        h('h2', {}, 'Follow-up questions'),
        h('span', { class: 'muted small' }, open.length ? plural(open.length, 'open question') : '')),
      open.length ? open.map((q) => questionCard(m, q))
        : h('p', { class: 'muted' }, 'No open questions. ', h('a', { href: `#/m/${encodeURIComponent(m.id)}/ai` }, 'Prepare this memory for AI'), ' to get suggestions, or add your own below.'),
      h('div', { class: 'add-row' }, own, h('button', { type: 'button', class: 'btn', onclick: addOwn }, 'Add question')),
      dismissed.length ? h('div', {},
        h('button', { type: 'button', class: 'link', onclick: () => { ui.showDismissed = !ui.showDismissed; render(); } },
          ui.showDismissed ? 'Hide set-aside questions' : `Show ${plural(dismissed.length, 'set-aside question')}`),
        ui.showDismissed ? h('div', { class: 'stack' }, dismissed.map((q) => questionCard(m, q))) : null) : null);
  }

  /* ---------- tab: prepare with AI ---------- */

  function tabAI(m) {
    const used = C.usableAnswers(m);
    const audioOnly = m.answers.filter((a) => !a.text.trim() && a.audioIds.length);
    const prompt = C.buildPrompt(m, ui.aiOpts);
    const promptBox = h('textarea', { class: 'textarea mono', rows: 14, readonly: true, value: prompt, 'aria-label': 'Prompt for the AI assistant' });

    const sel = (key, label, options) => {
      const s = h('select', { class: 'select', 'aria-label': label, onchange: (e) => { ui.aiOpts[key] = isNaN(+e.target.value) ? e.target.value : +e.target.value; render(); } },
        options.map(([v, t]) => h('option', { value: v }, t)));
      s.value = String(ui.aiOpts[key]);
      return h('label', { class: 'inline-field' }, h('span', {}, label), s);
    };

    const reply = h('textarea', { class: 'textarea mono', rows: 10, value: ui.aiReply, placeholder: 'Paste the AI’s whole reply here. It should contain a JSON block with “followUpQuestions” and “retelling”.', 'aria-label': 'AI reply' });
    reply.addEventListener('input', () => { ui.aiReply = reply.value; });

    async function doImport() {
      ui.aiError = '';
      let parsed;
      try { parsed = C.parseAIReply(reply.value); } catch (e) { ui.aiError = e.message; render(); return; }
      if (parsed.sentences.length && m.draft && m.draft.sentences.some((s) => s.status !== 'pending' || s.origin === 'you')) {
        if (!confirm('You’ve already reviewed some sentences in the current draft. Replace that draft with this new retelling?')) return;
      }
      const qAdded = addQuestions(m, parsed.questions, 'ai');
      if (parsed.sentences.length) {
        m.draft = {
          importedAt: now(),
          raw: reply.value,
          sentences: parsed.sentences.map((s) => ({ id: uid('s'), text: s.text, original: s.text, sources: s.sources, status: 'pending', origin: 'ai' })),
        };
      }
      await saveMem(m);
      ui.aiReply = '';
      const st = draftStats(m);
      const parts = [];
      if (parsed.sentences.length) parts.push(plural(parsed.sentences.length, 'sentence'));
      if (qAdded) parts.push(plural(qAdded, 'new question'));
      toast(`Imported ${parts.join(' and ') || 'nothing new'}${parsed.sentences.length && st.flagged ? ` — ${plural(st.flagged, 'sentence')} flagged` : ''}`);
      go(`#/m/${encodeURIComponent(m.id)}/${parsed.sentences.length ? 'review' : 'words'}`);
    }

    return h('div', { class: 'stack' },
      h('div', { class: 'callout' },
        h('strong', {}, 'Nothing is sent anywhere automatically. '),
        'Copy the prompt below into an AI assistant you choose. It will suggest follow-up questions and a short retelling that cites your answers. Then paste its reply back here to check it sentence by sentence.'),
      h('article', { class: 'card' },
        h('div', { class: 'step-head' }, h('span', { class: 'step-num' }, '1'), h('h2', {}, 'Copy the prompt')),
        h('ul', { class: 'checklist' },
          h('li', {}, `Includes ${plural(used.length, 'written answer')} (${used.map((a) => a.id).join(', ') || 'none'})${m.when || m.place ? ', plus when and where' : ''}.`),
          audioOnly.length ? h('li', { class: 'warn-text' }, `${audioOnly.map((a) => a.id).join(', ')} ${audioOnly.length === 1 ? 'has' : 'have'} only a recording. Audio isn’t included — type what you said if you want the AI to use it.`) : null,
          h('li', {}, 'Recordings, tags and earlier versions are not included.')),
        used.length ? null : h('p', { class: 'warn-text' }, 'Write at least one answer first — the AI can only work from your written words.'),
        h('div', { class: 'opts' },
          sel('length', 'Retelling length', [['short', 'Short (3–5 sentences)'], ['medium', 'Medium (5–8)'], ['long', 'Longer (8–12)']]),
          sel('voice', 'Voice', [['first', 'First person (“I”)'], ['third', 'Third person']]),
          sel('questions', 'Follow-up questions', [['3', '3'], ['4', '4'], ['5', '5'], ['6', '6']])),
        promptBox,
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn btn-primary', disabled: !used.length, onclick: () => copyText(prompt) }, 'Copy prompt'),
          h('button', { type: 'button', class: 'btn', disabled: !used.length, onclick: () => downloadBlob(new Blob([prompt], { type: 'text/plain' }), `${slug(m.title)}-prompt.txt`) }, 'Download as .txt'))),
      h('article', { class: 'card' },
        h('div', { class: 'step-head' }, h('span', { class: 'step-num' }, '2'), h('h2', {}, 'Paste the AI’s reply')),
        m.draft ? h('p', { class: 'muted small' }, `Current draft imported ${fmtDate(m.draft.importedAt)}. Importing a new retelling replaces it; new questions are added to your list.`) : null,
        reply,
        ui.aiError ? h('div', { class: 'error-box', role: 'alert' }, ui.aiError) : null,
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn btn-primary', onclick: doImport }, 'Import reply'),
          h('span', { class: 'muted small' }, 'Every sentence is checked against your answers on import.'))));
  }

  /* ---------- tab: review retelling ---------- */

  const STATUS_LABEL = { pending: 'To review', accepted: 'Kept', edited: 'Edited by you', rejected: 'Rejected' };

  function sourcePanel(m, s, check) {
    if (s.origin === 'you') {
      return h('div', { class: 'source-col' }, h('p', { class: 'muted small' }, 'Written by you during review — no AI source to check.'));
    }
    const byId = answersById(m);
    if (!s.sources.length) {
      return h('div', { class: 'source-col' }, h('div', { class: 'source missing' }, h('p', {}, 'No source was cited for this sentence.')));
    }
    return h('div', { class: 'source-col' }, s.sources.map((src, i) => {
      const ans = byId[src.answerId];
      const match = check.matches[i];
      const ex = C.cleanExcerpt(src.excerpt);
      if (!ans) {
        return h('div', { class: 'source missing' },
          h('div', { class: 'source-head' }, h('span', { class: 'id-chip warn' }, src.answerId || '?'), h('span', { class: 'warn-text' }, 'No answer with this ID')),
          ex ? h('blockquote', { class: 'excerpt' }, `“${ex}”`) : null);
      }
      const ok = match && match.found;
      let body;
      const text = ans.text;
      if (ok && text.length > 420) {
        const [s0] = match.ranges[0];
        const e0 = match.ranges[match.ranges.length - 1][1];
        const start = Math.max(0, text.lastIndexOf(' ', Math.max(0, s0 - 160)));
        const end = Math.min(text.length, (text.indexOf(' ', e0 + 160) + 1 || text.length + 1) - 1);
        const shifted = match.ranges.filter(([a, b]) => a >= start && b <= end).map(([a, b]) => [a - start, b - start]);
        body = h('div', {},
          h('p', { class: 'source-text' }, start ? '…' : '', markRanges(text.slice(start, end), shifted), end < text.length ? '…' : ''),
          h('details', {}, h('summary', {}, `Show all of ${ans.id}`), h('p', { class: 'source-text' }, markRanges(text, match.ranges))));
      } else {
        body = h('p', { class: 'source-text' }, ok ? markRanges(text, match.ranges) : text || h('em', { class: 'muted' }, '(no written text)'));
      }
      return h('div', { class: 'source' + (ok && !match.tooShort ? '' : ' mismatch') },
        h('div', { class: 'source-head' },
          h('a', { class: 'id-chip' + (ok && !match.tooShort ? '' : ' warn'), href: `#/m/${encodeURIComponent(m.id)}/words`, title: `Open ${ans.id} in Your words` }, ans.id),
          h('span', { class: 'source-q' }, ans.prompt)),
        !ok && ex ? h('div', { class: 'claimed' }, h('span', { class: 'small warn-text' }, 'AI quoted (not found in your answer):'), h('blockquote', { class: 'excerpt' }, `“${ex}”`)) : null,
        body);
    }));
  }

  function sentenceRow(m, s, idx, total) {
    const d = m.draft;
    const check = C.checkSentence(s, answersById(m));
    const editing = ui.editingSentence === s.id;
    const save = async () => { await saveMem(m); render(); };
    const set = (status) => async () => { s.status = status; await save(); };
    const move = (dir) => async () => {
      const j = idx + dir;
      if (j < 0 || j >= d.sentences.length) return;
      [d.sentences[idx], d.sentences[j]] = [d.sentences[j], d.sentences[idx]];
      await save();
    };

    let main;
    if (editing) {
      const ta = h('textarea', { class: 'textarea', rows: rowsFor(s.text, 3, 8), value: s.text, 'aria-label': 'Edit sentence' });
      setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
      const commit = async () => {
        const v = ta.value.trim();
        if (!v) { toast('A sentence can’t be empty — reject it instead.', 'warn'); return; }
        s.text = v;
        s.status = s.origin === 'you' ? 'accepted' : (C.normalize(v) === C.normalize(s.original) ? 'accepted' : 'edited');
        ui.editingSentence = null;
        await save();
      };
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) commit();
        if (e.key === 'Escape') { ui.editingSentence = null; render(); }
      });
      main = h('div', {}, ta, h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: commit }, 'Save sentence'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { ui.editingSentence = null; render(); } }, 'Cancel'),
        h('span', { class: 'muted small' }, '⌘/Ctrl + Enter to save')));
    } else {
      main = h('p', { class: 'sentence-text' }, s.text);
    }

    const btn = (label, fn, cls) => h('button', { type: 'button', class: 'btn btn-sm ' + (cls || ''), onclick: fn }, label);
    const edit = () => { ui.editingSentence = s.id; render(); };
    let actions;
    if (editing) actions = null;
    else if (s.origin === 'you') actions = [btn('Edit', edit), btn('Remove', async () => { d.sentences.splice(idx, 1); await save(); }, 'btn-ghost')];
    else if (s.status === 'pending') actions = [btn('Keep', set('accepted'), 'btn-ok'), btn('Edit', edit), btn('Reject', set('rejected'), 'btn-ghost')];
    else if (s.status === 'accepted') actions = [btn('Edit', edit), btn('Reject', set('rejected'), 'btn-ghost'), btn('Undo', set('pending'), 'btn-ghost')];
    else if (s.status === 'edited') actions = [btn('Edit again', edit), btn('Use AI wording', async () => { s.text = s.original; s.status = 'accepted'; await save(); }, 'btn-ghost'), btn('Reject', set('rejected'), 'btn-ghost')];
    else actions = [btn('Restore', set('pending'))];

    return h('article', { class: `sentence status-${s.status}${check.flags.length ? ' flagged' : ''}`, id: 'sent-' + s.id },
      h('div', { class: 'sentence-col' },
        h('div', { class: 'sentence-top' },
          h('span', { class: 'sent-num' }, String(idx + 1)),
          h('span', { class: `status-chip ${s.status}` }, s.origin === 'you' ? 'Your sentence' : STATUS_LABEL[s.status]),
          h('span', { class: 'reorder' },
            h('button', { type: 'button', class: 'icon-btn', disabled: idx === 0, 'aria-label': 'Move up', onclick: move(-1) }, '↑'),
            h('button', { type: 'button', class: 'icon-btn', disabled: idx === total - 1, 'aria-label': 'Move down', onclick: move(1) }, '↓'))),
        main,
        check.flags.length ? h('ul', { class: 'flags' }, check.flags.map((f) => h('li', { class: 'flag' }, h('strong', {}, '⚑ ' + f.label), ' — ', f.detail))) : null,
        s.origin === 'ai' && s.status === 'edited' ? h('details', { class: 'orig' }, h('summary', {}, 'AI’s original wording'), h('p', {}, s.original)) : null,
        actions ? h('div', { class: 'actions' }, actions) : null),
      sourcePanel(m, s, check));
  }

  function tabReview(m) {
    const base = `#/m/${encodeURIComponent(m.id)}/`;
    const d = m.draft;
    const latest = latestVersion(m);
    if (!d || !d.sentences.length) {
      return h('div', { class: 'empty' },
        h('h2', {}, 'No retelling to review'),
        h('p', {}, 'Prepare this memory for an AI assistant, then paste its reply to review the proposed retelling here.'),
        h('div', { class: 'actions center' },
          h('a', { class: 'btn btn-primary', href: base + 'ai' }, 'Prepare with AI'),
          latest ? h('button', { type: 'button', class: 'btn', onclick: () => startDraftFromVersion(m, latest) }, `Revise version ${latest.n}`) : null));
    }

    const st = draftStats(m);
    const byId = answersById(m);
    const rows = d.sentences.map((s, i) => ({ s, i, flagged: C.checkSentence(s, byId).flags.length > 0 }));
    const shown = rows.filter((r) => ui.reviewFilter === 'flagged' ? r.flagged : ui.reviewFilter === 'pending' ? r.s.status === 'pending' : true);
    const kept = d.sentences.filter((s) => s.status === 'accepted' || s.status === 'edited');
    const finalText = kept.map((s) => s.text.trim()).join(' ');

    const filterBtn = (id, label) => h('button', { type: 'button', class: 'pill' + (ui.reviewFilter === id ? ' active' : ''), 'aria-pressed': ui.reviewFilter === id ? 'true' : 'false', onclick: () => { ui.reviewFilter = id; render(); } }, label);

    const newSentence = h('textarea', { class: 'textarea', rows: 2, placeholder: 'Add a sentence in your own words (it goes at the end; use the arrows to move it).', 'aria-label': 'Add your own sentence' });

    const note = h('input', { class: 'input', placeholder: 'Optional note, e.g. “Added the part about the dog”', 'aria-label': 'Version note' });
    const confirmBox = h('input', { type: 'checkbox', id: 'approve-check' });
    const approveBtn = h('button', { type: 'button', class: 'btn btn-primary', disabled: true }, `Approve as version ${(latest ? latest.n : 0) + 1}`);
    const blocker = st.pending ? `Decide on ${plural(st.pending, 'remaining sentence')} first.` : !kept.length ? 'Keep at least one sentence.' : '';
    confirmBox.addEventListener('change', () => { approveBtn.disabled = !!blocker || !confirmBox.checked; });
    approveBtn.addEventListener('click', async () => {
      if (blocker || !confirmBox.checked) return;
      const flagged = kept.filter((s) => C.checkSentence(s, byId).flags.length);
      if (flagged.length && !confirm(`${plural(flagged.length, 'sentence')} you’re keeping still ${flagged.length === 1 ? 'has' : 'have'} source warnings. They’ll be marked in the saved version. Approve anyway?`)) return;
      const v = {
        n: (latest ? latest.n : 0) + 1,
        createdAt: now(),
        note: note.value.trim(),
        text: finalText,
        sentences: kept.map((s) => ({ text: s.text.trim(), status: s.status, origin: s.origin, original: s.original, sources: s.sources, flags: C.checkSentence(s, byId).flags.map((f) => f.type) })),
        answersAtApproval: Object.fromEntries(m.answers.map((a) => [a.id, a.text])),
        fromVersion: d.fromVersion || null,
      };
      m.versions.push(v);
      m.draft = null;
      ui.reviewFilter = 'all';
      await saveMem(m);
      toast(`Version ${v.n} approved and saved`);
      go(base + 'versions');
    });

    const diffVsLatest = latest && ui.openDiff['draft'];

    return h('div', { class: 'review' },
      h('div', { class: 'review-bar card' },
        h('div', { class: 'review-stats' },
          h('span', {}, h('strong', {}, st.total), ' sentences'),
          h('span', {}, h('strong', {}, st.pending), ' to review'),
          h('span', {}, h('strong', {}, (st.accepted || 0) + (st.edited || 0)), ' kept'),
          h('span', {}, h('strong', {}, st.rejected || 0), ' rejected'),
          h('span', { class: st.flagged ? 'warn-text' : '' }, h('strong', {}, st.flagged), ' flagged')),
        h('div', { class: 'pills' }, filterBtn('all', 'All'), filterBtn('pending', 'To review'), filterBtn('flagged', 'Flagged'))),
      h('p', { class: 'muted small' },
        d.fromVersion ? `Revising version ${d.fromVersion}. ` : `Imported ${fmtDate(d.importedAt)}. `,
        'Highlighted words on the right are the excerpts the AI quoted from your answers. ⚑ marks a sentence that cites an unknown answer, gives no source, or quotes words that aren’t in your answer.'),
      h('div', { class: 'col-labels' }, h('span', {}, 'Proposed sentence'), h('span', {}, 'Where it came from')),
      shown.length ? shown.map((r) => sentenceRow(m, r.s, r.i, d.sentences.length)) : h('p', { class: 'muted empty small-empty' }, 'Nothing here with this filter.'),
      h('div', { class: 'add-row card' }, newSentence, h('button', {
        type: 'button', class: 'btn', onclick: async () => {
          const t = newSentence.value.trim();
          if (!t) return;
          d.sentences.push({ id: uid('s'), text: t, original: t, sources: [], status: 'accepted', origin: 'you' });
          await saveMem(m); render();
        },
      }, 'Add sentence')),
      h('article', { class: 'card final' },
        h('div', { class: 'section-head' },
          h('h2', {}, 'Your story so far'),
          latest ? h('button', { type: 'button', class: 'link', onclick: () => { ui.openDiff['draft'] = !ui.openDiff['draft']; render(); } }, diffVsLatest ? 'Hide changes' : `Compare with version ${latest.n}`) : null),
        diffVsLatest
          ? h('div', { class: 'story diff' }, renderDiff(latest.text, finalText))
          : h('div', { class: 'story' }, finalText || h('span', { class: 'muted' }, 'Kept sentences appear here.')),
        h('div', { class: 'approve' },
          field('Version note', note),
          h('label', { class: 'check', for: 'approve-check' }, confirmBox, h('span', {}, 'I’ve read this story and I’m approving it as my own retelling.')),
          blocker ? h('p', { class: 'warn-text small' }, blocker) : (st.flaggedKept ? h('p', { class: 'warn-text small' }, `${plural(st.flaggedKept, 'kept sentence')} still ${st.flaggedKept === 1 ? 'has' : 'have'} a source warning.`) : null),
          h('div', { class: 'actions spread' },
            approveBtn,
            h('button', {
              type: 'button', class: 'btn btn-danger-ghost btn-sm', onclick: async () => {
                if (!confirm('Discard this draft retelling? Your answers and saved versions are not affected.')) return;
                m.draft = null; await saveMem(m); toast('Draft discarded'); render();
              },
            }, 'Discard draft')))));
  }

  async function startDraftFromVersion(m, v) {
    if (m.draft && !confirm('Replace the current draft with a copy of version ' + v.n + '?')) return;
    m.draft = {
      importedAt: now(),
      fromVersion: v.n,
      sentences: v.sentences.map((s) => ({ id: uid('s'), text: s.text, original: s.origin === 'ai' ? (s.original || s.text) : s.text, sources: s.sources || [], status: s.status === 'edited' ? 'edited' : 'accepted', origin: s.origin || 'ai' })),
    };
    await saveMem(m);
    toast(`Draft started from version ${v.n}`);
    go(`#/m/${encodeURIComponent(m.id)}/review`);
  }

  /* ---------- tab: versions ---------- */

  function renderDiff(a, b) {
    return C.diffWords(a, b).map((p) => p.type === 'eq' ? p.text : h(p.type === 'add' ? 'ins' : 'del', {}, p.text));
  }

  function changeSummary(prev, v) {
    const d = C.diffSentences(prev.sentences.map((s) => s.text), v.sentences.map((s) => s.text));
    const parts = [];
    if (d.changed) parts.push(`${d.changed} reworded`);
    if (d.added) parts.push(`${d.added} added`);
    if (d.removed) parts.push(`${d.removed} removed`);
    return { d, text: parts.length ? parts.join(' · ') : 'No wording changes' };
  }

  function tabVersions(m) {
    if (!m.versions.length) {
      return h('div', { class: 'empty' },
        h('h2', {}, 'No approved versions yet'),
        h('p', {}, 'When you approve a retelling, it’s saved here as a version. Later versions show what changed.'),
        h('a', { class: 'btn btn-primary', href: `#/m/${encodeURIComponent(m.id)}/${m.draft ? 'review' : 'ai'}` }, m.draft ? 'Continue reviewing' : 'Prepare with AI'));
    }
    const byId = answersById(m);
    const list = [...m.versions].reverse();
    return h('div', { class: 'stack' },
      list.map((v) => {
        const idx = m.versions.indexOf(v);
        const prev = idx > 0 ? m.versions[idx - 1] : null;
        const key = String(v.n);
        const cmpN = ui.compareWith[key] != null ? ui.compareWith[key] : prev ? prev.n : null;
        const cmp = m.versions.find((x) => x.n === cmpN) || null;
        const summary = prev ? changeSummary(prev, v) : null;
        const flaggedKept = v.sentences.filter((s) => s.flags && s.flags.length).length;
        const cited = [...new Set(v.sentences.flatMap((s) => (s.sources || []).map((x) => x.answerId)))];
        const drift = cited.filter((id) => v.answersAtApproval && id in v.answersAtApproval && (!byId[id] || byId[id].text !== v.answersAtApproval[id]));
        const isOpen = !!ui.openDiff[key];

        const cmpSel = m.versions.length > 1 ? h('select', {
          class: 'select select-sm', 'aria-label': 'Compare with version',
          onchange: (e) => { ui.compareWith[key] = +e.target.value; ui.openDiff[key] = true; render(); },
        }, m.versions.filter((x) => x.n !== v.n).map((x) => h('option', { value: x.n }, `v${x.n}`))) : null;
        if (cmpSel && cmpN != null) cmpSel.value = String(cmpN);

        return h('article', { class: 'card version' + (idx === m.versions.length - 1 ? ' current' : '') },
          h('header', { class: 'version-head' },
            h('div', {},
              h('h2', {}, `Version ${v.n}`, idx === m.versions.length - 1 ? h('span', { class: 'badge badge-ir' }, 'Current') : null),
              h('p', { class: 'muted small' }, `Approved by you · ${fmtDate(v.createdAt)}`, v.fromVersion ? ` · revised from v${v.fromVersion}` : '')),
            h('div', { class: 'badges' },
              summary ? h('span', { class: 'badge ' + (summary.d.added + summary.d.removed + summary.d.changed ? 'badge-change' : '') }, `vs v${prev.n}: ${summary.text}`) : h('span', { class: 'badge' }, 'First version'),
              flaggedKept ? h('span', { class: 'badge badge-warn', title: 'These sentences had source warnings when you approved them' }, `${plural(flaggedKept, 'sentence')} approved with warnings`) : null,
              drift.length ? h('span', { class: 'badge badge-warn', title: 'These answers have been edited or removed since this version was approved' }, `${drift.join(', ')} changed since approval`) : null)),
          v.note ? h('p', { class: 'version-note' }, '“', v.note, '”') : null,
          isOpen && cmp
            ? h('div', {},
              h('p', { class: 'muted small diff-legend' }, `Changes from v${cmp.n} to v${v.n}: `, h('ins', {}, 'added'), ' ', h('del', {}, 'removed')),
              h('div', { class: 'story diff' }, cmp.n < v.n ? renderDiff(cmp.text, v.text) : renderDiff(v.text, cmp.text)))
            : h('div', { class: 'story' }, v.text),
          h('details', { class: 'sources-list' },
            h('summary', {}, 'Sentence sources'),
            h('ol', {}, v.sentences.map((s) => h('li', {},
              h('span', {}, s.text), ' ',
              s.origin === 'you' ? h('span', { class: 'badge' }, 'your sentence')
                : (s.sources || []).map((x) => h('span', { class: 'id-chip small' + (s.flags && s.flags.length ? ' warn' : '') }, x.answerId || '?')),
              s.status === 'edited' ? h('span', { class: 'badge' }, 'edited') : null)))),
          h('div', { class: 'actions' },
            cmp ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { ui.openDiff[key] = !isOpen; render(); } }, isOpen ? 'Hide changes' : `Show changes vs v${cmp.n}`) : null,
            isOpen && cmpSel ? h('label', { class: 'inline-field' }, h('span', {}, 'Compare with'), cmpSel) : null,
            h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => copyText(v.text) }, 'Copy text'),
            h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => downloadBlob(new Blob([`${m.title}\n${[m.when, m.place].filter(Boolean).join(' · ')}\n\n${v.text}\n\n— Version ${v.n}, approved ${fmtDate(v.createdAt)}\n`], { type: 'text/plain' }), `${slug(m.title)}-v${v.n}.txt`) }, 'Download .txt'),
            h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => startDraftFromVersion(m, v) }, 'Revise from this version')));
      }));
  }

  /* ================= photos ================= */

  const photoUrls = new Map();
  const isImageFile = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|gif|webp|avif|bmp)$/i.test(f.name || '');
  const keyClick = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } };

  function photoURL(id) {
    if (photoUrls.has(id)) return Promise.resolve(photoUrls.get(id));
    return DB.get('photos', id).then((p) => {
      if (!p) return null;
      const u = URL.createObjectURL(p.blob);
      photoUrls.set(id, u);
      return u;
    });
  }

  function photoImg(id, attrs) {
    const img = h('img', Object.assign({ alt: '', decoding: 'async' }, attrs));
    if (photoUrls.has(id)) img.src = photoUrls.get(id);
    else photoURL(id).then((u) => { if (u) img.src = u; else img.classList.add('missing'); });
    return img;
  }

  function forgetPhotoURL(id) {
    const u = photoUrls.get(id);
    if (u) { URL.revokeObjectURL(u); photoUrls.delete(id); }
  }

  /** Scales big camera photos down so storage stays small. Returns null if the browser can't read the image. */
  async function shrinkImage(file, max) {
    let bmp;
    try { bmp = await createImageBitmap(file); } catch { return null; }
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 1.5e6) return { blob: file, width: bmp.width, height: bmp.height };
    const w = Math.round(bmp.width * scale), hgt = Math.round(bmp.height * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = hgt;
    c.getContext('2d').drawImage(bmp, 0, 0, w, hgt);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
    return { blob: blob || file, width: w, height: hgt };
  }

  async function storePhotos(m, files) {
    let added = 0, unreadable = 0;
    for (const f of files) {
      if (!isImageFile(f)) continue;
      const img = await shrinkImage(f, 1800);
      if (!img) { unreadable++; continue; }
      const id = uid('ph');
      await DB.put('photos', { id, memoryId: m.id, blob: img.blob, mime: img.blob.type, width: img.width, height: img.height, name: f.name, createdAt: now() });
      m.photos.push({ id, caption: '', addedAt: now() });
      added++;
    }
    if (unreadable) toast(`${plural(unreadable, 'photo')} couldn’t be opened in this browser. Try saving it as a JPEG first.`, 'warn');
    return added;
  }

  function photoTile(m, p, i) {
    const cap = h('input', { class: 'input input-sm', value: p.caption || '', placeholder: 'Caption — who or what is this?', 'aria-label': `Caption for photo ${i + 1}`, maxlength: 160 });
    cap.addEventListener('change', async () => { p.caption = cap.value.trim(); await saveMem(m); toast('Caption saved'); });
    const move = (d) => async () => {
      const j = i + d;
      if (j < 0 || j >= m.photos.length) return;
      [m.photos[i], m.photos[j]] = [m.photos[j], m.photos[i]];
      await saveMem(m); render();
    };
    const isBackdrop = m.book && m.book.backdrop === 'photo' && m.book.backdropPhoto === p.id;
    return h('figure', { class: 'photo-tile' },
      photoImg(p.id, { alt: p.caption || `Photo ${i + 1}` }),
      h('figcaption', {},
        cap,
        h('div', { class: 'photo-actions' },
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move earlier', disabled: i === 0, onclick: move(-1) }, '←'),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move later', disabled: i === m.photos.length - 1, onclick: move(1) }, '→'),
          isBackdrop ? h('span', { class: 'badge badge-ok' }, 'Book background')
            : h('button', {
              type: 'button', class: 'link', onclick: async () => {
                const b = bookSettings(m, true);
                b.backdrop = 'photo'; b.backdropPhoto = p.id;
                await saveMem(m); toast('Set as the memory book background'); render();
              },
            }, 'Use as book background'),
          h('button', {
            type: 'button', class: 'link danger', onclick: async () => {
              if (!confirm('Remove this photo from Nostalgiq? This can’t be undone.')) return;
              await DB.del('photos', p.id);
              forgetPhotoURL(p.id);
              m.photos = m.photos.filter((x) => x !== p);
              if (m.book && m.book.backdropPhoto === p.id) { m.book.backdrop = 'scene'; m.book.backdropPhoto = null; }
              await saveMem(m); toast('Photo removed'); render();
            },
          }, 'Remove'))));
  }

  function photoManager(m) {
    const inputId = 'ph-in-' + m.id;
    const input = h('input', {
      type: 'file', accept: 'image/*', multiple: true, class: 'visually-hidden', id: inputId,
      onchange: async (e) => {
        const files = [...e.target.files];
        e.target.value = '';
        if (files.length && !files.some(isImageFile)) { toast('Those files aren’t pictures.', 'warn'); return; }
        const n = await storePhotos(m, files);
        if (n) { await saveMem(m); toast(`Added ${plural(n, 'photo')}`); render(); }
      },
    });
    return h('div', { class: 'stack-sm' },
      m.photos.length ? h('div', { class: 'photo-grid' }, m.photos.map((p, i) => photoTile(m, p, i))) : null,
      h('div', { class: 'actions' }, input, h('label', { class: 'btn', for: inputId, tabindex: '0', onkeydown: keyClick }, m.photos.length ? '+ Add more photos' : '+ Add photos')));
  }

  function photosCard(m) {
    return h('article', { class: 'card' },
      h('div', { class: 'section-head' },
        h('h2', {}, 'Photos'),
        m.photos.length ? h('span', { class: 'muted small' }, plural(m.photos.length, 'photo')) : null),
      m.photos.length ? h('p', { class: 'muted small' }, 'These appear in your memory book, in this order. Captions are searchable.')
        : h('p', { class: 'photo-prompt' }, h('span', { class: 'photo-prompt-icon', 'aria-hidden': 'true' }, '▣'),
          h('span', {}, h('strong', {}, 'Do you have pictures from this memory? '), 'Add a few — the people, the place, anything that brings it back. They’ll appear on the pages of your ',
            h('a', { href: `#/m/${encodeURIComponent(m.id)}/book` }, 'memory book'), '.')),
      photoManager(m));
  }

  /* ================= memory book ================= */

  function bookDefaults(m) {
    const d = A.detect(m);
    return {
      setting: d.setting ? d.setting.id : 'garden',
      time: d.time ? d.time.id : 'day',
      weather: d.weather ? d.weather.id : 'clear',
      backdrop: 'scene', backdropPhoto: null,
      sounds: d.sounds.map((x) => x.id),
      volume: 0.6,
    };
  }

  /** Until the person changes something, the book follows suggestions from their words. */
  function bookSettings(m, forWrite) {
    if (m.book) return m.book;
    const b = bookDefaults(m);
    if (forWrite) m.book = b;
    return b;
  }

  function splitSentences(text) {
    return (String(text || '').replace(/\s+/g, ' ').match(/[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)/g) || []).map((x) => x.trim()).filter(Boolean);
  }

  function bookStory(m) {
    const v = latestVersion(m);
    if (v) return { sentences: v.sentences.map((x) => x.text), approved: true, from: `Your approved retelling · version ${v.n} · ${fmtDay(v.createdAt)}` };
    const a1 = m.answers.find((a) => a.text.trim());
    return { sentences: a1 ? splitSentences(a1.text) : [], approved: false, from: a1 ? `In your own words (${a1.id})` : '' };
  }

  function bookPages(m) {
    const story = bookStory(m);
    const photos = m.photos.slice();
    const pages = [{ type: 'cover', photo: photos[0] || null }];
    const chunks = [];
    let cur = [], len = 0;
    for (const s of story.sentences) {
      if (cur.length && (len + s.length > 340 || cur.length >= 4)) { chunks.push(cur); cur = []; len = 0; }
      cur.push(s); len += s.length + 1;
    }
    if (cur.length) chunks.push(cur);
    let pi = photos.length > chunks.length ? 1 : 0;
    chunks.forEach((c) => pages.push({ type: 'story', sentences: c, photo: photos[pi++] || null }));
    const rest = photos.slice(Math.max(pi, photos.length ? 1 : 0));
    for (let i = 0; i < rest.length; i += 4) pages.push({ type: 'gallery', photos: rest.slice(i, i + 4) });
    pages.push({ type: 'end' });
    return { pages, story };
  }

  function polaroid(p, rot) {
    return h('figure', { class: 'polaroid', style: `--rot:${rot}deg` },
      photoImg(p.id, { alt: p.caption || 'A photo from this memory' }),
      p.caption ? h('figcaption', {}, p.caption) : null);
  }

  function bookVoices(m) {
    const box = h('div', { class: 'book-voices' });
    const withAudio = m.answers.filter((a) => a.audioIds.length);
    if (!withAudio.length) return box;
    box.append(h('p', { class: 'book-voices-head' }, 'Hear it in your own voice'));
    withAudio.forEach((a) => a.audioIds.forEach((id) => {
      DB.get('audio', id).then((clip) => {
        if (!clip) return;
        const url = URL.createObjectURL(clip.blob);
        objectUrls.push(url);
        const el = h('audio', { controls: true, preload: 'metadata', src: url, 'aria-label': `Your recording for ${a.id}` });
        el.addEventListener('play', () => S.setDuck(true));
        el.addEventListener('pause', () => S.setDuck(false));
        el.addEventListener('ended', () => S.setDuck(false));
        box.append(h('div', { class: 'book-voice' }, h('span', { class: 'id-chip small' }, a.id), el));
      });
    }));
    return box;
  }

  function bookPage(m, page, idx, story) {
    if (page.type === 'cover') {
      return h('div', { class: 'book-page cover' + (page.photo ? '' : ' no-photo') },
        page.photo ? polaroid(page.photo, -3) : null,
        h('div', { class: 'cover-text' },
          h('p', { class: 'eyebrow' }, 'A memory book'),
          h('h2', { class: 'book-title' }, m.title || 'Untitled memory'),
          (m.when || m.place) ? h('p', { class: 'book-meta' }, [m.when, m.place].filter(Boolean).join(' · ')) : null,
          story.sentences.length ? h('p', { class: 'book-hint' }, 'Turn the page →') : h('p', { class: 'book-hint' }, 'Write your memory to fill these pages.')));
    }
    if (page.type === 'story') {
      const side = idx % 2 ? 'photo-right' : 'photo-left';
      return h('div', { class: 'book-page story-page ' + (page.photo ? side : 'text-only') },
        page.photo ? polaroid(page.photo, idx % 2 ? 2.5 : -2.5) : null,
        h('div', { class: 'book-text' }, h('p', {}, page.sentences.join(' '))));
    }
    if (page.type === 'gallery') {
      return h('div', { class: 'book-page gallery-page' },
        h('div', { class: 'gallery-grid' }, page.photos.map((p, i) => polaroid(p, [-3, 2, -1.5, 3][i % 4]))));
    }
    return h('div', { class: 'book-page end-page' },
      h('p', { class: 'book-fin' }, '— the end —'),
      h('p', { class: 'book-from' }, story.from || ''),
      bookVoices(m));
  }

  function bookStage(m, b) {
    const { pages, story } = bookPages(m);
    let idx = Math.min(ui.bookPage[m.id] || 0, pages.length - 1);
    const bg = h('div', { class: 'book-bg' });
    const photoBackdrop = b.backdrop === 'photo' && m.photos.some((p) => p.id === b.backdropPhoto);
    if (photoBackdrop) bg.append(photoImg(b.backdropPhoto, { class: 'backdrop' }), h('div', { class: 'backdrop-shade' }));
    else bg.innerHTML = A.sceneSVG({ setting: b.setting, time: b.time, weather: b.weather, birds: b.sounds.includes('birds'), id: 'bk' });

    const pageBox = h('div', { class: 'book-page-wrap', 'aria-live': 'polite' });
    const counter = h('span', { class: 'book-count' });
    const prev = h('button', { type: 'button', class: 'book-nav', 'aria-label': 'Previous page' }, '‹');
    const next = h('button', { type: 'button', class: 'book-nav', 'aria-label': 'Next page' }, '›');
    const soundBtn = h('button', { type: 'button', class: 'btn btn-sm book-sound' });
    const fsBtn = h('button', { type: 'button', class: 'btn btn-sm book-fs' }, '⛶ Full screen');
    const stage = h('div', { class: 'book-stage', tabindex: '0', role: 'region', 'aria-label': 'Memory book — use the arrow keys to turn pages' },
      bg, pageBox,
      h('div', { class: 'book-controls' }, prev, counter, next, h('span', { class: 'spacer' }), soundBtn, fsBtn));

    function draw() {
      pageBox.replaceChildren(bookPage(m, pages[idx], idx, story));
      counter.textContent = `${idx + 1} / ${pages.length}`;
      prev.disabled = idx === 0;
      next.disabled = idx === pages.length - 1;
      ui.bookPage[m.id] = idx;
    }
    function drawSound() {
      const on = S.playing && S.owner === m.id;
      soundBtn.textContent = on ? '❚❚ Pause sounds' : '♪ Play sounds';
      soundBtn.classList.toggle('on', on);
      soundBtn.disabled = !b.sounds.length;
      soundBtn.title = b.sounds.length ? b.sounds.map((id) => (A.SOUNDS.find((x) => x.id === id) || {}).label).join(', ') : 'Choose sounds below';
    }
    const turn = (d) => { const j = idx + d; if (j >= 0 && j < pages.length) { idx = j; draw(); } };
    prev.addEventListener('click', () => turn(-1));
    next.addEventListener('click', () => turn(1));
    stage.addEventListener('keydown', (e) => {
      if (e.target.closest('audio,input,button') && e.target !== stage && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); turn(1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); turn(-1); }
    });
    soundBtn.addEventListener('click', async () => {
      if (S.playing && S.owner === m.id) S.pause();
      else if (!(await S.play(b.sounds, b.volume, m.id))) toast('This browser can’t play generated sounds.', 'warn');
      drawSound();
    });
    fsBtn.addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (stage.requestFullscreen) stage.requestFullscreen().catch(() => toast('Full screen isn’t available here.', 'warn'));
    });
    draw();
    drawSound();
    return { stage, story };
  }

  function evidenceLine(ev) {
    if (!ev || !ev.length) return null;
    const e = ev[0];
    return h('span', { class: 'evidence' }, 'You wrote ', h('q', {}, e.snippet), ` · ${e.source}`);
  }

  function tabBook(m) {
    const b = bookSettings(m);
    const d = A.detect(m);
    const { stage, story } = bookStage(m, b);
    const update = async (fn) => {
      const w = bookSettings(m, true);
      fn(w);
      await saveMem(m);
      if (S.owner === m.id) S.set(w.sounds);
      render();
    };

    const chipRow = (label, list, key, sugg) => h('div', { class: 'chip-field' },
      h('span', { class: 'field-label' }, label),
      h('div', { class: 'chips', role: 'group', 'aria-label': label },
        list.map((o) => h('button', {
          type: 'button', class: 'chip' + (b[key] === o.id ? ' active' : ''), 'aria-pressed': b[key] === o.id ? 'true' : 'false',
          onclick: () => update((w) => { w[key] = o.id; w.backdrop = 'scene'; }),
        }, o.label, sugg && sugg.id === o.id ? h('span', { class: 'chip-star', title: 'Suggested from your words' }, ' ★') : null))),
      sugg ? evidenceLine(sugg.evidence) : null);

    const detected = Object.fromEntries(d.sounds.map((x) => [x.id, x]));
    const NOTES = { music: 'A gentle tune — not your actual song', gathering: 'A murmur of voices, no words', water: 'Small waves at a shore' };
    const soundRows = A.SOUNDS.map((snd) => {
      const on = b.sounds.includes(snd.id);
      const box = h('input', { type: 'checkbox', checked: on, 'aria-label': snd.label });
      box.addEventListener('change', () => update((w) => {
        w.sounds = box.checked ? [...new Set([...w.sounds, snd.id])] : w.sounds.filter((x) => x !== snd.id);
      }));
      return h('label', { class: 'sound-opt' + (on ? ' on' : '') },
        box,
        h('span', {},
          h('strong', {}, snd.label, detected[snd.id] ? h('span', { class: 'chip-star', title: 'You described this' }, ' ★') : null),
          NOTES[snd.id] ? h('span', { class: 'evidence' }, NOTES[snd.id]) : null,
          detected[snd.id] ? evidenceLine(detected[snd.id].evidence) : null));
    });
    const vol = h('input', { type: 'range', class: 'range', min: '0', max: '1', step: '0.05', value: String(b.volume), 'aria-label': 'Sound volume' });
    vol.addEventListener('input', () => S.setVolume(+vol.value));
    vol.addEventListener('change', async () => { bookSettings(m, true).volume = +vol.value; await saveMem(m); });

    const usingPhoto = b.backdrop === 'photo' && m.photos.some((p) => p.id === b.backdropPhoto);

    return h('div', { class: 'stack' },
      h('p', { class: 'muted' }, 'Your story, set in the scene you described. Choose the scenery and sounds, add a few photos, then turn the pages.'),
      story.approved ? null : h('div', { class: 'callout' },
        story.sentences.length ? h('span', {}, h('strong', {}, 'This book uses your own words from A1. '), 'Approve a retelling in ', h('a', { href: `#/m/${encodeURIComponent(m.id)}/review` }, 'Review'), ' to use it here instead.')
          : h('span', {}, 'Write your memory in ', h('a', { href: `#/m/${encodeURIComponent(m.id)}/words` }, 'Your words'), ' to fill these pages.')),
      stage,
      h('div', { class: 'book-setup' },
        h('article', { class: 'card' },
          h('div', { class: 'section-head' }, h('h2', {}, 'Scenery'),
            m.book ? h('button', { type: 'button', class: 'link', onclick: async () => { m.book = null; await saveMem(m); if (S.owner === m.id) S.set(bookSettings(m).sounds); render(); } }, 'Reset to suggestions') : null),
          h('p', { class: 'muted small' }, '★ marks what Nostalgiq found in your own words. You decide what the book shows.'),
          usingPhoto ? h('p', { class: 'small' }, 'Showing one of your photos as the background. ', h('button', { type: 'button', class: 'link', onclick: () => update((w) => { w.backdrop = 'scene'; }) }, 'Use an illustrated scene instead')) : null,
          chipRow('Place', A.SETTINGS, 'setting', d.setting),
          chipRow('Time of day', A.TIMES, 'time', d.time),
          chipRow('Weather', A.WEATHER, 'weather', d.weather)),
        h('article', { class: 'card' },
          h('div', { class: 'section-head' }, h('h2', {}, 'Sounds')),
          h('p', { class: 'muted small' }, 'Gentle, computer-made sounds that stand in for what you described — not recordings of the day itself. Your own recordings play on the last page.'),
          h('div', { class: 'sound-grid' }, soundRows),
          h('label', { class: 'inline-field' }, h('span', {}, 'Volume'), vol))),
      photosCard(m));
  }

  /* ================= backup ================= */

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  async function exportBackup() {
    const memories = await DB.getAll('memories');
    const audio = await DB.getAll('audio');
    const audioOut = [];
    for (const a of audio) {
      audioOut.push({ id: a.id, memoryId: a.memoryId, answerId: a.answerId, mime: a.mime || a.blob.type, duration: a.duration, createdAt: a.createdAt, data: await blobToDataURL(a.blob) });
    }
    const photos = await DB.getAll('photos');
    const photosOut = [];
    for (const p of photos) {
      photosOut.push({ id: p.id, memoryId: p.memoryId, mime: p.mime || p.blob.type, width: p.width, height: p.height, name: p.name, createdAt: p.createdAt, data: await blobToDataURL(p.blob) });
    }
    const payload = { app: 'Nostalgiq', format: 2, exportedAt: now(), memories, audio: audioOut, photos: photosOut };
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `nostalgiq-backup-${stamp}.json`);
    localStorage.setItem('nostalgiq:lastBackup', now());
    toast(`Backup downloaded: ${plural(memories.length, 'memory', 'memories')}, ${plural(audio.length, 'recording')}, ${plural(photos.length, 'photo')}`);
  }

  async function importBackup(file) {
    let data;
    try { data = JSON.parse(await file.text()); } catch { toast('That file isn’t a Nostalgiq backup (not valid JSON).', 'warn'); return; }
    if (!data || data.app !== 'Nostalgiq' || !Array.isArray(data.memories)) { toast('That file isn’t a Nostalgiq backup.', 'warn'); return; }
    const existing = new Set(state.memories.map((m) => m.id));
    const replacing = data.memories.filter((m) => existing.has(m.id)).length;
    const msg = `Restore ${plural(data.memories.length, 'memory', 'memories')}, ${plural((data.audio || []).length, 'recording')} and ${plural((data.photos || []).length, 'photo')} from ${data.exportedAt ? fmtDate(data.exportedAt) : 'this backup'}?`
      + (replacing ? `\n\n${replacing} of them already exist here and will be replaced with the backup copy.` : '')
      + '\n\nOther memories in this browser are kept.';
    if (!confirm(msg)) return;
    let audioCount = 0;
    for (const a of data.audio || []) {
      try {
        const blob = await (await fetch(a.data)).blob();
        await DB.put('audio', { id: a.id, memoryId: a.memoryId, answerId: a.answerId, blob, mime: a.mime, duration: a.duration, createdAt: a.createdAt });
        audioCount++;
      } catch (e) { console.warn('Skipped a recording', e); }
    }
    let photoCount = 0;
    for (const p of data.photos || []) {
      try {
        const blob = await (await fetch(p.data)).blob();
        await DB.put('photos', { id: p.id, memoryId: p.memoryId, blob, mime: p.mime, width: p.width, height: p.height, name: p.name, createdAt: p.createdAt });
        forgetPhotoURL(p.id);
        photoCount++;
      } catch (e) { console.warn('Skipped a photo', e); }
    }
    for (const m of data.memories) await DB.put('memories', upgrade(m));
    state.memories = (await DB.getAll('memories')).map(upgrade);
    toast(`Restored ${plural(data.memories.length, 'memory', 'memories')}, ${plural(audioCount, 'recording')} and ${plural(photoCount, 'photo')}`);
    render();
  }

  function viewBackup() {
    const usage = h('p', { class: 'muted small' }, 'Checking storage…');
    if (navigator.storage && navigator.storage.estimate) {
      navigator.storage.estimate().then((e) => {
        const mb = (n) => (n / 1048576).toFixed(n > 1048576 * 10 ? 0 : 1) + ' MB';
        usage.textContent = `Using about ${mb(e.usage || 0)} of this browser’s storage${e.quota ? ` (up to ${mb(e.quota)} available)` : ''}.`;
      });
    } else usage.textContent = '';
    const persist = h('p', { class: 'muted small' });
    if (navigator.storage && navigator.storage.persisted) {
      navigator.storage.persisted().then((p) => {
        persist.replaceChildren(p ? 'This browser has agreed to keep Nostalgiq’s data unless you clear it yourself.'
          : h('span', {}, 'The browser may clear stored data when space runs low. ',
            h('button', { type: 'button', class: 'link', onclick: async () => { const ok = await navigator.storage.persist(); toast(ok ? 'Storage marked as persistent' : 'The browser declined — keep regular backups', ok ? '' : 'warn'); render(); } }, 'Ask it to keep the data')));
      });
    }
    const last = localStorage.getItem('nostalgiq:lastBackup');
    const fileInput = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', id: 'restore-file', onchange: (e) => { const f = e.target.files[0]; if (f) importBackup(f); e.target.value = ''; } });
    const clips = state.memories.reduce((n, m) => n + m.answers.reduce((k, a) => k + a.audioIds.length, 0), 0);
    const pics = state.memories.reduce((n, m) => n + m.photos.length, 0);

    return h('section', { class: 'narrow' },
      h('h1', {}, 'Backup'),
      h('p', { class: 'lead' }, 'Everything in Nostalgiq lives in this browser on this device. A backup file keeps your words, recordings, photos, drafts and versions safe if the browser is cleared, and lets you move them to another device.'),
      h('article', { class: 'card' },
        h('h2', {}, 'Download a backup'),
        h('p', {}, `${plural(state.memories.length, 'memory', 'memories')} · ${plural(clips, 'recording')} · ${plural(pics, 'photo')}. Recordings and photos are included inside the file.`),
        h('p', { class: 'muted small' }, last ? `Last backup downloaded ${fmtDate(last)}.` : 'No backup downloaded from this browser yet.'),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn btn-primary', disabled: !state.memories.length, onclick: exportBackup }, 'Download backup (.json)')),
        h('p', { class: 'muted small' }, 'The file contains your private memories in plain text. Store it somewhere you trust.')),
      h('article', { class: 'card' },
        h('h2', {}, 'Restore from a backup'),
        h('p', {}, 'Adds the memories from a backup file. Memories with the same ID are replaced by the backup copy; everything else stays.'),
        fileInput,
        h('label', { class: 'btn', for: 'restore-file', tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } } }, 'Choose backup file…')),
      h('article', { class: 'card' },
        h('h2', {}, 'Storage'),
        usage, persist),
      h('article', { class: 'card about' },
        h('h2', {}, 'What Nostalgiq does — and doesn’t'),
        h('ul', {},
          h('li', {}, 'Helps you write, record and retell memories, and shows where every AI-proposed sentence came from.'),
          h('li', {}, 'Never sends anything to an AI or server by itself — you choose what to copy and where.'),
          h('li', {}, 'Doesn’t verify that a memory is historically accurate. It only checks that a sentence matches what you wrote.'),
          h('li', {}, 'Memory book sounds are computer-made stand-ins for what you described, not recordings of the real day.'),
          h('li', {}, 'Doesn’t measure whether revisiting a memory improves well-being.'))));
  }

  /* ================= boot ================= */

  async function boot() {
    try {
      state.memories = (await DB.getAll('memories')).map(upgrade);
    } catch (e) {
      $app.replaceChildren(h('div', { class: 'error-box' }, h('strong', {}, 'Nostalgiq couldn’t open its storage. '), e.message || String(e)));
      return;
    }
    window.addEventListener('hashchange', () => { ui.editDetails = false; ui.editingSentence = null; ui.aiError = ''; render(); });
    render();
  }

  boot();
})();
