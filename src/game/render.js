/* 逆轨 COUNTERORBIT — Canvas 渲染层
 * 只读模拟层状态 + 消费事件做「果汁」（粒子、飘字、震屏、闪光）。
 * 所有图形都是程序化绘制，没有任何外部图片资源。
 * 章节主题（THEMES）决定背景与星球外观；关卡名、星级等文字由外层通过 R.label / R.tier 传入。 */
(function (CO) {
  'use strict';

  const CFG = CO.CFG;
  const TAU = Math.PI * 2;
  const U = CO.util;
  const FONT = '"Bahnschrift","Segoe UI Variable Text","Segoe UI","Microsoft YaHei UI","PingFang SC","Noto Sans CJK SC",sans-serif';

  const COL = {
    paper: '#ece7dc', dim: 'rgba(236,231,220,0.62)', faint: 'rgba(236,231,220,0.36)',
    amber: '#f0b45a', od: '#fff3d6',
    shard: '#7fd8d2', shield: '#9be3a8',
    mine: '#e86a55', drift: '#b08cff',
    warn: '#f2c46a', hot: '#ff5d73', debris: '#f08a4b', beam: '#ff8fa6',
  };

  /* 四个主题：近地轨道 / 碎石带 / 脉冲星域 / 无尽深渊 */
  const THEMES = {
    orbit: {
      bg: ['#18244e', '#0c1330', '#05070f'], neb: ['120,90,255', '60,180,255'], stars: ['#cfe1ff', '#ffffff', '#ffd9a0'],
      planet: ['#7f9cf2', '#3a4fa3', '#161d44'], ring: '150,185,255', kind: 'rock',
    },
    belt: {
      bg: ['#2b1e1a', '#17100f', '#090707'], neb: ['255,150,80', '170,90,60'], stars: ['#ffe6cf', '#ffffff', '#ffb98a'],
      planet: ['#c59a70', '#77503a', '#2a1b14'], ring: '255,200,160', kind: 'crater',
    },
    pulsar: {
      bg: ['#1c1544', '#0f0b28', '#06050f'], neb: ['150,110,255', '60,220,220'], stars: ['#e4dcff', '#ffffff', '#a8f0ff'],
      planet: ['#ffffff', '#a996ff', '#2c2466'], ring: '185,170,255', kind: 'pulsar',
    },
    void: {
      bg: ['#1e1017', '#100a0e', '#070506'], neb: ['230,70,90', '120,40,80'], stars: ['#ffd9de', '#ffffff', '#ff9aa8'],
      planet: ['#f07a66', '#7a2a2a', '#1e0c0e'], ring: '255,160,150', kind: 'pulsar',
    },
  };

  function fmt(n) { return Math.round(n).toLocaleString('en-US'); }

  CO.createRenderer = function (canvas) {
    const ctx = canvas.getContext('2d');
    const R = { shake: true, flash: true, hud: true, best: 0, offsetX: 0, theme: 'orbit', label: '', tier: 2, hint: '' };

    let k = 1;
    const parts = [], floats = [], trail = [];
    let shakeMag = 0, flashA = 0, flashCol = '255,70,90';
    let banner = null, hintA = 0;
    const bgs = {};
    const twinkles = [];
    {
      const r = U.mulberry32(77);
      for (let i = 0; i < 28; i++) twinkles.push({ x: r() * CFG.W, y: r() * CFG.H, s: 0.8 + r() * 1.3, p: r() * TAU, sp: 0.6 + r() * 1.8 });
    }

    function theme() { return THEMES[R.theme] || THEMES.orbit; }

    /* ---------- 背景（按主题离屏预渲染一次，之后直接贴图） ---------- */
    function background() {
      const th = theme();
      if (bgs[R.theme]) return bgs[R.theme];
      const sc = 2;
      const c = document.createElement('canvas');
      c.width = CFG.W * sc; c.height = CFG.H * sc;
      const g = c.getContext('2d');
      g.scale(sc, sc);
      const grad = g.createRadialGradient(CFG.CX, CFG.CY, 40, CFG.CX, CFG.CY, 820);
      grad.addColorStop(0, th.bg[0]); grad.addColorStop(0.45, th.bg[1]); grad.addColorStop(1, th.bg[2]);
      g.fillStyle = grad; g.fillRect(0, 0, CFG.W, CFG.H);
      const rnd = U.mulberry32(20251223);
      for (let i = 0; i < 5; i++) {
        const x = rnd() * CFG.W, y = rnd() * CFG.H, r = 180 + rnd() * 220;
        const n = g.createRadialGradient(x, y, 0, x, y, r);
        const hue = th.neb[i % 2];
        n.addColorStop(0, 'rgba(' + hue + ',0.10)'); n.addColorStop(1, 'rgba(' + hue + ',0)');
        g.fillStyle = n; g.fillRect(0, 0, CFG.W, CFG.H);
      }
      for (let i = 0; i < 260; i++) {
        const x = rnd() * CFG.W, y = rnd() * CFG.H;
        const r = rnd() < 0.9 ? 0.6 + rnd() * 0.7 : 1.4 + rnd() * 0.9;
        g.globalAlpha = 0.25 + rnd() * 0.6;
        g.fillStyle = th.stars[Math.floor(rnd() * 3)];
        g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
      }
      g.globalAlpha = 1;
      bgs[R.theme] = c;
      return c;
    }

    /* ---------- 基础工具 ---------- */
    R.resize = function () {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const s = Math.min(window.innerWidth / CFG.W, window.innerHeight / CFG.H);
      const w = Math.max(320, Math.floor(CFG.W * s)), h = Math.max(180, Math.floor(CFG.H * s));
      canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      k = canvas.width / CFG.W;
    };

    R.reset = function () {
      parts.length = 0; floats.length = 0; trail.length = 0;
      shakeMag = 0; flashA = 0; banner = null; hintA = 0;
    };

    R.setBanner = function (title, sub, color) {
      banner = { title, sub: sub || '', color: color || COL.paper, t: 0, dur: 2.4 };
    };

    function text(str, x, y, size, weight, color, align, ls) {
      ctx.font = weight + ' ' + size + 'px ' + FONT;
      ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.textBaseline = 'alphabetic';
      ctx.letterSpacing = (ls || 0) + 'px';
      ctx.fillText(str, x, y);
      ctx.letterSpacing = '0px';
    }

    function bar(x, y, w, h, frac, color) {
      ctx.fillStyle = 'rgba(236,231,220,0.12)';
      ctx.fillRect(x, y, w, h);
      if (frac > 0.001) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, w * Math.min(1, frac), h);
      }
    }

    function diamond(x, y, r, filled, color) {
      ctx.save();
      ctx.translate(x, y); ctx.rotate(Math.PI / 4);
      if (filled) { ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 8; ctx.fillRect(-r, -r, r * 2, r * 2); }
      else { ctx.strokeStyle = 'rgba(236,231,220,0.34)'; ctx.lineWidth = 1.5; ctx.strokeRect(-r, -r, r * 2, r * 2); }
      ctx.restore();
    }

    function burst(x, y, n, color, speed, life, size) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU, v = speed * (0.35 + Math.random() * 0.75);
        const l = life * (0.6 + Math.random() * 0.5);
        parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: l, max: l, color, size: size * (0.6 + Math.random() * 0.7) });
      }
    }

    function float(x, y, str, color, size) {
      floats.push({ x, y, str, color, size, life: 0.9, max: 0.9 });
    }

    function hazardPos(h) {
      if (h.type === 'debris') return U.posOf(h.r, h.angle);
      if (h.type === 'beam') return U.posOf((CFG.RINGS[h.span[0]] + CFG.RINGS[h.span[1]]) / 2, h.angle);
      return U.posOf(CFG.RINGS[h.ring], h.angle);
    }

    /* ---------- 事件 → 视觉反馈 ---------- */
    R.onEvent = function (e, S) {
      const P = S ? S.player : null;
      switch (e.type) {
        case 'pickup':
          burst(e.x, e.y, e.kind === 'shield' ? 14 : 9, e.kind === 'shield' ? COL.shield : COL.shard, 170, 0.45, 3);
          break;
        case 'score':
          if (e.pts > 0) float(e.x, e.y - 14, '+' + e.pts, e.tag === 'graze' ? COL.warn : (e.tag === 'kill' ? '#ffc2b8' : COL.shard), e.tag === 'graze' ? 13 : 16);
          break;
        case 'graze':
          burst(e.x, e.y, 6, COL.warn, 120, 0.3, 2);
          break;
        case 'hit':
          burst(e.x, e.y, 26, COL.mine, 300, 0.7, 4);
          burst(e.x, e.y, 10, '#ffffff', 180, 0.4, 3);
          shakeMag = 14; flashA = 0.3; flashCol = '232,90,70';
          if (e.lostCombo >= 5) float(e.x, e.y - 30, '连击中断', COL.hot, 15);
          break;
        case 'kill':
          burst(e.x, e.y, 18, e.hazard.type === 'drift' ? COL.drift : (e.hazard.type === 'debris' ? COL.debris : COL.mine), 260, 0.55, 3.5);
          shakeMag = Math.max(shakeMag, 5);
          break;
        case 'shieldUp':
          burst(e.x, e.y, 14, COL.shield, 150, 0.6, 3);
          float(e.x, e.y - 22, '护盾 +1', COL.shield, 15);
          break;
        case 'odStart':
          if (P) burst(P.x, P.y, 30, COL.od, 320, 0.7, 3.5);
          flashA = 0.24; flashCol = '255,225,150'; shakeMag = Math.max(shakeMag, 6);
          break;
        case 'hop':
          if (P) burst(P.x, P.y, 5, COL.amber, 90, 0.25, 2);
          break;
        case 'hazardClear': {
          const p = hazardPos(e.hazard);
          if (e.hazard.type !== 'beam') {
            burst(p.x, p.y, 8, e.hazard.type === 'drift' ? COL.drift : (e.hazard.type === 'debris' ? COL.debris : COL.mine), 120, 0.4, 2.5);
          }
          break;
        }
        case 'shardClear':
          if (e.expired) burst(e.shard.x, e.shard.y, 5, 'rgba(127,216,210,0.6)', 60, 0.3, 2);
          break;
        case 'debrisImpact':
          burst(e.x, e.y, 12, COL.debris, 160, 0.5, 3);
          shakeMag = Math.max(shakeMag, 4);
          break;
        case 'waveClear':
          for (let i = 0; i < 40; i++) {
            const a = Math.random() * TAU, rr = CFG.RINGS[Math.floor(Math.random() * 3)];
            const p = U.posOf(rr, a);
            burst(p.x, p.y, 1, COL.amber, 140, 0.7, 3);
          }
          break;
        case 'gameover':
          if (P) { burst(P.x, P.y, 50, COL.mine, 380, 1.0, 4.5); burst(P.x, P.y, 20, '#ffffff', 240, 0.7, 3); }
          shakeMag = 20; flashA = 0.36; flashCol = '232,90,70';
          break;
        default: break;
      }
    };

    /* ---------- 各图层 ---------- */

    function drawRings(S) {
      const th = theme();
      for (let i = 0; i < CFG.RINGS.length; i++) {
        const on = S && S.player.ring === i && S.player.hopT >= 1;
        ctx.lineWidth = on ? 2 : 1.2;
        ctx.strokeStyle = 'rgba(' + th.ring + ',' + (on ? 0.55 : 0.2) + ')';
        ctx.beginPath(); ctx.arc(CFG.CX, CFG.CY, CFG.RINGS[i], 0, TAU); ctx.stroke();
      }
    }

    function drawPlanet(S, t) {
      const th = theme();
      const CX = CFG.CX, CY = CFG.CY, R0 = CFG.PLANET_R;
      if (th.kind === 'pulsar') { // 脉冲星：先画光晕，再画星体
        const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
        const halo = ctx.createRadialGradient(CX, CY, R0 * 0.6, CX, CY, R0 + 34 + pulse * 10);
        halo.addColorStop(0, 'rgba(' + th.ring + ',0.34)'); halo.addColorStop(1, 'rgba(' + th.ring + ',0)');
        ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(CX, CY, R0 + 44 + pulse * 10, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(' + th.ring + ',0.5)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
        for (let i = 0; i < 2; i++) { // 两道对向的短喷流
          const a = t * 1.4 + i * Math.PI;
          ctx.beginPath(); ctx.moveTo(CX + Math.cos(a) * (R0 - 4), CY + Math.sin(a) * (R0 - 4));
          ctx.lineTo(CX + Math.cos(a) * (R0 + 22), CY + Math.sin(a) * (R0 + 22)); ctx.stroke();
        }
        ctx.lineCap = 'butt';
      }

      const g = ctx.createRadialGradient(CX - 18, CY - 22, 6, CX, CY, R0);
      g.addColorStop(0, th.planet[0]); g.addColorStop(0.55, th.planet[1]); g.addColorStop(1, th.planet[2]);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(CX, CY, R0, 0, TAU); ctx.fill();

      ctx.save();
      ctx.beginPath(); ctx.arc(CX, CY, R0, 0, TAU); ctx.clip();
      if (th.kind === 'crater') { // 碎石带：环形山
        ctx.fillStyle = 'rgba(20,12,8,0.28)';
        const cr = [[-22, -14, 13], [14, -26, 8], [24, 10, 15], [-10, 24, 10], [-34, 12, 6], [4, -2, 7]];
        for (let i = 0; i < cr.length; i++) {
          ctx.beginPath(); ctx.arc(CX + cr[i][0], CY + cr[i][1], cr[i][2], 0, TAU); ctx.fill();
          ctx.strokeStyle = 'rgba(255,230,200,0.16)'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(CX + cr[i][0], CY + cr[i][1], cr[i][2], -2.4, -0.6); ctx.stroke();
        }
      } else if (th.kind === 'rock') { // 近地轨道：纬线
        ctx.strokeStyle = 'rgba(210,225,255,0.20)'; ctx.lineWidth = 3;
        for (let i = 0; i < 4; i++) {
          const y = CY - R0 + (i + 0.5) * (R0 * 2 / 4);
          const w = Math.sqrt(Math.max(0, R0 * R0 - (y - CY) * (y - CY)));
          ctx.beginPath(); ctx.ellipse(CX, y, w, 6, 0, 0, TAU); ctx.stroke();
        }
      }
      ctx.restore();

      ctx.strokeStyle = 'rgba(' + th.ring + ',0.40)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(CX, CY, R0 + 1, 0, TAU); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.20)';
      ctx.beginPath(); ctx.arc(CX, CY, R0 - 6, t * 0.5, t * 0.5 + 1.1); ctx.stroke();

      if (!S) return;
      const od = S.od > 0, full = S.gauge >= 1;
      const pulse = 0.5 + 0.5 * Math.sin(t * 6);
      const gr = 10 + 16 * S.gauge;
      const cg = ctx.createRadialGradient(CX, CY, 0, CX, CY, gr + 8);
      cg.addColorStop(0, od ? 'rgba(255,243,214,0.95)' : 'rgba(240,180,90,' + (0.3 + 0.55 * S.gauge) + ')');
      cg.addColorStop(1, 'rgba(240,180,90,0)');
      ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(CX, CY, gr + 8, 0, TAU); ctx.fill();
      if (full && !od) {
        ctx.strokeStyle = 'rgba(240,180,90,' + (0.3 + 0.5 * pulse) + ')'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(CX, CY, R0 + 9 + pulse * 4, 0, TAU); ctx.stroke();
      }
      if (od) {
        for (let i = 0; i < 2; i++) {
          const ph = ((t * 0.9 + i * 0.5) % 1);
          ctx.strokeStyle = 'rgba(255,230,160,' + (0.35 * (1 - ph)) + ')'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(CX, CY, R0 + ph * 250, 0, TAU); ctx.stroke();
        }
      }
    }

    function drawSectors(S, t) {
      for (let i = 0; i < S.hazards.length; i++) {
        const h = S.hazards[i];
        if (h.type !== 'sector') continue;
        const r = CFG.RINGS[h.ring];
        const a0 = h.angle - h.half, a1 = h.angle + h.half;
        const arm = h.arm > 0 ? 1 - h.arm / CFG.ARM_TIME : 1;
        ctx.save();
        ctx.globalAlpha = 0.3 + 0.7 * arm;
        ctx.lineCap = 'round';
        if (h.state === 'idle') {
          ctx.strokeStyle = 'rgba(242,196,106,0.18)'; ctx.lineWidth = 4;
          ctx.setLineDash([6, 10]);
          ctx.beginPath(); ctx.arc(CFG.CX, CFG.CY, r, a0, a1); ctx.stroke();
        } else if (h.state === 'warn') {
          const p = 0.5 + 0.5 * Math.sin(t * 24);
          ctx.strokeStyle = 'rgba(242,196,106,' + (0.35 + 0.55 * p) + ')'; ctx.lineWidth = 10;
          ctx.beginPath(); ctx.arc(CFG.CX, CFG.CY, r, a0, a1); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,255,255,' + (0.3 + 0.4 * p) + ')'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(CFG.CX, CFG.CY, r, a0, a1); ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(255,93,115,0.26)'; ctx.lineWidth = 24;
          ctx.beginPath(); ctx.arc(CFG.CX, CFG.CY, r, a0, a1); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,120,140,0.95)'; ctx.lineWidth = 10;
          ctx.beginPath(); ctx.arc(CFG.CX, CFG.CY, r, a0, a1); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(CFG.CX, CFG.CY, r, a0, a1); ctx.stroke();
        }
        ctx.restore();
      }
    }

    function drawBeams(S, t) {
      for (let i = 0; i < S.hazards.length; i++) {
        const h = S.hazards[i];
        if (h.type !== 'beam') continue;
        const r0 = CFG.RINGS[h.span[0]], r1 = CFG.RINGS[h.span[1]];
        const c = Math.cos(h.angle), s = Math.sin(h.angle);
        const arm = h.arm > 0 ? 1 - h.arm / CFG.ARM_TIME : 1;
        const x0 = CFG.CX + c * r0, y0 = CFG.CY + s * r0, x1 = CFG.CX + c * r1, y1 = CFG.CY + s * r1;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.globalAlpha = 0.25 + 0.75 * arm;
        if (h.arm > 0) ctx.setLineDash([5, 7]);
        ctx.strokeStyle = 'rgba(255,120,150,0.20)'; ctx.lineWidth = 20;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        ctx.strokeStyle = COL.beam; ctx.lineWidth = 7;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(x0, y0, 4, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.arc(x1, y1, 4, 0, TAU); ctx.fill();
        ctx.restore();
      }
      void t;
    }

    function drawDebris(S, t) {
      for (let i = 0; i < S.hazards.length; i++) {
        const h = S.hazards[i];
        if (h.type !== 'debris') continue;
        const c = Math.cos(h.angle), s = Math.sin(h.angle);
        if (h.state === 'warn') {
          const p = 1 - h.warn / U.DEBRIS.warn;
          ctx.save();
          ctx.strokeStyle = 'rgba(240,138,75,' + (0.25 + 0.5 * p) + ')'; ctx.lineWidth = 2;
          ctx.setLineDash([8, 8]); ctx.lineDashOffset = -t * 60;
          ctx.beginPath();
          ctx.moveTo(CFG.CX + c * U.DEBRIS.startR, CFG.CY + s * U.DEBRIS.startR);
          ctx.lineTo(CFG.CX + c * (CFG.PLANET_R + 4), CFG.CY + s * (CFG.PLANET_R + 4));
          ctx.stroke();
          ctx.restore();
          const wx = CFG.CX + c * (U.DEBRIS.startR - 8), wy = CFG.CY + s * (U.DEBRIS.startR - 8);
          ctx.fillStyle = 'rgba(240,138,75,' + (0.5 + 0.5 * Math.sin(t * 20)) + ')';
          ctx.beginPath(); ctx.arc(wx, wy, 6, 0, TAU); ctx.fill();
        } else {
          const x = CFG.CX + c * h.r, y = CFG.CY + s * h.r;
          const tail = ctx.createLinearGradient(x, y, x + c * 46, y + s * 46);
          tail.addColorStop(0, 'rgba(240,138,75,0.75)'); tail.addColorStop(1, 'rgba(240,138,75,0)');
          ctx.strokeStyle = tail; ctx.lineWidth = 9; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + c * 46, y + s * 46); ctx.stroke();
          ctx.lineCap = 'butt';
          ctx.fillStyle = '#f6b07e'; ctx.beginPath(); ctx.arc(x, y, 10, 0, TAU); ctx.fill();
          ctx.fillStyle = '#fff1e0'; ctx.beginPath(); ctx.arc(x - 2, y - 2, 4, 0, TAU); ctx.fill();
        }
      }
    }

    function drawMines(S, t) {
      for (let i = 0; i < S.hazards.length; i++) {
        const h = S.hazards[i];
        if (h.type !== 'mine' && h.type !== 'drift') continue;
        const p = U.posOf(CFG.RINGS[h.ring], h.angle);
        const arm = h.arm > 0 ? 1 - h.arm / CFG.ARM_TIME : 1;
        const col = h.type === 'drift' ? COL.drift : COL.mine;

        if (h.type === 'drift') { // 运动方向拖尾
          ctx.strokeStyle = 'rgba(176,140,255,0.35)'; ctx.lineWidth = 4; ctx.lineCap = 'round';
          ctx.beginPath();
          const a0 = h.angle - Math.sign(h.w) * 0.3, a1 = h.angle - Math.sign(h.w) * 0.06;
          ctx.arc(CFG.CX, CFG.CY, CFG.RINGS[h.ring], Math.min(a0, a1), Math.max(a0, a1));
          ctx.stroke(); ctx.lineCap = 'butt';
        }

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(t * (h.type === 'drift' ? 1.8 : 0.6) + h.id);
        ctx.globalAlpha = 0.35 + 0.65 * arm;
        const sc = 0.45 + 0.55 * arm;
        ctx.scale(sc, sc);
        ctx.fillStyle = col;
        ctx.beginPath();
        const n = 8;
        for (let j = 0; j < n * 2; j++) {
          const a = (j / (n * 2)) * TAU, rr = j % 2 ? 9 : 17;
          if (j === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
          else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#1c1116'; ctx.beginPath(); ctx.arc(0, 0, 6, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, 2.4, 0, TAU); ctx.fill();
        ctx.restore();

        if (h.arm > 0) { // 生效前的收缩预警圈
          ctx.save();
          ctx.strokeStyle = 'rgba(255,255,255,' + (0.25 + 0.5 * arm) + ')'; ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 5]);
          ctx.beginPath(); ctx.arc(p.x, p.y, 34 - 16 * arm, 0, TAU); ctx.stroke();
          ctx.restore();
        }
      }
    }

    function drawShards(S, t) {
      for (let i = 0; i < S.shards.length; i++) {
        const s = S.shards[i];
        const left = s.ttl - s.age;
        const blink = left < 3 ? (Math.sin(t * 18) > 0 ? 1 : 0.3) : 1;
        const born = Math.min(1, s.age / 0.25);
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.globalAlpha = blink * born;
        ctx.scale(0.4 + 0.6 * born, 0.4 + 0.6 * born);
        if (s.kind === 'shield') {
          ctx.shadowColor = COL.shield; ctx.shadowBlur = 12;
          ctx.fillStyle = COL.shield;
          ctx.beginPath();
          for (let j = 0; j < 6; j++) {
            const a = (j / 6) * TAU + t * 1.2;
            if (j === 0) ctx.moveTo(Math.cos(a) * 11, Math.sin(a) * 11);
            else ctx.lineTo(Math.cos(a) * 11, Math.sin(a) * 11);
          }
          ctx.closePath(); ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#0f2a18';
          ctx.fillRect(-6, -2, 12, 4); ctx.fillRect(-2, -6, 4, 12);
        } else {
          ctx.rotate(t * 2.2 + s.id);
          ctx.shadowColor = COL.shard; ctx.shadowBlur = 12;
          ctx.fillStyle = COL.shard;
          ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(7.5, 0); ctx.lineTo(0, 11); ctx.lineTo(-7.5, 0); ctx.closePath(); ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = 'rgba(255,255,255,0.85)';
          ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(3.2, 0); ctx.lineTo(0, 5); ctx.lineTo(-3.2, 0); ctx.closePath(); ctx.fill();
        }
        ctx.restore();
      }
    }

    function drawPlayer(S, t) {
      const P = S.player;
      const od = S.od > 0;
      const col = od ? COL.od : COL.amber;

      for (let i = 1; i < trail.length; i++) { // 尾迹
        const f = i / trail.length;
        ctx.strokeStyle = od ? 'rgba(255,243,214,' + (0.55 * f) + ')' : 'rgba(240,180,90,' + (0.5 * f) + ')';
        ctx.lineWidth = 2 + 6 * f; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(trail[i - 1].x, trail[i - 1].y); ctx.lineTo(trail[i].x, trail[i].y); ctx.stroke();
      }
      ctx.lineCap = 'butt';

      for (let j = 1; j <= 2; j++) { // 前进方向提示
        const a = P.angle + P.dir * (0.16 * j);
        const x = CFG.CX + Math.cos(a) * P.r, y = CFG.CY + Math.sin(a) * P.r;
        ctx.fillStyle = 'rgba(240,180,90,' + (0.34 - 0.12 * j) + ')';
        ctx.beginPath(); ctx.arc(x, y, 2.2, 0, TAU); ctx.fill();
      }

      if (P.invuln > 0 && Math.sin(t * 40) > 0.2) return; // 受伤闪烁

      const tx = -Math.sin(P.angle) * P.dir, ty = Math.cos(P.angle) * P.dir;
      ctx.save();
      ctx.translate(P.x, P.y);
      ctx.rotate(Math.atan2(ty, tx));
      ctx.shadowColor = col; ctx.shadowBlur = od ? 26 : 14;
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(15, 0); ctx.lineTo(-9, 9); ctx.lineTo(-4, 0); ctx.lineTo(-9, -9); ctx.closePath(); ctx.fill();
      ctx.restore();

      if (od) {
        ctx.strokeStyle = 'rgba(255,243,214,' + (0.4 + 0.3 * Math.sin(t * 12)) + ')'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(P.x, P.y, 20 + 3 * Math.sin(t * 12), 0, TAU); ctx.stroke();
      }
    }

    function drawParticles() {
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        const f = p.life / p.max;
        ctx.globalAlpha = f;
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * f), 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;

      for (let i = 0; i < floats.length; i++) {
        const f = floats[i];
        ctx.globalAlpha = Math.min(1, (f.life / f.max) * 1.6);
        text(f.str, f.x, f.y, f.size, 700, f.color, 'center');
      }
      ctx.globalAlpha = 1;
    }

    /* HUD：信息收到左上（关卡 / 得分 / 倍率 / 目标）与右上（速度档 / 护盾 / 过载）两栏 */
    function drawHud(S, t) {
      const L = 56, Rr = CFG.W - 56;
      const m = S.mult();

      if (R.label) text(R.label, L, 62, 12, 600, COL.dim, 'left', 1.5);
      text(fmt(S.score), L, 112, 46, 700, COL.paper);
      text('最高 ' + fmt(Math.max(R.best, S.score)), L, 138, 13, 500, COL.faint);

      text('×' + m.toFixed(1), L, 188, 22, 700, m > 1.001 ? COL.amber : COL.faint);
      text(S.combo > 1 ? '连击 ' + S.combo : '连击 —', L + 78, 188, 13, 500, COL.dim);
      bar(L, 198, 170, 3, S.comboT / CFG.COMBO_WINDOW, COL.amber);

      text('星屑 ' + S.collected + ' / ' + S.goal, L, 240, 13, 500, COL.dim);
      bar(L, 250, 190, 4, S.goal > 0 ? S.collected / S.goal : 0, COL.shard);

      // 右上：速度档位
      text('速度', Rr, 62, 12, 600, COL.dim, 'right', 1.5);
      const tn = CO.TIERS[R.tier - 1] ? CO.TIERS[R.tier - 1].name : '';
      text(tn, Rr, 92, 13, 600, COL.paper, 'right');
      for (let i = 0; i < 3; i++) diamond(Rr - 78 - i * 20, 87, 4.5, i < R.tier, COL.amber);

      for (let i = 0; i < CFG.MAX_SHIELDS; i++) {
        diamond(Rr - 8 - (CFG.MAX_SHIELDS - 1 - i) * 28, 124, 7, i < S.player.shields, COL.shield);
      }

      const od = S.od > 0, full = S.gauge >= 1;
      text('过载', Rr, 172, 12, 600, COL.dim, 'right', 1.5);
      bar(Rr - 190, 182, 190, 5, S.gauge, od ? COL.od : (full ? COL.amber : 'rgba(127,216,210,0.85)'));
      if (od) text('过载中 ' + S.od.toFixed(1) + 's', Rr, 206, 13, 600, COL.od, 'right');
      else if (full) text('Shift / 右键 启动', Rr, 206, 13, 700, 'rgba(240,180,90,' + (0.6 + 0.4 * Math.sin(t * 8)) + ')', 'right');
      else text('充能 ' + Math.round(S.gauge * 100) + '%', Rr, 206, 13, 500, COL.faint, 'right');

      text('空格 逆轨　·　A / D 换轨　·　Shift 过载　·　Esc 暂停', L, 692, 12, 500, COL.faint);

      if (hintA > 0.01 && R.hint) { // 分阶段操作提示（第一关）
        ctx.globalAlpha = hintA;
        text(R.hint, CFG.CX, 664, 16, 600, COL.paper, 'center', 1);
        ctx.globalAlpha = 1;
      }
    }

    function drawBanner() {
      if (!banner) return;
      const t = banner.t;
      const a = Math.min(1, t / 0.25) * Math.min(1, (banner.dur - t) / 0.5);
      const slide = (1 - Math.min(1, t / 0.25)) * 14;
      ctx.globalAlpha = a;
      text(banner.title, CFG.CX, 62 - slide, 28, 700, banner.color, 'center', 4);
      if (banner.sub) text(banner.sub, CFG.CX, 90 - slide, 14, 500, COL.dim, 'center', 1);
      ctx.globalAlpha = 1;
    }

    /* 推进纯视觉状态（粒子、飘字、横幅、提示、震屏、闪光）。与绘制分离，便于截图工具快进。 */
    R.tick = function (dt) {
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life -= dt;
        if (p.life <= 0) { parts.splice(i, 1); continue; }
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.vx *= 1 - 2.2 * dt; p.vy *= 1 - 2.2 * dt;
      }
      for (let i = floats.length - 1; i >= 0; i--) {
        const f = floats[i];
        f.life -= dt;
        if (f.life <= 0) { floats.splice(i, 1); continue; }
        f.y -= 34 * dt;
      }
      if (banner) {
        banner.t += dt;
        if (banner.t > banner.dur) banner = null;
      }
      hintA += ((R.hint ? 1 : 0) - hintA) * Math.min(1, dt * 6);
      flashA = Math.max(0, flashA - dt * 1.8);
      shakeMag *= Math.pow(0.0008, dt);
      if (shakeMag < 0.05) shakeMag = 0;
    };

    /* ---------- 主绘制 ---------- */
    R.draw = function (S, t) {
      ctx.setTransform(k, 0, 0, k, 0, 0);
      ctx.globalAlpha = 1;
      ctx.drawImage(background(), 0, 0, CFG.W, CFG.H);

      for (let i = 0; i < twinkles.length; i++) {
        const w = twinkles[i];
        ctx.globalAlpha = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(t * w.sp + w.p));
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(w.x, w.y, w.s, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;

      ctx.save();
      if (R.offsetX) ctx.translate(R.offsetX, 0); // 标题画面把演示挪到右侧，给菜单让位
      if (shakeMag > 0.05 && R.shake) {
        ctx.translate((Math.random() - 0.5) * shakeMag * 2, (Math.random() - 0.5) * shakeMag * 2);
      }
      drawRings(S);
      if (S) { drawSectors(S, t); drawBeams(S, t); drawDebris(S, t); }
      drawPlanet(S, t);
      if (S) {
        drawMines(S, t);
        drawShards(S, t);
        if (!S.await) { trail.push({ x: S.player.x, y: S.player.y }); if (trail.length > 30) trail.shift(); }
        drawPlayer(S, t);
      }
      drawParticles();
      ctx.restore();

      if (S && R.hud) drawHud(S, t);
      drawBanner();

      if (flashA > 0.005 && R.flash) {
        ctx.fillStyle = 'rgba(' + flashCol + ',' + flashA + ')';
        ctx.fillRect(0, 0, CFG.W, CFG.H);
      }
    };

    return R;
  };
})(globalThis.CO = globalThis.CO || {});
