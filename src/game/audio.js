/* 逆轨 COUNTERORBIT — 音频
 * 全部用 WebAudio 实时合成：没有任何音频文件。
 * sfx = 音效（一次性），music = 四个小节循环的生成式配乐，强度随游戏状态变化。 */
(function (CO) {
  'use strict';

  const A = { ctx: null, vol: { master: 0.8, music: 0.5, sfx: 0.8 }, intensity: 0, musicOn: false };
  let master = null, music = null, sfx = null, noiseBuf = null;
  let step = 0, nextT = 0, timer = null;

  const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

  A.init = function () {
    if (A.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    A.ctx = new AC();
    const comp = A.ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 18; comp.ratio.value = 5;
    comp.attack.value = 0.004; comp.release.value = 0.18;
    master = A.ctx.createGain(); music = A.ctx.createGain(); sfx = A.ctx.createGain();
    music.connect(master); sfx.connect(master); master.connect(comp); comp.connect(A.ctx.destination);
    noiseBuf = A.ctx.createBuffer(1, A.ctx.sampleRate, A.ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    applyVol();
  };

  function applyVol() {
    if (!A.ctx) return;
    const t = A.ctx.currentTime;
    master.gain.setTargetAtTime(A.vol.master, t, 0.02);
    music.gain.setTargetAtTime(A.vol.music * 0.55, t, 0.02);
    sfx.gain.setTargetAtTime(A.vol.sfx * 0.9, t, 0.02);
  }

  A.setVolume = function (key, v) { A.vol[key] = Math.max(0, Math.min(1, v)); applyVol(); };

  /* 浏览器要求用户手势后才能出声：第一次按键/点击时调用 */
  A.resume = function () {
    if (!A.ctx) A.init();
    if (!A.ctx) return;
    if (A.ctx.state === 'suspended') A.ctx.resume();
    A.startMusic();
  };

  function tone(o) {
    const c = A.ctx;
    const t0 = c.currentTime + (o.delay || 0);
    const osc = c.createOscillator(), g = c.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t0);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t0 + o.dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.vol || 0.15, t0 + (o.attack || 0.006));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    osc.connect(g); g.connect(o.bus || sfx);
    osc.start(t0); osc.stop(t0 + o.dur + 0.03);
  }

  function noise(o) {
    const c = A.ctx;
    const t0 = c.currentTime + (o.delay || 0);
    const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = noiseBuf;
    f.type = o.type || 'bandpass';
    f.Q.value = o.q || 0.9;
    f.frequency.setValueAtTime(o.f0, t0);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(Math.max(30, o.f1), t0 + o.dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.vol || 0.15, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    src.connect(f); f.connect(g); g.connect(o.bus || sfx);
    src.start(t0, Math.random() * 0.4); src.stop(t0 + o.dur + 0.03);
  }

  A.play = function (name, o) {
    if (!A.ctx || A.ctx.state !== 'running') return;
    o = o || {};
    switch (name) {
      case 'pickup': { // 音高随连击爬升（五声音阶），连续拾取越听越爽
        const n = Math.min(Math.max((o.combo || 1) - 1, 0), PENTA.length - 1);
        const f = 587.33 * Math.pow(2, PENTA[n] / 12);
        tone({ type: 'triangle', f0: f, dur: 0.13, vol: 0.16 });
        tone({ type: 'sine', f0: f * 2, dur: 0.1, vol: 0.07, delay: 0.03 });
        break;
      }
      case 'reverse':
        noise({ dur: 0.09, vol: 0.10, f0: 500, f1: 2600, q: 1.2 });
        tone({ type: 'sine', f0: 320, f1: 560, dur: 0.07, vol: 0.07 });
        break;
      case 'hopOut': tone({ type: 'triangle', f0: 440, f1: 700, dur: 0.09, vol: 0.11 }); break;
      case 'hopIn': tone({ type: 'triangle', f0: 700, f1: 440, dur: 0.09, vol: 0.11 }); break;
      case 'bump': tone({ type: 'square', f0: 130, dur: 0.06, vol: 0.05 }); break;
      case 'hit':
        noise({ dur: 0.35, vol: 0.34, f0: 900, f1: 120, type: 'lowpass' });
        tone({ type: 'sawtooth', f0: 190, f1: 48, dur: 0.38, vol: 0.2 });
        break;
      case 'graze': tone({ type: 'sine', f0: 1400, f1: 2000, dur: 0.06, vol: 0.07 }); break;
      case 'kill':
        noise({ dur: 0.18, vol: 0.18, f0: 3000, f1: 800, type: 'highpass' });
        tone({ type: 'square', f0: 220, f1: 70, dur: 0.16, vol: 0.09 });
        break;
      case 'shield':
        tone({ type: 'sine', f0: 660, f1: 1320, dur: 0.22, vol: 0.14 });
        tone({ type: 'triangle', f0: 990, dur: 0.18, vol: 0.07, delay: 0.06 });
        break;
      case 'odStart':
        [330, 440, 554, 660, 880].forEach(function (f, i) { tone({ type: 'sawtooth', f0: f, dur: 0.12, vol: 0.08, delay: i * 0.055 }); });
        noise({ dur: 0.5, vol: 0.12, f0: 400, f1: 5000, q: 0.8 });
        break;
      case 'odEnd': tone({ type: 'sine', f0: 660, f1: 220, dur: 0.4, vol: 0.1 }); break;
      case 'waveStart':
        tone({ type: 'triangle', f0: 392, dur: 0.14, vol: 0.12 });
        tone({ type: 'triangle', f0: 523.25, dur: 0.2, vol: 0.12, delay: 0.12 });
        break;
      case 'waveClear':
        [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) { tone({ type: 'triangle', f0: f, dur: 0.16, vol: 0.13, delay: i * 0.08 }); });
        break;
      case 'gameover':
        [392, 329.63, 261.63, 196].forEach(function (f, i) { tone({ type: 'sawtooth', f0: f, dur: 0.3, vol: 0.1, delay: i * 0.17 }); });
        break;
      case 'victory':
        [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.5].forEach(function (f, i) { tone({ type: 'triangle', f0: f, dur: 0.2, vol: 0.13, delay: i * 0.11 }); });
        break;
      case 'ach':
        [783.99, 1046.5, 1318.5].forEach(function (f, i) { tone({ type: 'sine', f0: f, dur: 0.18, vol: 0.1, delay: i * 0.09 }); });
        break;
      case 'ui': tone({ type: 'sine', f0: 880, dur: 0.05, vol: 0.08 }); break;
      case 'uiBack': tone({ type: 'sine', f0: 587, dur: 0.06, vol: 0.07 }); break;
      case 'uiStart':
        [392, 523.25, 783.99].forEach(function (f, i) { tone({ type: 'triangle', f0: f, dur: 0.12, vol: 0.11, delay: i * 0.06 }); });
        break;
      case 'comboBreak': tone({ type: 'square', f0: 300, f1: 150, dur: 0.16, vol: 0.045 }); break;
      case 'sectorWarn':
        tone({ type: 'square', f0: 740, dur: 0.05, vol: 0.035 });
        tone({ type: 'square', f0: 740, dur: 0.05, vol: 0.035, delay: 0.11 });
        break;
      case 'sectorFire': noise({ dur: 0.22, vol: 0.09, f0: 1800, f1: 400, q: 2 }); break;
      case 'debrisWarn': tone({ type: 'sine', f0: 220, f1: 110, dur: 0.5, vol: 0.07 }); break;
      case 'debrisFly': noise({ dur: 0.5, vol: 0.11, f0: 300, f1: 1200, q: 1 }); break;
      case 'thud': tone({ type: 'sine', f0: 110, f1: 45, dur: 0.25, vol: 0.18 }); break;
      default: break;
    }
  };

  /* ---------- 生成式配乐：Am – Am – F – G，96 BPM ---------- */
  const BPM = 96, STEP = 60 / BPM / 4;
  const BARS = [
    { root: 45, chord: [0, 3, 7] },
    { root: 45, chord: [0, 3, 7] },
    { root: 41, chord: [0, 4, 7] },
    { root: 43, chord: [0, 4, 7] },
  ];
  function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  function scheduleStep(i, t) {
    const bar = BARS[(i >> 4) % BARS.length], s = i % 16, I = A.intensity;
    const delay = Math.max(0, t - A.ctx.currentTime);
    if (s === 0) { // 铺底和弦
      for (let j = 0; j < bar.chord.length; j++) {
        tone({ type: 'sine', f0: mtof(bar.root + 12 + bar.chord[j]), dur: STEP * 16, vol: 0.035, attack: 0.6, delay, bus: music });
      }
    }
    if (s === 0 || s === 6 || s === 8 || s === 14) { // 贝斯
      tone({ type: 'triangle', f0: mtof(bar.root - 12 + (s === 14 ? 7 : 0)), dur: STEP * 2.5, vol: 0.09, delay, bus: music });
    }
    if (I >= 0.3 && s % 2 === 0) { // 琶音：过载时升八度
      const c = bar.chord[(s / 2) % 3];
      tone({ type: 'triangle', f0: mtof(bar.root + 24 + c + (I >= 0.8 ? 12 : 0)), dur: STEP * 1.6, vol: 0.04, delay, bus: music });
    }
    if (I >= 0.4) { // 鼓：只在局内出现
      if (s === 0 || s === 8) tone({ type: 'sine', f0: 130, f1: 42, dur: 0.16, vol: 0.16, delay, bus: music });
      if (s === 4 || s === 12) noise({ dur: 0.06, vol: 0.05, f0: 6000, type: 'highpass', delay, bus: music });
      if (I >= 0.8 && s % 2 === 1) noise({ dur: 0.03, vol: 0.025, f0: 8000, type: 'highpass', delay, bus: music });
    }
  }

  function tick() {
    if (!A.ctx || !A.musicOn || A.ctx.state !== 'running') return;
    if (nextT < A.ctx.currentTime) nextT = A.ctx.currentTime + 0.05;
    while (nextT < A.ctx.currentTime + 0.15) {
      scheduleStep(step, nextT);
      nextT += STEP;
      step = (step + 1) % 64;
    }
  }

  A.startMusic = function () {
    A.musicOn = true;
    if (!timer) timer = setInterval(tick, 40);
  };
  A.stopMusic = function () { A.musicOn = false; };
  A.setIntensity = function (x) { A.intensity = x; };

  CO.Audio = A;
})(globalThis.CO = globalThis.CO || {});
