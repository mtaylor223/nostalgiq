/* Nostalgiq — soundscape: gentle ambient sounds synthesized in the browser with the
 * Web Audio API (no audio files, no network). They stand in for sounds a person
 * described — birdsong, lapping water, a crackling fire — not recordings of the real day.
 */
(function (root) {
  'use strict';

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  // Relative loudness of each sound in the mix.
  const LEVEL = { birds: 0.55, water: 0.75, waves: 0.8, wind: 0.6, rain: 0.6, crickets: 0.32, fire: 0.75, city: 0.6, gathering: 0.5, music: 0.38 };

  function makeNoise(ctx, kind, seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'white') d[i] = w * 0.5;
      else if (kind === 'pink') {
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
      } else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    }
    // Cross-fade the ends so the loop has no click.
    const fade = Math.floor(ctx.sampleRate * 0.05);
    for (let i = 0; i < fade; i++) { const t = i / fade; d[len - fade + i] = d[len - fade + i] * (1 - t) + d[i] * t; }
    return buf;
  }

  class Soundscape {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.voices = new Map();
      this.volume = 0.6;
      this.playing = false;
      this.owner = null;
      this.duck = 1;
    }

    ensure() {
      if (this.ctx) return true;
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.ratio.value = 3;
      this.master.connect(comp).connect(this.ctx.destination);
      this.noise = { white: makeNoise(this.ctx, 'white', 5), pink: makeNoise(this.ctx, 'pink', 7), brown: makeNoise(this.ctx, 'brown', 9) };
      return true;
    }

    get supported() { return !!(root.AudioContext || root.webkitAudioContext); }

    async play(ids, volume, owner) {
      if (!this.ensure()) return false;
      if (volume != null) this.volume = volume;
      this.owner = owner || null;
      await this.ctx.resume();
      this.playing = true;
      this.set(ids);
      this.applyGain(1.2);
      return true;
    }

    applyGain(t) {
      if (!this.ctx) return;
      const g = this.master.gain;
      const now = this.ctx.currentTime;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(this.playing ? this.volume * this.duck : 0, now + (t || 0.3));
    }

    setVolume(v) { this.volume = v; this.applyGain(0.15); }
    setDuck(on) { this.duck = on ? 0.25 : 1; this.applyGain(0.6); }

    set(ids) {
      this.ids = ids.slice();
      if (!this.playing || !this.ctx) return;
      for (const [id, v] of this.voices) if (!ids.includes(id)) { v.stop(); this.voices.delete(id); }
      for (const id of ids) if (!this.voices.has(id) && VOICES[id]) this.voices.set(id, this.startVoice(id));
    }

    startVoice(id) {
      const ctx = this.ctx;
      const out = ctx.createGain();
      out.gain.setValueAtTime(0, ctx.currentTime);
      out.gain.linearRampToValueAtTime(LEVEL[id] || 0.5, ctx.currentTime + 1.5);
      out.connect(this.master);
      const sources = [];
      const timers = [];
      const api = {
        ctx, out, noise: this.noise,
        src(kind) {
          const s = ctx.createBufferSource();
          s.buffer = this.noise[kind]; s.loop = true;
          s.start(0, rand(0, s.buffer.duration));
          sources.push(s);
          return s;
        },
        osc(type, freq) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.start(); sources.push(o); return o; },
        gain(v) { const g = ctx.createGain(); g.gain.value = v; return g; },
        filter(type, freq, q) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q != null) f.Q.value = q; return f; },
        pan(v) { if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = v; return p; } return ctx.createGain(); },
        every(minS, maxS, fn) {
          let stopped = false;
          const tick = () => { if (stopped) return; try { fn(ctx.currentTime + 0.05); } catch (e) { /* keep going */ } timers.push(setTimeout(tick, rand(minS, maxS) * 1000)); };
          timers.push(setTimeout(tick, rand(0, maxS) * 300));
          return () => { stopped = true; };
        },
        once(t, node, dur) { node.start(t); node.stop(t + dur); },
      };
      const stoppers = [];
      api.every = ((orig) => function (a, b, fn) { const s = orig(a, b, fn); stoppers.push(s); return s; })(api.every);
      VOICES[id](api);
      return {
        stop: () => {
          stoppers.forEach((s) => s());
          timers.forEach(clearTimeout);
          const now = ctx.currentTime;
          out.gain.cancelScheduledValues(now);
          out.gain.setValueAtTime(out.gain.value, now);
          out.gain.linearRampToValueAtTime(0, now + 0.6);
          setTimeout(() => { sources.forEach((s) => { try { s.stop(); } catch (e) { /* already stopped */ } }); out.disconnect(); }, 800);
        },
      };
    }

    pause() {
      if (!this.ctx || !this.playing) return;
      this.playing = false;
      this.applyGain(0.5);
      const voices = [...this.voices.values()];
      this.voices.clear();
      setTimeout(() => { if (!this.playing) { voices.forEach((v) => v.stop()); this.ctx.suspend(); } else voices.forEach((v) => v.stop()); }, 550);
    }

    stop() { this.pause(); this.owner = null; }
  }

  /* ---------- the sounds ---------- */

  function chirp(a, t, f0, f1, dur, vol, dest, type) {
    const { ctx } = a;
    const o = ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.02, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t); o.stop(t + dur + 0.02);
  }

  function burst(a, t, dur, vol, filterType, freq, q, dest, kind) {
    const { ctx } = a;
    const s = ctx.createBufferSource();
    s.buffer = a.noise[kind || 'white'];
    const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; if (q) f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.004, dur / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, rand(0, 3)); s.stop(t + dur + 0.02);
  }

  function airy(a, dest, time, fb) {
    // A small echo so sounds feel like they're outdoors.
    const d = a.ctx.createDelay(1); d.delayTime.value = time;
    const g = a.gain(fb); const lp = a.filter('lowpass', 3500);
    dest.connect(d); d.connect(lp).connect(g).connect(d);
    g.connect(a.out);
  }

  const VOICES = {
    birds(a) {
      const bus = a.gain(1);
      const hp = a.filter('highpass', 1200);
      bus.connect(hp).connect(a.out);
      airy(a, hp, 0.16, 0.28);
      const singers = [
        { pan: -0.6, base: rand(2600, 3200), style: 'whistle' },
        { pan: 0.5, base: rand(3800, 4600), style: 'trill' },
        { pan: 0.05, base: rand(3000, 3600), style: 'warble' },
        { pan: -0.2, base: rand(2200, 2700), style: 'chip' },
      ];
      for (const b of singers) {
        const p = a.pan(b.pan); p.connect(bus);
        a.every(1.2, 5.5, (t) => {
          const f = b.base * rand(0.92, 1.08);
          if (b.style === 'whistle') {
            const n = 2 + Math.floor(rand(0, 3));
            for (let i = 0; i < n; i++) chirp(a, t + i * 0.24, f * (i % 2 ? 1.18 : 1), f * (i % 2 ? 1.0 : 1.3), 0.17, 0.22, p);
          } else if (b.style === 'trill') {
            const n = 8 + Math.floor(rand(0, 9));
            for (let i = 0; i < n; i++) chirp(a, t + i * 0.045, f * 1.1, f * 0.9, 0.035, 0.12, p);
          } else if (b.style === 'warble') {
            const n = 4 + Math.floor(rand(0, 4));
            let ff = f * 1.25;
            for (let i = 0; i < n; i++) { chirp(a, t + i * 0.11, ff, ff * rand(0.82, 1.1), 0.09, 0.16, p); ff *= rand(0.88, 0.97); }
          } else {
            const n = 1 + Math.floor(rand(0, 3));
            for (let i = 0; i < n; i++) chirp(a, t + i * 0.16, f * 0.8, f * 1.6, 0.05, 0.2, p);
          }
        });
      }
    },

    water(a) {
      const body = a.src('brown');
      const lp = a.filter('lowpass', 420, 0.7);
      const g = a.gain(0.25);
      body.connect(lp).connect(g).connect(a.out);
      a.every(1.4, 3.4, (t) => {
        g.gain.setTargetAtTime(rand(0.45, 0.8), t, 0.35);
        g.gain.setTargetAtTime(rand(0.12, 0.22), t + rand(0.6, 1.1), 0.5);
        lp.frequency.setTargetAtTime(rand(360, 700), t, 0.4);
      });
      const sparkle = a.src('pink');
      const hp = a.filter('bandpass', 2400, 0.8);
      const sg = a.gain(0.05);
      sparkle.connect(hp).connect(sg).connect(a.out);
      const p = a.pan(0); p.connect(a.out);
      a.every(0.4, 1.8, (t) => { p.pan.setValueAtTime(rand(-0.7, 0.7), t); chirp(a, t, rand(500, 800), rand(1100, 1700), 0.06, 0.05, p); });
    },

    waves(a) {
      for (let layer = 0; layer < 2; layer++) {
        const n = a.src('pink');
        const lp = a.filter('lowpass', 400, 0.5);
        const g = a.gain(0.05);
        const p = a.pan(layer ? 0.35 : -0.35);
        n.connect(lp).connect(g).connect(p).connect(a.out);
        a.every(6, 10, (t) => {
          const rise = rand(2, 3.2);
          g.gain.cancelScheduledValues(t);
          g.gain.setTargetAtTime(rand(0.6, 0.9), t, rise / 3);
          lp.frequency.setTargetAtTime(rand(1400, 2200), t, rise / 3);
          g.gain.setTargetAtTime(0.06, t + rise, 1.4);
          lp.frequency.setTargetAtTime(350, t + rise, 1.6);
        });
      }
    },

    wind(a) {
      const n = a.src('pink');
      const bp = a.filter('bandpass', 500, 1.2);
      const g = a.gain(0.25);
      n.connect(bp).connect(g).connect(a.out);
      a.every(1.5, 3.5, (t) => {
        bp.frequency.setTargetAtTime(rand(260, 950), t, 0.9);
        g.gain.setTargetAtTime(rand(0.15, 0.6), t, 1.1);
      });
    },

    rain(a) {
      const hiss = a.src('white');
      const hp = a.filter('highpass', 900); const lp = a.filter('lowpass', 7000);
      hiss.connect(hp).connect(lp).connect(a.gain(0.18)).connect(a.out);
      const rumble = a.src('brown');
      rumble.connect(a.filter('lowpass', 300)).connect(a.gain(0.25)).connect(a.out);
      const p = a.pan(0); p.connect(a.out);
      a.every(0.03, 0.12, (t) => { p.pan.setValueAtTime(rand(-0.8, 0.8), t); burst(a, t, rand(0.01, 0.03), rand(0.05, 0.18), 'bandpass', rand(1800, 5000), 2, p); });
    },

    crickets(a) {
      [{ pan: -0.5, f: 4500 }, { pan: 0.55, f: 4850 }].forEach((c) => {
        const o = a.osc('sine', c.f);
        const g = a.gain(0);
        o.connect(g).connect(a.pan(c.pan)).connect(a.out);
        a.every(0.55, 1.0, (t) => {
          const pulses = 3 + Math.floor(rand(0, 2));
          for (let i = 0; i < pulses; i++) {
            const s = t + i * 0.045;
            g.gain.setValueAtTime(0, s);
            g.gain.linearRampToValueAtTime(0.35, s + 0.008);
            g.gain.linearRampToValueAtTime(0, s + 0.03);
          }
        });
      });
    },

    fire(a) {
      const body = a.src('brown');
      const lp = a.filter('lowpass', 480);
      const g = a.gain(0.4);
      body.connect(lp).connect(g).connect(a.out);
      a.every(0.4, 1.2, (t) => g.gain.setTargetAtTime(rand(0.28, 0.55), t, 0.25));
      const p = a.pan(0); p.connect(a.out);
      a.every(0.05, 0.38, (t) => {
        p.pan.setValueAtTime(rand(-0.5, 0.5), t);
        burst(a, t, rand(0.004, 0.02), rand(0.15, 0.6), 'highpass', rand(1400, 3200), 0.7, p);
        if (Math.random() < 0.12) burst(a, t + 0.02, 0.05, 0.4, 'bandpass', rand(500, 900), 3, p);
      });
    },

    city(a) {
      const rumble = a.src('brown');
      rumble.connect(a.filter('lowpass', 260)).connect(a.gain(0.45)).connect(a.out);
      const hum = a.src('pink');
      hum.connect(a.filter('bandpass', 700, 0.6)).connect(a.gain(0.05)).connect(a.out);
      a.every(3, 8, (t) => {
        const car = a.ctx.createBufferSource();
        car.buffer = a.noise.pink;
        const bp = a.filter('bandpass', rand(450, 800), 1.4);
        const g = a.gain(0.0001);
        const p = a.pan(Math.random() < 0.5 ? -0.9 : 0.9);
        const dur = rand(2.5, 4);
        const dir = p.pan.value > 0 ? -1 : 1;
        p.pan.setValueAtTime(-dir * 0.9, t);
        p.pan.linearRampToValueAtTime(dir * 0.9, t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.5, t + dur / 2);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        bp.frequency.linearRampToValueAtTime(bp.frequency.value * 0.75, t + dur);
        car.connect(bp).connect(g).connect(p).connect(a.out);
        car.start(t, rand(0, 4)); car.stop(t + dur + 0.1);
      });
    },

    gathering(a) {
      // Many overlapping voices: noise shaped by moving vowel-like resonances, so no words are heard.
      const lp = a.filter('lowpass', 3200);
      lp.connect(a.out);
      for (let v = 0; v < 5; v++) {
        const n = a.src('pink');
        const p = a.pan(rand(-0.8, 0.8));
        const g = a.gain(0);
        const f1 = a.filter('bandpass', rand(400, 700), 5);
        const f2 = a.filter('bandpass', rand(1100, 1900), 7);
        n.connect(f1).connect(g); n.connect(f2).connect(g);
        g.connect(p).connect(lp);
        a.every(0.09, 0.22, (t) => {
          const talking = Math.random() < 0.7;
          g.gain.setTargetAtTime(talking ? rand(0.25, 0.6) : 0.02, t, 0.04);
          f1.frequency.setTargetAtTime(rand(350, 800), t, 0.05);
          f2.frequency.setTargetAtTime(rand(1000, 2200), t, 0.05);
        });
      }
      const clinkP = a.pan(0); clinkP.connect(a.out);
      a.every(4, 11, (t) => {
        clinkP.pan.setValueAtTime(rand(-0.6, 0.6), t);
        chirp(a, t, 2950, 2940, 0.7, 0.06, clinkP);
        chirp(a, t, 4430, 4420, 0.5, 0.035, clinkP);
      });
    },

    music(a) {
      // A soft, unhurried tune: I–V–vi–IV with a music-box arpeggio over a warm pad.
      const space = a.gain(1);
      const lp = a.filter('lowpass', 3000);
      space.connect(lp).connect(a.out);
      airy(a, lp, 0.32, 0.3);
      const N = (semi) => 261.63 * Math.pow(2, semi / 12);
      const chords = [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]];
      const beat = 0.42;
      let bar = 0;
      const note = (t, f, dur, vol, type) => {
        const o = a.ctx.createOscillator(); o.type = type; o.frequency.value = f;
        const g = a.ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(space); o.start(t); o.stop(t + dur + 0.05);
      };
      const playBar = (t) => {
        const ch = chords[bar % chords.length];
        ch.forEach((s) => note(t, N(s - 12), beat * 8, 0.05, 'triangle'));
        note(t, N(ch[0] - 24), beat * 8, 0.07, 'sine');
        const pattern = [0, 1, 2, 1, 2, 3, 2, 1];
        pattern.forEach((k, i) => {
          if (Math.random() < 0.12) return;
          const semi = k === 3 ? ch[0] + 12 : ch[k];
          note(t + i * beat, N(semi + 12), beat * 2.2, 0.09, 'sine');
        });
        if (bar % 2 === 1) note(t + beat * 6, N(pick([0, 2, 4, 7, 9]) + 24), beat * 2, 0.05, 'sine');
        bar++;
      };
      // Look-ahead scheduling keeps the tempo steady even when timers run late.
      let next = a.ctx.currentTime + 0.2;
      a.every(0.5, 0.5, () => {
        const now = a.ctx.currentTime;
        if (next < now) next = now + 0.1;
        while (next < now + 1.2) { playBar(next); next += beat * 8; }
      });
    },
  };

  root.NQSound = new Soundscape();
})(typeof window !== 'undefined' ? window : globalThis);
