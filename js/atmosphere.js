/* Nostalgiq — atmosphere: reads a memory's own words for scenery and sounds,
 * and draws an illustrated, gently animated backdrop for the memory book.
 * No network, no images: every scene is generated as SVG from the settings below.
 */
(function (root) {
  'use strict';

  /* ---------- vocabulary ---------- */

  const SETTINGS = [
    { id: 'lake', label: 'Lake', words: ['lake michigan', 'lake', 'lakes', 'lakeside', 'lakeshore', 'lakefront', 'pond', 'dock', 'pier', 'marina', 'canoe', 'rowboat'] },
    { id: 'beach', label: 'Beach & sea', words: ['beach', 'ocean', 'sea', 'seaside', 'shore', 'shoreline', 'surf', 'sand', 'sandy', 'coast', 'boardwalk', 'seashells'] },
    { id: 'forest', label: 'Forest', words: ['forest', 'woods', 'woodland', 'pine', 'pines', 'trail', 'camping', 'campsite', 'trees'] },
    { id: 'garden', label: 'Garden & park', words: ['garden', 'backyard', 'yard', 'lawn', 'flowers', 'porch', 'patio', 'orchard', 'park', 'picnic'] },
    { id: 'mountains', label: 'Mountains', words: ['mountain', 'mountains', 'hills', 'hike', 'hiking', 'valley', 'cabin', 'peak', 'peaks', 'canyon', 'alps'] },
    { id: 'city', label: 'City', words: ['city', 'downtown', 'street', 'streets', 'avenue', 'apartment', 'subway', 'traffic', 'skyline', 'cafe', 'café', 'restaurant', 'market'] },
    { id: 'country', label: 'Countryside', words: ['farm', 'field', 'fields', 'meadow', 'barn', 'countryside', 'village', 'ranch', 'tractor', 'cornfield', 'harvest'] },
    { id: 'indoors', label: 'Indoors', words: ['kitchen', 'living room', 'dining room', 'bedroom', 'house', 'church', 'hall', 'ballroom', 'classroom', 'inside', 'indoors', 'fireplace'] },
  ];

  const TIMES = [
    { id: 'morning', label: 'Morning', words: ['morning', 'sunrise', 'dawn', 'breakfast', 'early'] },
    { id: 'day', label: 'Daytime', words: ['afternoon', 'noon', 'sunny', 'sunshine', 'daytime', 'midday', 'lunch', 'sun'] },
    { id: 'sunset', label: 'Sunset', words: ['sunset', 'evening', 'dusk', 'golden hour', 'twilight', 'sundown', 'dinner'] },
    { id: 'night', label: 'Night', words: ['night', 'nighttime', 'midnight', 'stars', 'starry', 'moon', 'moonlight', 'fireworks', 'dark'] },
  ];

  const WEATHER = [
    { id: 'clear', label: 'Clear', words: ['clear', 'sunny', 'blue sky', 'cloudless'] },
    { id: 'rain', label: 'Rain', words: ['rain', 'rainy', 'raining', 'rained', 'storm', 'stormy', 'drizzle', 'thunder', 'umbrella', 'downpour'] },
    { id: 'snow', label: 'Snow', words: ['snow', 'snowy', 'snowing', 'snowed', 'snowflakes', 'blizzard', 'sled', 'sledding', 'snowman'] },
  ];

  const SOUNDS = [
    { id: 'birds', label: 'Birdsong', words: ['bird', 'birds', 'birdsong', 'chirp', 'chirping', 'chirped', 'robin', 'robins', 'sparrow', 'songbird', 'songbirds', 'gulls', 'seagulls', 'tweeting'] },
    { id: 'water', label: 'Lapping water', words: ['lake', 'river', 'stream', 'creek', 'pond', 'water', 'dock', 'canoe', 'brook'] },
    { id: 'waves', label: 'Ocean waves', words: ['ocean', 'sea', 'waves', 'surf', 'beach', 'seaside', 'tide'] },
    { id: 'wind', label: 'Wind', words: ['wind', 'windy', 'breeze', 'breezy', 'gust', 'gusts'] },
    { id: 'rain', label: 'Rain', words: ['rain', 'rainy', 'raining', 'rained', 'storm', 'drizzle', 'downpour', 'thunder'] },
    { id: 'crickets', label: 'Crickets', words: ['crickets', 'cricket', 'cicadas', 'cicada', 'frogs', 'summer night'] },
    { id: 'fire', label: 'Crackling fire', words: ['fire', 'fireplace', 'campfire', 'bonfire', 'crackling', 'hearth', 'firewood', 'marshmallows'] },
    { id: 'city', label: 'City street', words: ['traffic', 'city', 'street', 'cars', 'downtown', 'subway', 'busy street', 'honking'] },
    { id: 'gathering', label: 'Gathering & chatter', words: ['crowd', 'guests', 'party', 'laughter', 'laughing', 'laughed', 'chatter', 'chatting', 'celebration', 'celebrating', 'reception', 'wedding', 'cheering', 'cheered'] },
    { id: 'music', label: 'Soft music', words: ['music', 'song', 'songs', 'singing', 'sang', 'band', 'dj', 'dance', 'dancing', 'danced', 'piano', 'guitar', 'radio', 'playlist', 'pop'] },
  ];

  /* ---------- reading the memory's own words ---------- */

  function sourcesOf(memory) {
    const out = [];
    if (memory.title) out.push({ id: 'Title', text: memory.title });
    if (memory.place) out.push({ id: 'Where', text: memory.place });
    if (memory.when) out.push({ id: 'When', text: memory.when });
    (memory.answers || []).forEach((a) => { if (a.text) out.push({ id: a.id, text: a.text }); });
    (memory.photos || []).forEach((p) => { if (p.caption) out.push({ id: 'Photo caption', text: p.caption }); });
    return out;
  }

  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const reCache = new Map();
  function wordRe(w) {
    if (!reCache.has(w)) reCache.set(w, new RegExp('(^|[^\\p{L}\\p{N}])(' + esc(w).replace(/\s+/g, '\\s+') + ')(?=$|[^\\p{L}\\p{N}])', 'iu'));
    return reCache.get(w);
  }

  /** A few words either side of a match, kept inside the sentence it came from. */
  function snippetAround(text, start, end) {
    const before = text.slice(0, start);
    const sentStart = Math.max(before.lastIndexOf('.'), before.lastIndexOf('!'), before.lastIndexOf('?'), before.lastIndexOf('\n')) + 1;
    const rest = text.slice(end);
    const stop = rest.search(/[.!?\n]/);
    const sentEnd = stop < 0 ? text.length : end + stop;
    const left = text.slice(sentStart, start).split(/\s+/).filter(Boolean).slice(-3).join(' ');
    const right = text.slice(end, sentEnd).replace(/^\s+/, ' ');
    const rightWords = right.match(/^\S*(\s+\S+){0,3}/);
    const tail = (rightWords ? rightWords[0] : '').replace(/[,;:—–-]+$/, '');
    return ((left ? left + ' ' : '') + text.slice(start, end) + tail).trim();
  }

  /** All the evidence for one vocabulary entry: [{source, word, snippet}] — one per matched word. */
  function evidenceFor(entry, sources) {
    const found = [];
    for (const w of entry.words) {
      for (const s of sources) {
        const m = wordRe(w).exec(s.text);
        if (m) {
          const start = m.index + m[1].length;
          found.push({ source: s.id, word: m[2], snippet: snippetAround(s.text, start, start + m[2].length) });
          break;
        }
      }
    }
    return found;
  }

  function best(list, sources) {
    let top = null;
    for (const entry of list) {
      const ev = evidenceFor(entry, sources);
      if (ev.length && (!top || ev.length > top.evidence.length)) top = { id: entry.id, label: entry.label, evidence: ev };
    }
    return top;
  }

  /** Suggestions drawn only from what the person wrote. Each carries the words it came from. */
  function detect(memory) {
    const sources = sourcesOf(memory);
    const weather = best(WEATHER.filter((w) => w.id !== 'clear'), sources);
    return {
      setting: best(SETTINGS, sources),
      time: best(TIMES, sources),
      weather,
      sounds: SOUNDS.map((s) => ({ id: s.id, label: s.label, evidence: evidenceFor(s, sources) })).filter((s) => s.evidence.length),
    };
  }

  /* ---------- drawing ---------- */

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const r1 = (n) => Math.round(n * 10) / 10;

  /** A smooth ridge filled down to the bottom of the scene. */
  function ridge(baseY, amp, seed, fill, n, extra) {
    const R = rng(seed);
    n = n || 9;
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push([-80 + (1760 * i) / n, baseY - amp * (0.25 + 0.75 * R())]);
    let d = `M${pts[0][0]},${r1(pts[0][1])}`;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const mx = (x0 + x1) / 2;
      d += ` C${r1(mx)},${r1(y0)} ${r1(mx)},${r1(y1)} ${r1(x1)},${r1(y1)}`;
    }
    d += ' L1700,960 L-100,960 Z';
    return `<path d="${d}" fill="${fill}"${extra || ''}/>`;
  }

  function pines(baseY, count, hMin, hMax, fill, seed, x0, x1) {
    const R = rng(seed);
    x0 = x0 == null ? -40 : x0; x1 = x1 == null ? 1640 : x1;
    let s = '';
    for (let i = 0; i < count; i++) {
      const x = x0 + ((x1 - x0) * (i + R() * 0.8)) / count;
      const hgt = hMin + (hMax - hMin) * R();
      const w = hgt * 0.42;
      const y = baseY + R() * 14;
      s += `<path d="M${r1(x)},${r1(y - hgt)} L${r1(x + w * 0.5)},${r1(y - hgt * 0.55)} L${r1(x + w * 0.3)},${r1(y - hgt * 0.55)} L${r1(x + w * 0.7)},${r1(y - hgt * 0.15)} L${r1(x + w * 0.42)},${r1(y - hgt * 0.15)} L${r1(x + w * 0.5)},${r1(y + 4)} L${r1(x - w * 0.5)},${r1(y + 4)} L${r1(x - w * 0.42)},${r1(y - hgt * 0.15)} L${r1(x - w * 0.7)},${r1(y - hgt * 0.15)} L${r1(x - w * 0.3)},${r1(y - hgt * 0.55)} L${r1(x - w * 0.5)},${r1(y - hgt * 0.55)} Z" fill="${fill}"/>`;
    }
    return s;
  }

  function roundTrees(baseY, count, rMin, rMax, fill, seed, x0, x1, trunk) {
    const R = rng(seed);
    x0 = x0 == null ? -40 : x0; x1 = x1 == null ? 1640 : x1;
    let s = '';
    for (let i = 0; i < count; i++) {
      const x = x0 + ((x1 - x0) * (i + R() * 0.7)) / count;
      const r = rMin + (rMax - rMin) * R();
      const y = baseY - r * 0.9 + R() * 10;
      if (trunk) s += `<rect x="${r1(x - r * 0.09)}" y="${r1(y)}" width="${r1(r * 0.18)}" height="${r1(r * 1.1)}" fill="${trunk}"/>`;
      s += `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(r)}" fill="${fill}"/><circle cx="${r1(x - r * 0.55)}" cy="${r1(y + r * 0.25)}" r="${r1(r * 0.7)}" fill="${fill}"/><circle cx="${r1(x + r * 0.55)}" cy="${r1(y + r * 0.2)}" r="${r1(r * 0.72)}" fill="${fill}"/>`;
    }
    return s;
  }

  function cloud(cx, cy, s, fill, op) {
    return `<g opacity="${op}"><ellipse cx="${cx}" cy="${cy}" rx="${110 * s}" ry="${34 * s}" fill="${fill}"/><ellipse cx="${cx - 45 * s}" cy="${cy - 16 * s}" rx="${55 * s}" ry="${36 * s}" fill="${fill}"/><ellipse cx="${cx + 30 * s}" cy="${cy - 26 * s}" rx="${62 * s}" ry="${44 * s}" fill="${fill}"/></g>`;
  }

  const SKY = {
    morning: { stops: ['#8FC6EE', '#CFE5F2', '#FBDCC2'], sun: { x: 330, y: 470, r: 64, c: '#FFE0A8', glow: '#FFEBC9' }, cloud: '#FFFFFF', tint: ['#FFC890', 0.07] },
    day: { stops: ['#4E9FE6', '#8CC6F1', '#D3ECFB'], sun: { x: 1260, y: 150, r: 54, c: '#FFF6CF', glow: '#FFF9E3' }, cloud: '#FFFFFF', tint: null },
    sunset: { stops: ['#3A2C69', '#C8507A', '#FCA877'], sun: { x: 860, y: 500, r: 100, c: '#FFB577', glow: '#FFCF9B' }, cloud: '#F7B3B9', tint: ['#FF6E5A', 0.13] },
    night: { stops: ['#070F2A', '#15214A', '#2A3B70'], moon: { x: 1240, y: 160, r: 44, c: '#F5F1DE' }, cloud: '#5D6890', tint: ['#081233', 0.55] },
  };
  const WET = { day: ['#6C7C8E', '#93A2B2', '#B9C4CF'], morning: ['#7D8A99', '#A4AFBB', '#C9CDD2'], sunset: ['#4A3F5E', '#7D6574', '#A88B86'], night: ['#090E1E', '#151C33', '#222B45'] };
  const SNOWY = { day: ['#A9BDD3', '#C9D6E4', '#EEF2F7'], morning: ['#B5C3D6', '#D3DCE8', '#F4ECE6'], sunset: ['#5D4E75', '#A0809A', '#E2B9A8'], night: ['#0A1230', '#1B2850', '#33457A'] };

  /** Colours for land, shifted for snow. */
  function palette(snow) {
    return {
      farHill: snow ? '#B6C4D6' : '#86A9C9',
      hill: snow ? '#D9E3EE' : '#7FAE6E',
      hill2: snow ? '#E7EEF5' : '#94BE76',
      grass: snow ? '#F2F6FA' : '#6DAA58',
      grassDark: snow ? '#DCE5EF' : '#4F8A45',
      treeFar: '#5A8C78', tree: '#3E6F55', treeNear: '#2B5240',
      roundTree: snow ? '#7E9E8A' : '#4E8A4F',
      trunk: '#6B4A33',
      sand: snow ? '#EEF1F5' : '#EED7A6', sandDark: snow ? '#DEE5EE' : '#E0C38A',
      field1: snow ? '#EEF2F7' : '#B9D27A', field2: snow ? '#E3EAF2' : '#98C266', field3: snow ? '#F4F6FA' : '#D7C27D',
      rock: '#7D8CAA', rock2: '#5C6C8F', cap: '#F6F8FB',
    };
  }

  function waterBand(id, y0, y1, time, wet) {
    const top = { morning: '#A9D3EE', day: '#7EC0EA', sunset: '#E58A8E', night: '#1C2A56' }[time];
    const bot = { morning: '#4F8CBC', day: '#2F79B5', sunset: '#6B4B86', night: '#0B1433' }[time];
    let s = `<defs><linearGradient id="${id}-wt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${wet ? '#8D9AA8' : top}"/><stop offset="1" stop-color="${wet ? '#56657A' : bot}"/></linearGradient></defs>`;
    s += `<rect x="-100" y="${y0}" width="1800" height="${y1 - y0 + 200}" fill="url(#${id}-wt)"/>`;
    const R = rng(y0 * 7 + y1);
    s += '<g class="sc-shimmer">';
    for (let i = 0; i < 26; i++) {
      const y = y0 + 12 + (y1 - y0 - 20) * R();
      const x = -40 + 1680 * R();
      const w = 30 + 120 * R() * (0.4 + (y - y0) / (y1 - y0));
      s += `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="2.4" rx="1.2" fill="#FFFFFF" opacity="${r1(0.25 + 0.35 * R())}" style="animation-delay:-${r1(R() * 6)}s"/>`;
    }
    return s + '</g>';
  }

  function lake(id, P, time, wet) {
    let s = ridge(470, 70, 11, P.farHill, 7);
    s += roundTrees(548, 40, 14, 26, P.treeFar, 12);
    s += ridge(556, 14, 13, P.treeFar, 12);
    s += waterBand(id, 560, 900, time, wet);
    s += `<g><path d="M1080,700 l70,0 l-12,16 l-48,0 z" fill="#FFFFFF" opacity=".9"/><path d="M1112,698 l0,-70 l34,62 z" fill="#FFFFFF"/><path d="M1108,698 l0,-56 l-26,52 z" fill="#F3E2E7"/></g>`;
    s += ridge(820, 40, 14, P.grass, 6);
    s += `<g fill="${P.grassDark}">` + [60, 90, 130, 1420, 1460, 1500, 1540].map((x, i) => `<path d="M${x},830 q${(i % 2 ? 6 : -6)},-60 ${(i % 2 ? 14 : -10)},-${70 + (i * 7) % 30} q2,40 4,70 z"/>`).join('') + '</g>';
    s += `<rect x="180" y="770" width="260" height="14" rx="3" fill="#8C6747"/><rect x="200" y="784" width="10" height="60" fill="#6B4A33"/><rect x="410" y="784" width="10" height="60" fill="#6B4A33"/>`;
    return s;
  }

  function beach(id, P, time, wet) {
    let s = waterBand(id, 520, 760, time, wet);
    s += '<g class="sc-foam">' + [600, 650, 705].map((y, i) => `<path d="M-100,${y} q100,-14 200,0 t200,0 t200,0 t200,0 t200,0 t200,0 t200,0 t200,0 t200,0" fill="none" stroke="#FFFFFF" stroke-width="3" opacity=".55" style="animation-delay:-${i * 1.3}s"/>`).join('') + '</g>';
    s += ridge(760, 26, 21, P.sandDark, 6);
    s += ridge(790, 30, 22, P.sand, 6);
    s += `<g opacity=".7"><circle cx="1280" cy="850" r="7" fill="#F6E6D6"/><circle cx="1320" cy="866" r="5" fill="#E9CFC0"/><circle cx="380" cy="860" r="6" fill="#F3DDD2"/></g>`;
    return s;
  }

  function forest(id, P) {
    let s = ridge(500, 60, 31, P.farHill, 7);
    s += pines(560, 46, 70, 120, P.treeFar, 32);
    s += ridge(600, 20, 33, P.treeFar, 10);
    s += pines(690, 22, 150, 240, P.tree, 34);
    s += ridge(720, 26, 35, P.grassDark, 8);
    s += pines(900, 9, 330, 460, P.treeNear, 36);
    s += ridge(860, 30, 37, P.grass, 6);
    return s;
  }

  function garden(id, P) {
    let s = ridge(520, 50, 41, P.farHill, 7);
    s += roundTrees(600, 16, 34, 58, P.roundTree, 42, -40, 1640, P.trunk);
    s += ridge(640, 26, 43, P.hill2, 7);
    s += ridge(720, 18, 44, P.grass, 6);
    let fence = '';
    for (let x = -20; x < 1640; x += 38) fence += `<path d="M${x},770 l12,-14 l12,14 l0,60 l-24,0 z" fill="#FFFFFF" opacity=".95"/>`;
    s += `<rect x="-40" y="782" width="1700" height="8" fill="#FFFFFF" opacity=".95"/><rect x="-40" y="808" width="1700" height="8" fill="#FFFFFF" opacity=".95"/>` + fence;
    s += ridge(850, 14, 45, P.grassDark, 6);
    const R = rng(46);
    const cols = ['#E5285A', '#FF8FAB', '#FFD166', '#FFFFFF', '#C77DFF'];
    for (let i = 0; i < 60; i++) {
      const x = -20 + 1660 * R();
      const y = 858 + 40 * R();
      s += `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(5 + 5 * R())}" fill="${cols[i % cols.length]}"/>`;
    }
    return s;
  }

  function mountains(id, P) {
    const peak = (x, y, w, fill, cap) => `<path d="M${x - w},700 L${x},${y} L${x + w},700 Z" fill="${fill}"/>` +
      (cap ? `<path d="M${x},${y} L${x + w * 0.22},${y + (700 - y) * 0.22} L${x + w * 0.08},${y + (700 - y) * 0.18} L${x - w * 0.05},${y + (700 - y) * 0.25} L${x - w * 0.22},${y + (700 - y) * 0.22} Z" fill="${cap}"/>` : '');
    let s = peak(300, 260, 380, P.rock, P.cap) + peak(820, 200, 460, P.rock, P.cap) + peak(1350, 280, 400, P.rock, P.cap);
    s += peak(560, 360, 330, P.rock2, P.cap) + peak(1110, 340, 360, P.rock2, P.cap);
    s += ridge(690, 50, 51, P.hill, 8);
    s += pines(760, 30, 60, 110, P.tree, 52);
    s += ridge(810, 30, 53, P.grass, 6);
    return s;
  }

  function city(id, P, time) {
    const night = time === 'night' || time === 'sunset';
    const R = rng(61);
    let back = '', front = '', lit = '';
    for (let x = -40; x < 1640;) {
      const w = 70 + 90 * R(), hgt = 180 + 260 * R();
      back += `<rect x="${r1(x)}" y="${r1(720 - hgt)}" width="${r1(w)}" height="${r1(hgt + 200)}" fill="#8E98B8"/>`;
      x += w + 6;
    }
    for (let x = -60; x < 1660;) {
      const w = 110 + 120 * R(), hgt = 140 + 220 * R();
      const top = 790 - hgt;
      front += `<rect x="${r1(x)}" y="${r1(top)}" width="${r1(w)}" height="${r1(hgt + 200)}" fill="#5B6485"/>`;
      for (let wy = top + 22; wy < 760; wy += 34) {
        for (let wx = x + 14; wx < x + w - 22; wx += 28) {
          const on = night ? R() < 0.55 : R() < 0.9;
          if (!on) continue;
          const win = `<rect x="${r1(wx)}" y="${r1(wy)}" width="14" height="18" rx="2" fill="${night ? '#FFD98A' : '#CFE3F5'}" opacity="${night ? 0.9 : 0.45}"/>`;
          if (night) lit += win; else front += win;
        }
      }
      x += w + 10;
    }
    const street = `<rect x="-100" y="790" width="1800" height="200" fill="#4A4F60"/><g fill="#F3E9C9" opacity=".7">${Array.from({ length: 14 }, (_, i) => `<rect x="${i * 130 - 40}" y="852" width="64" height="6" rx="3"/>`).join('')}</g>` +
      roundTrees(790, 8, 26, 34, '#4E7A56', 62, 0, 1600, P.trunk);
    return { base: back + front + street, lit };
  }

  function country(id, P) {
    let s = ridge(540, 60, 71, P.farHill, 6);
    s += ridge(600, 60, 72, P.field1, 5);
    s += ridge(660, 50, 73, P.field3, 5);
    s += ridge(720, 40, 74, P.field2, 6);
    s += `<g transform="translate(1120,600)"><rect x="0" y="40" width="170" height="110" fill="#B23A48"/><path d="M-14,44 L85,-10 L184,44 Z" fill="#7E2633"/><rect x="62" y="84" width="46" height="66" fill="#F6E6D6"/><path d="M62,84 l46,66 M108,84 l-46,66" stroke="#B23A48" stroke-width="5"/></g>`;
    s += roundTrees(640, 3, 46, 60, P.roundTree, 75, 160, 700, P.trunk);
    s += ridge(800, 26, 76, P.grass, 6);
    let fence = '';
    for (let x = -20; x < 1640; x += 90) fence += `<rect x="${x}" y="790" width="10" height="70" fill="#8C6747"/>`;
    s += fence + `<rect x="-40" y="805" width="1700" height="7" fill="#8C6747"/><rect x="-40" y="830" width="1700" height="7" fill="#8C6747"/>`;
    return s;
  }

  function skyLayer(id, time, weather, birds) {
    const base = SKY[time];
    const stops = weather === 'rain' ? WET[time] : weather === 'snow' ? SNOWY[time] : base.stops;
    let s = `<defs><linearGradient id="${id}-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${stops[0]}"/><stop offset=".55" stop-color="${stops[1]}"/><stop offset="1" stop-color="${stops[2]}"/></linearGradient>` +
      `<radialGradient id="${id}-glow"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".9"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient></defs>`;
    s += `<rect x="-100" y="-100" width="1800" height="1100" fill="url(#${id}-sky)"/>`;
    if (base.sun && weather === 'clear') {
      s += `<defs><radialGradient id="${id}-sun"><stop offset="0" stop-color="${base.sun.glow}" stop-opacity=".9"/><stop offset=".35" stop-color="${base.sun.glow}" stop-opacity=".35"/><stop offset="1" stop-color="${base.sun.glow}" stop-opacity="0"/></radialGradient></defs>`;
      s += `<circle cx="${base.sun.x}" cy="${base.sun.y}" r="${base.sun.r * 4}" fill="url(#${id}-sun)"/>`;
      s += `<circle cx="${base.sun.x}" cy="${base.sun.y}" r="${base.sun.r}" fill="${base.sun.c}"/>`;
    }
    return s;
  }

  function nightLayer(id, time, weather) {
    if (time !== 'night') return '';
    let s = '';
    if (weather === 'clear') {
      const R = rng(91);
      s += '<g class="sc-stars">';
      for (let i = 0; i < 90; i++) s += `<circle cx="${r1(1700 * R() - 50)}" cy="${r1(420 * R())}" r="${r1(0.8 + 1.6 * R())}" fill="#FFFFFF" style="animation-delay:-${r1(4 * R())}s"/>`;
      s += '</g>';
      const m = SKY.night.moon;
      s += `<circle cx="${m.x}" cy="${m.y}" r="${m.r * 3}" fill="#F5F1DE" opacity=".12"/><circle cx="${m.x}" cy="${m.y}" r="${m.r}" fill="${m.c}"/><circle cx="${m.x - 12}" cy="${m.y - 8}" r="8" fill="#E4DEC4"/><circle cx="${m.x + 14}" cy="${m.y + 12}" r="5" fill="#E4DEC4"/>`;
    }
    return s;
  }

  function cloudLayer(time, weather) {
    const c = weather === 'rain' ? (time === 'night' ? '#2B334A' : '#8892A0') : weather === 'snow' ? '#EEF2F7' : SKY[time].cloud;
    const op = weather === 'clear' ? (time === 'night' ? 0.35 : 0.85) : 0.95;
    const n = weather === 'clear' ? 4 : 7;
    const R = rng(81);
    let s = '';
    for (let i = 0; i < n; i++) {
      const dur = 140 + 120 * R();
      s += `<g class="sc-drift" style="animation-duration:${r1(dur)}s;animation-delay:-${r1(dur * (i / n + 0.1 * R()))}s">${cloud(0, r1(70 + 230 * R()), r1(0.7 + 0.8 * R()), c, op)}</g>`;
    }
    return s;
  }

  function birdsLayer(time) {
    if (time === 'night') return '';
    const col = time === 'sunset' ? '#3A2440' : '#2E3A4A';
    let s = '';
    const R = rng(101);
    for (let i = 0; i < 5; i++) {
      const dur = 30 + 26 * R();
      const y = 120 + 220 * R();
      const sc = 0.7 + 0.7 * R();
      s += `<g class="sc-fly" style="animation-duration:${r1(dur)}s;animation-delay:-${r1(dur * R())}s"><g transform="translate(0,${r1(y)}) scale(${r1(sc)})"><path class="sc-flap" style="animation-delay:-${r1(R())}s" d="M-18,0 q9,-11 18,0 q9,-11 18,0" fill="none" stroke="${col}" stroke-width="3.2" stroke-linecap="round"/></g></g>`;
    }
    return s;
  }

  function weatherLayer(id, weather) {
    if (weather === 'rain') {
      return `<defs><pattern id="${id}-rain" width="90" height="120" patternUnits="userSpaceOnUse"><path d="M10,0 l-6,26 M50,40 l-6,26 M80,80 l-6,26 M30,70 l-6,26 M65,10 l-6,26" stroke="#DCE6F2" stroke-width="2" stroke-linecap="round" opacity=".55"/></pattern></defs>` +
        `<rect class="sc-rain" x="-100" y="-240" width="1800" height="1260" fill="url(#${id}-rain)"/>`;
    }
    if (weather === 'snow') {
      return `<defs><pattern id="${id}-snow" width="160" height="200" patternUnits="userSpaceOnUse"><g fill="#FFFFFF" opacity=".9"><circle cx="20" cy="30" r="3.4"/><circle cx="90" cy="70" r="2.6"/><circle cx="140" cy="20" r="2.2"/><circle cx="60" cy="140" r="3"/><circle cx="120" cy="170" r="2.4"/><circle cx="35" cy="100" r="1.8"/></g></pattern></defs>` +
        `<rect class="sc-snow" x="-100" y="-300" width="1800" height="1300" fill="url(#${id}-snow)"/>`;
    }
    return '';
  }

  function indoors(id, time, weather) {
    // A warm room with a window onto the chosen time of day.
    const sky = skyLayer(id + 'w', time, weather, false) + nightLayer(id + 'w', time, weather) + (weather === 'clear' ? '' : weatherLayer(id + 'w', weather));
    const lampOn = time === 'night' || time === 'sunset' || weather !== 'clear';
    return `<defs><clipPath id="${id}-win"><rect x="230" y="150" width="440" height="420" rx="6"/></clipPath>` +
      `<radialGradient id="${id}-lamp" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#FFE3A8" stop-opacity="${lampOn ? 0.85 : 0.35}"/><stop offset="1" stop-color="#FFE3A8" stop-opacity="0"/></radialGradient></defs>` +
      `<rect x="-100" y="-100" width="1800" height="1100" fill="${lampOn ? '#EBCFBE' : '#F6E5D8'}"/>` +
      `<rect x="-100" y="0" width="1800" height="60" fill="${lampOn ? '#E2C2AF' : '#F0D9C9'}"/>` +
      `<g clip-path="url(#${id}-win)"><g transform="translate(230,150) scale(.275,.47)">${sky}${time === 'night' ? '' : ridge(700, 120, 5, '#86A9C9', 6) + ridge(800, 80, 6, '#7FAE6E', 6)}</g></g>` +
      `<rect x="222" y="142" width="456" height="436" rx="8" fill="none" stroke="#FFFFFF" stroke-width="16"/><rect x="444" y="150" width="12" height="420" fill="#FFFFFF"/><rect x="230" y="354" width="440" height="12" fill="#FFFFFF"/>` +
      `<path d="M190,130 q70,180 20,470 l-40,0 q20,-260 -10,-470 z" fill="#E5285A" opacity=".75"/><path d="M710,130 q-70,180 -20,470 l40,0 q-20,-260 10,-470 z" fill="#E5285A" opacity=".75"/>` +
      `<rect x="930" y="210" width="240" height="180" rx="4" fill="#FFFFFF"/><rect x="946" y="226" width="208" height="148" fill="#FFC9D6"/><path d="M946,374 l70,-70 l50,50 l40,-30 l48,50 z" fill="#E5285A" opacity=".55"/><circle cx="1110" cy="260" r="16" fill="#FFF5F7"/>` +
      `<circle cx="1390" cy="430" r="260" fill="url(#${id}-lamp)"/><rect x="1380" y="440" width="20" height="300" fill="#8C6747"/><path d="M1320,440 l140,0 l-30,-110 l-80,0 z" fill="#FFF1D6"/>` +
      `<rect x="-100" y="720" width="1800" height="300" fill="#B98A64"/><g stroke="#A47753" stroke-width="3">${Array.from({ length: 14 }, (_, i) => `<path d="M${i * 130 - 60},720 l0,200"/>`).join('')}</g>` +
      `<ellipse cx="800" cy="840" rx="520" ry="70" fill="#FFC9D6"/><ellipse cx="800" cy="840" rx="440" ry="52" fill="none" stroke="#E5285A" stroke-width="5" opacity=".6"/>` +
      `<g transform="translate(160,600)"><rect x="0" y="80" width="90" height="70" rx="10" fill="#E5285A"/><circle cx="20" cy="60" r="34" fill="#4E8A4F"/><circle cx="62" cy="40" r="40" fill="#5D9A57"/><circle cx="48" cy="78" r="30" fill="#4E8A4F"/></g>`;
  }

  /**
   * Returns an SVG string for a scene. opts: {setting, time, weather, birds, id}.
   * All text in it is generated here — never user content.
   */
  function sceneSVG(opts) {
    const setting = SETTINGS.some((s) => s.id === opts.setting) ? opts.setting : 'garden';
    const time = SKY[opts.time] ? opts.time : 'day';
    const weather = ['clear', 'rain', 'snow'].includes(opts.weather) ? opts.weather : 'clear';
    const id = String(opts.id || 'sc').replace(/[^a-z0-9_-]/gi, '');
    let body;
    if (setting === 'indoors') {
      body = indoors(id, time, weather);
    } else {
      const P = palette(weather === 'snow');
      const wet = weather === 'rain';
      let land, lit = '';
      if (setting === 'lake') land = lake(id, P, time, wet);
      else if (setting === 'beach') land = beach(id, P, time, wet);
      else if (setting === 'forest') land = forest(id, P);
      else if (setting === 'mountains') land = mountains(id, P);
      else if (setting === 'city') { const c = city(id, P, time); land = c.base; lit = c.lit; }
      else if (setting === 'country') land = country(id, P);
      else land = garden(id, P);
      const tint = SKY[time].tint;
      body = skyLayer(id, time, weather) + cloudLayer(time, weather) + (opts.birds && weather !== 'rain' ? birdsLayer(time) : '') + land +
        (tint ? `<rect x="-100" y="-100" width="1800" height="1100" fill="${tint[0]}" opacity="${tint[1]}"/>` : '') +
        (wet ? '<rect x="-100" y="-100" width="1800" height="1100" fill="#4F5B6B" opacity=".16"/>' : '') +
        nightLayer(id, time, weather) + lit + weatherLayer(id, weather);
    }
    return `<svg class="scene-svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">${body}</svg>`;
  }

  root.NQAtmos = { SETTINGS, TIMES, WEATHER, SOUNDS, detect, sceneSVG };
})(typeof window !== 'undefined' ? window : globalThis);
