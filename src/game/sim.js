/* 逆轨 COUNTERORBIT — 逻辑模拟层
 * 纯数据 + 纯函数，不依赖 DOM / Canvas，可直接在 Node 里跑（见 tools/smoke.js）。
 * 渲染层只读取状态并消费 S.events，绝不反向修改状态；输入只走 S.reverse / S.hop / S.overdrive。
 *
 * 两种模式：
 *   level   一局只打一关：集够星屑即 S.await = 'clear'，等外层结算
 *   endless 波次不断叠加，直到护盾归零
 * 坐标约定：角度为弧度，范围 [0, 2π)，屏幕坐标系（y 向下）。 */
(function (CO) {
  'use strict';

  const CFG = CO.CFG;
  const TAU = Math.PI * 2;
  const NR = CFG.RINGS.length;

  const SECTOR = { idle: 2.6, warn: 1.0, active: 0.8, half: 0.42 };
  const DEBRIS = { warn: 0.9, speed: 260, startR: 330, endR: CFG.PLANET_R };

  function wrap(a) { a = a % TAU; return a < 0 ? a + TAU : a; }
  function angDiff(a, b) { const d = Math.abs(wrap(a) - wrap(b)); return d > Math.PI ? TAU - d : d; }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function posOf(r, a) { return { x: CFG.CX + Math.cos(a) * r, y: CFG.CY + Math.sin(a) * r }; }
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
  }

  CO.util = { wrap, angDiff, mulberry32, posOf, segDist, SECTOR, DEBRIS };

  /* opts: { mode: 'level'|'endless', tier: 1|2|3, level: 关卡 spec, levelId } */
  CO.createSim = function (seed, opts) {
    opts = opts || {};
    const mode = opts.mode === 'endless' ? 'endless' : 'level';
    const tier = CO.TIERS[Math.min(3, Math.max(1, opts.tier || 2)) - 1];
    const level = opts.level || null;
    const rnd = mulberry32((seed >>> 0) || 1);

    const P = {
      ring: 1, angle: -Math.PI / 2, dir: 1, r: CFG.RINGS[1],
      hopFrom: CFG.RINGS[1], hopTo: CFG.RINGS[1], hopT: 1,
      revLock: 0, invuln: 0, shields: CFG.MAX_SHIELDS, x: 0, y: 0,
    };
    { const p = posOf(P.r, P.angle); P.x = p.x; P.y = p.y; }

    const S = {
      seed: seed >>> 0, t: 0,
      mode, tier: tier.id, tierMul: tier.mul, scoreMul: tier.score,
      level, levelId: opts.levelId || null,
      await: null,            // null | 'clear' | 'gameover'（置位后停止推进，等外层处理）
      wave: 0, phase: 'intermission', phaseT: mode === 'level' ? CFG.LEVEL_INTRO : 1.0,
      spec: level || CO.waveSpec(1), goal: 0, collected: 0, waveHit: false,
      speedMul: tier.mul, maxShards: 4, shieldChance: 0,
      score: 0, combo: 0, comboT: 0, maxCombo: 0,
      pickups: 0, grazes: 0, kills: 0,
      gauge: 0, od: 0,        // 过载能量 0..1 / 过载剩余时间
      player: P, shards: [], hazards: [],
      shardTimer: 0, debrisTimer: 0, emptyT: 0,
      events: [], nextId: 1,
    };

    function emit(e) { S.events.push(e); }

    function mult() {
      return Math.min(1 + Math.max(0, S.combo - 1) * CFG.COMBO_STEP, CFG.COMBO_MAX);
    }
    S.mult = mult;

    function addScore(base, x, y, tag) {
      const pts = Math.round(base * mult() * (S.od > 0 ? 2 : 1) * S.scoreMul);
      S.score += pts;
      emit({ type: 'score', pts, x, y, tag });
      return pts;
    }

    function nearestRing(r) {
      let best = 0, bd = Infinity;
      for (let i = 0; i < NR; i++) {
        const d = Math.abs(CFG.RINGS[i] - r);
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    }

    /* ---------- 摆放与公平性校验 ---------- */

    function staticNear(ring, angle, margin, list) {
      for (let i = 0; i < list.length; i++) {
        const h = list[i];
        if (h.type === 'mine' && h.ring === ring && angDiff(h.angle, angle) < margin) return true;
      }
      return false;
    }

    function blockedNear(ring, angle, margin, list) {
      for (let i = 0; i < list.length; i++) {
        const h = list[i];
        if (h.ring !== ring) continue;
        if (h.type === 'mine' || h.type === 'drift') {
          if (angDiff(h.angle, angle) < margin) return true;
        } else if (h.type === 'sector') {
          if (angDiff(h.angle, angle) < h.half + margin * 0.5) return true;
        }
      }
      return false;
    }

    /* 公平性铁律：任一角度上，三条轨道不能同时被静止雷封死。 */
    function wouldSeal(ring, angle, list) {
      const N = 60, WIN = 0.45;
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU;
        let blocked = 0;
        for (let r = 0; r < NR; r++) {
          if (r === ring ? angDiff(angle, a) < WIN : staticNear(r, a, WIN, list)) blocked++;
        }
        if (blocked >= NR) return true;
      }
      return false;
    }

    /* 新障碍不能刷在玩家「正前方」——玩家来不及反应；身后留一点余量即可。 */
    function inFrontOfPlayer(angle, ahead, behind) {
      const d = wrap(angle - P.angle) * P.dir; // 正值 = 在前进方向上
      return d > -behind && d < ahead;
    }

    function placeMines(n, list) {
      let placed = 0, guard = 0;
      while (placed < n && guard++ < 500) {
        const ring = Math.floor(rnd() * NR);
        const angle = rnd() * TAU;
        if (ring === P.ring && inFrontOfPlayer(angle, 1.8, 0.9)) continue; // 不糊脸
        if (blockedNear(ring, angle, 0.75, list)) continue;               // 同轨间距
        if (wouldSeal(ring, angle, list)) continue;                       // 不封死
        list.push({ type: 'mine', ring, angle, r: CFG.RINGS[ring], w: 0 });
        placed++;
      }
    }

    function placeDrifts(n, list) {
      let placed = 0, guard = 0;
      while (placed < n && guard++ < 500) {
        const ring = Math.floor(rnd() * NR);
        const angle = rnd() * TAU;
        if (ring === P.ring && inFrontOfPlayer(angle, 2.2, 1.0)) continue;
        if (blockedNear(ring, angle, 1.1, list)) continue;
        const w = (0.25 + rnd() * 0.3) * (rnd() < 0.5 ? -1 : 1) * S.speedMul;
        list.push({ type: 'drift', ring, angle, r: CFG.RINGS[ring], w });
        placed++;
      }
    }

    function placeSectors(n, list) {
      let placed = 0, guard = 0;
      const start = Math.floor(rnd() * NR);
      while (placed < n && guard++ < 300) {
        const ring = (start + placed) % NR; // 尽量分散到不同轨道
        const angle = rnd() * TAU;
        if (ring === P.ring && inFrontOfPlayer(angle, 2.0, 1.0)) continue;
        if (blockedNear(ring, angle, 0.9, list)) continue;
        list.push({
          type: 'sector', ring, angle, r: CFG.RINGS[ring], half: SECTOR.half,
          cycle: SECTOR.idle + SECTOR.warn + SECTOR.active, t: rnd() * 2.0, state: 'idle',
        });
        placed++;
      }
    }

    /* 扫荡光束：整组光束「同向同速刚体旋转」+「等分摆放」，相邻光束交替覆盖「内两条 / 外两条」。
     *
     * 公平性铁律：任意角度上最多只有一束光束生效 → 最多覆盖两条轨道 → 永远至少留一条安全的。
     *   - 同向同速：任意两束的夹角恒等于初始夹角，永远不会对齐。
     *     （早期版本每束用不同角速度，相邻 span 的两束会周期性对齐，
     *       并集覆盖全部三条轨道，玩家被夹在中间无路可躲。）
     *   - 等分摆放：最小夹角 = TAU / n（3 束时 2.09rad），远大于危险窗口半宽
     *     (PLAYER_R + BEAM.half) / RINGS[0] ≈ 0.13rad，两束不可能同时威胁同一个角度。
     *     注意 n 必须远小于 TAU / 0.26 ≈ 24，当前关卡表最多 3 束。 */
    function placeBeams(n, list) {
      if (n <= 0) return;
      // 整组共用一个角速度：光束越多转得越快（1 束 0.55 / 2 束 0.75 / 3 束 0.95），方向随机
      const w = CO.BEAM.speed[Math.min(n, CO.BEAM.speed.length) - 1] * (rnd() < 0.5 ? -1 : 1) * S.tierMul;
      // 挑一个基准角，尽量让所有光束都不落在玩家正前方；做不到就取「落在正前方的光束数」最少的那个。
      // 3 束时前方窗口（3.4rad）比间距（2.09rad）宽，不可能全部避开——光束有 ARM_TIME 预警兜底。
      let base = 0, bestBad = Infinity;
      for (let guard = 0; guard < 30; guard++) {
        const b = rnd() * TAU;
        let bad = 0;
        for (let i = 0; i < n; i++) if (inFrontOfPlayer(wrap(b + (i / n) * TAU), 2.4, 1.0)) bad++;
        if (bad < bestBad) { bestBad = bad; base = b; }
        if (bad === 0) break;
      }
      for (let i = 0; i < n; i++) {
        list.push({
          type: 'beam', ring: -1, angle: wrap(base + (i / n) * TAU), w,
          span: i % 2 === 0 ? [0, 1] : [1, 2], r: 0, state: 'idle',
        });
      }
    }

    function beamHit(h, x, y, pad) {
      const r0 = CFG.RINGS[h.span[0]], r1 = CFG.RINGS[h.span[1]];
      const c = Math.cos(h.angle), s = Math.sin(h.angle);
      return segDist(x, y, CFG.CX + c * r0, CFG.CY + s * r0, CFG.CX + c * r1, CFG.CY + s * r1) <
        CFG.PLAYER_R + CO.BEAM.half + (pad || 0);
    }
    S.beamHit = beamHit;

    function addShard(ring, angle) {
      const kind = (S.shieldChance > 0 && rnd() < S.shieldChance) ? 'shield' : 'shard';
      const s = { id: S.nextId++, kind, ring, angle, r: CFG.RINGS[ring], x: 0, y: 0, age: 0, ttl: CFG.SHARD_TTL, mag: false };
      const p = posOf(s.r, s.angle); s.x = p.x; s.y = p.y;
      S.shards.push(s);
      emit({ type: 'shardSpawn', shard: s });
      return s;
    }

    /* 星屑必须刷在「够得着」的位置：避开雷与扇区、避开玩家脚下。
     * 两轮都失败时拆掉一颗静止雷，保证场上永远不会没有目标（防软锁）。 */
    function spawnShard(force) {
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < 40; i++) {
          const ring = Math.floor(rnd() * NR);
          const angle = rnd() * TAU;
          if (pass === 0 && !force && ring === P.ring && angDiff(angle, P.angle) < 0.8) continue;
          if (blockedNear(ring, angle, 0.6, S.hazards)) continue;
          if (S.shards.some(function (s) { return s.ring === ring && angDiff(s.angle, angle) < 0.6; })) continue;
          addShard(ring, angle);
          return true;
        }
      }
      const idx = S.hazards.findIndex(function (h) { return h.type === 'mine'; });
      if (idx >= 0) {
        const h = S.hazards[idx];
        S.hazards.splice(idx, 1);
        emit({ type: 'hazardClear', hazard: h });
      }
      return false;
    }

    function spawnDebris() {
      const h = {
        id: S.nextId++, type: 'debris', ring: -1, r: DEBRIS.startR, w: 0,
        angle: wrap(P.angle + (rnd() * 2 - 1) * 1.6), // 瞄准玩家附近制造压力，但有 0.9s 预警
        state: 'warn', warn: DEBRIS.warn, arm: 0, grazed: false,
      };
      S.hazards.push(h);
      emit({ type: 'debrisSpawn', hazard: h });
    }

    /* ---------- 波次 / 关卡流程 ---------- */

    function startWave(n, spec) {
      S.wave = n;
      S.spec = spec;
      const m = spec.mines || 0, d = spec.drifts || 0;
      S.goal = spec.goal; S.collected = 0; S.waveHit = false;
      S.phase = 'playing';
      S.speedMul = S.tierMul * (S.mode === 'level' ? (spec.speedMul || 1) : Math.min(1 + 0.02 * (n - 1), 1.3));
      S.maxShards = spec.maxShards || Math.min(7, 4 + Math.floor((m + d) / 3));
      S.shieldChance = spec.shieldChance != null ? spec.shieldChance : (m >= 4 ? 0.06 : 0);
      S.shardTimer = 0.3; S.emptyT = 0;
      S.debrisTimer = spec.debris ? spec.debris * 0.7 : 0;

      const list = [];
      placeMines(m, list);
      placeDrifts(d, list);
      placeSectors(spec.sectors || 0, list);
      placeBeams(spec.beams || 0, list);
      for (let i = 0; i < list.length; i++) {
        const h = list[i];
        h.id = S.nextId++; h.arm = CFG.ARM_TIME; h.grazed = false;
        S.hazards.push(h);
        emit({ type: 'hazardSpawn', hazard: h });
      }
      emit({ type: 'waveStart', wave: n, goal: spec.goal });
    }

    function clearWave() {
      const bonus = Math.round((100 * S.wave + 50 * P.shields) * S.scoreMul);
      S.score += bonus;
      for (let i = 0; i < S.hazards.length; i++) emit({ type: 'hazardClear', hazard: S.hazards[i] });
      for (let i = 0; i < S.shards.length; i++) emit({ type: 'shardClear', shard: S.shards[i] });
      S.hazards.length = 0; S.shards.length = 0;
      emit({ type: 'waveClear', wave: S.wave, bonus, clean: !S.waveHit });
      if (P.shields < CFG.MAX_SHIELDS) { P.shields++; emit({ type: 'shieldUp', x: P.x, y: P.y, full: false }); }
      if (S.mode === 'level') {
        S.await = 'clear';
        emit({ type: 'levelClear', score: S.score });
        return;
      }
      S.phase = 'intermission'; S.phaseT = CFG.INTERMISSION;
    }

    /* 截图 / 测试用：直接判定过关 */
    S.debugClear = function () { if (!S.await && S.phase === 'playing') clearWave(); };

    /* ---------- 输入 ---------- */

    S.reverse = function () {
      if (S.await || P.revLock > 0) return false;
      P.dir = -P.dir; P.revLock = CFG.REVERSE_LOCK;
      emit({ type: 'reverse', dir: P.dir });
      return true;
    };

    S.hop = function (delta) { // +1 外圈，-1 内圈
      if (S.await || P.hopT < 1) return false;
      const target = P.ring + delta;
      if (target < 0 || target >= NR) { emit({ type: 'bump' }); return false; }
      P.ring = target; P.hopFrom = P.r; P.hopTo = CFG.RINGS[target]; P.hopT = 0;
      emit({ type: 'hop', dir: delta, ring: target });
      return true;
    };

    S.overdrive = function () {
      if (S.await || S.od > 0 || S.gauge < 1) return false;
      S.od = CFG.OVERDRIVE_TIME;
      emit({ type: 'odStart' });
      return true;
    };

    /* ---------- 逐帧更新 ---------- */

    function updatePlayer(dt) {
      const om = CFG.RING_OMEGA[P.ring] * S.speedMul * (S.od > 0 ? CFG.OVERDRIVE_SPEED : 1);
      P.angle = wrap(P.angle + P.dir * om * dt);
      if (P.hopT < 1) {
        P.hopT = Math.min(1, P.hopT + dt / CFG.HOP_TIME);
        const e = 1 - Math.pow(1 - P.hopT, 3); // ease-out cubic
        P.r = P.hopFrom + (P.hopTo - P.hopFrom) * e;
      } else {
        P.r = P.hopTo;
      }
      P.x = CFG.CX + Math.cos(P.angle) * P.r;
      P.y = CFG.CY + Math.sin(P.angle) * P.r;
      if (P.revLock > 0) P.revLock -= dt;
      if (P.invuln > 0) P.invuln -= dt;
    }

    function updateTimers(dt) {
      if (S.comboT > 0) {
        S.comboT -= dt;
        if (S.comboT <= 0) {
          if (S.combo >= 5) emit({ type: 'comboBreak', combo: S.combo });
          S.combo = 0; S.comboT = 0;
        }
      }
      if (S.od > 0) {
        S.od -= dt;
        S.gauge = Math.max(0, S.od / CFG.OVERDRIVE_TIME);
        if (S.od <= 0) { S.od = 0; S.gauge = 0; emit({ type: 'odEnd' }); }
      }
    }

    function updateHazards(dt) {
      for (let i = 0; i < S.hazards.length; i++) {
        const h = S.hazards[i];
        if (h.arm > 0) h.arm -= dt;
        if (h.type === 'drift' || h.type === 'beam') {
          h.angle = wrap(h.angle + h.w * dt);
        } else if (h.type === 'sector') {
          h.t += dt;
          const c = h.t % h.cycle;
          const st = c < SECTOR.idle ? 'idle' : (c < SECTOR.idle + SECTOR.warn ? 'warn' : 'active');
          if (st !== h.state) {
            if (st === 'warn') emit({ type: 'sectorWarn', hazard: h });
            else if (st === 'active') emit({ type: 'sectorFire', hazard: h });
            h.state = st;
          }
        } else if (h.type === 'debris') {
          if (h.state === 'warn') {
            h.warn -= dt;
            if (h.warn <= 0) { h.state = 'fly'; emit({ type: 'debrisFly', hazard: h }); }
          } else if (h.state === 'fly') {
            h.r -= DEBRIS.speed * dt;
            if (h.r <= DEBRIS.endR) {
              h.dead = true;
              emit({ type: 'debrisImpact', x: CFG.CX + Math.cos(h.angle) * DEBRIS.endR, y: CFG.CY + Math.sin(h.angle) * DEBRIS.endR });
            }
          }
        }
      }
      for (let i = S.hazards.length - 1; i >= 0; i--) {
        if (S.hazards[i].dead) S.hazards.splice(i, 1);
      }
      if (S.phase === 'playing' && S.spec.debris > 0) {
        S.debrisTimer -= dt;
        if (S.debrisTimer <= 0) {
          spawnDebris();
          S.debrisTimer = S.spec.debris * (0.8 + rnd() * 0.4);
        }
      }
    }

    function updateShards(dt) {
      const od = S.od > 0;
      for (let i = S.shards.length - 1; i >= 0; i--) {
        const s = S.shards[i];
        s.age += dt;
        if (s.age >= s.ttl) {
          S.shards.splice(i, 1);
          emit({ type: 'shardClear', shard: s, expired: true });
          continue;
        }
        const dx = P.x - s.x, dy = P.y - s.y;
        const d = Math.hypot(dx, dy);
        if (od && d < CFG.OVERDRIVE_MAGNET) s.mag = true;
        if (s.mag) {
          if (od) {
            const step = Math.min(d, 520 * dt); // 磁吸：朝玩家飞
            if (d > 0.001) { s.x += (dx / d) * step; s.y += (dy / d) * step; }
            const ox = s.x - CFG.CX, oy = s.y - CFG.CY;
            s.r = Math.hypot(ox, oy); s.angle = wrap(Math.atan2(oy, ox));
          } else {
            const target = nearestRing(s.r); // 过载结束：吸附回最近的轨道
            s.ring = target;
            s.r += (CFG.RINGS[target] - s.r) * Math.min(1, 10 * dt);
            if (Math.abs(CFG.RINGS[target] - s.r) < 0.5) s.mag = false;
            s.x = CFG.CX + Math.cos(s.angle) * s.r;
            s.y = CFG.CY + Math.sin(s.angle) * s.r;
          }
        }
      }

      if (S.phase !== 'playing') return;
      S.shardTimer -= dt;
      if (S.shards.length < S.maxShards && S.shardTimer <= 0) {
        spawnShard(false);
        S.shardTimer = 0.6;
      }
      if (S.shards.length === 0) {
        S.emptyT += dt;
        if (S.emptyT > 1.0) { spawnShard(true); S.emptyT = 0; }
      } else {
        S.emptyT = 0;
      }
    }

    function collect(s) {
      const idx = S.shards.indexOf(s);
      if (idx >= 0) S.shards.splice(idx, 1);
      S.combo++; S.comboT = CFG.COMBO_WINDOW;
      if (S.combo > S.maxCombo) S.maxCombo = S.combo;
      S.pickups++; S.collected++;
      let pts = 0;
      if (s.kind === 'shield') {
        if (P.shields < CFG.MAX_SHIELDS) {
          P.shields++;
          emit({ type: 'shieldUp', x: s.x, y: s.y, full: true });
        } else {
          pts = addScore(CFG.SHIELD_BONUS, s.x, s.y, 'shield');
        }
      } else {
        if (S.od <= 0) S.gauge = Math.min(1, S.gauge + CFG.GAUGE_PER_SHARD);
        pts = addScore(CFG.SHARD_SCORE, s.x, s.y, 'shard');
      }
      emit({ type: 'pickup', kind: s.kind, x: s.x, y: s.y, combo: S.combo, pts });
      if (S.phase === 'playing' && S.collected >= S.goal) clearWave();
    }

    function graze(h) {
      h.grazed = true;
      S.grazes++;
      if (S.od <= 0) S.gauge = Math.min(1, S.gauge + CFG.GAUGE_PER_GRAZE);
      const pts = addScore(CFG.GRAZE_SCORE, P.x, P.y, 'graze');
      emit({ type: 'graze', x: P.x, y: P.y, pts });
    }

    function kill(h) {
      h.dead = true;
      S.kills++;
      const hp = h.type === 'debris' ? posOf(h.r, h.angle) : posOf(CFG.RINGS[h.ring], h.angle);
      const pts = addScore(CFG.KILL_SCORE, hp.x, hp.y, 'kill');
      emit({ type: 'kill', x: hp.x, y: hp.y, hazard: h, pts });
    }

    function damage(h) {
      P.shields--; P.invuln = CFG.INVULN_TIME; S.waveHit = true;
      const lost = S.combo;
      S.combo = 0; S.comboT = 0;
      emit({ type: 'hit', x: P.x, y: P.y, shields: P.shields, hazard: h, lostCombo: lost });
      if (P.shields <= 0) {
        S.await = 'gameover';
        emit({ type: 'gameover', score: S.score });
      }
    }

    function collide() {
      const inv = P.invuln > 0;
      const od = S.od > 0;

      for (let i = S.shards.length - 1; i >= 0; i--) {
        const s = S.shards[i];
        if (!s) continue;
        const d = Math.hypot(s.x - P.x, s.y - P.y);
        if (d < CFG.PICKUP_DIST + (od ? 6 : 0)) {
          collect(s);
          if (S.await || S.phase !== 'playing') return; // 清波会清空数组，直接收工
        }
      }

      for (let i = 0; i < S.hazards.length; i++) {
        const h = S.hazards[i];
        if (h.dead || h.arm > 0) continue;
        let hit = false;
        if (h.type === 'mine' || h.type === 'drift') {
          const hp = posOf(CFG.RINGS[h.ring], h.angle);
          const d = Math.hypot(hp.x - P.x, hp.y - P.y);
          if (d < CFG.HIT_DIST) hit = true;
          else if (!h.grazed && !inv && d < CFG.GRAZE_DIST) graze(h);
        } else if (h.type === 'sector') {
          if (h.state === 'active' && !od &&
              Math.abs(P.r - CFG.RINGS[h.ring]) < 16 && angDiff(h.angle, P.angle) < h.half) hit = true;
        } else if (h.type === 'debris') {
          if (h.state === 'fly') {
            const hp = posOf(h.r, h.angle);
            const d = Math.hypot(hp.x - P.x, hp.y - P.y);
            if (d < CFG.HIT_DIST - 2) hit = true;
            else if (!h.grazed && !inv && d < CFG.GRAZE_DIST) graze(h);
          }
        } else if (h.type === 'beam') {
          if (!od && beamHit(h, P.x, P.y, 0)) hit = true; // 光束是固定装置：过载期间免疫，不会被撞碎
        }
        if (!hit) continue;
        if (od) { kill(h); continue; }
        if (inv) continue;
        damage(h);
        if (S.await) return;
      }
    }

    S.update = function (dt) {
      if (S.await) return;
      S.t += dt;
      if (S.phase === 'intermission') {
        S.phaseT -= dt;
        if (S.phaseT <= 0) {
          if (S.mode === 'level') startWave(1, S.level);
          else startWave(S.wave + 1, CO.waveSpec(S.wave + 1));
        }
      }
      updatePlayer(dt);
      updateTimers(dt);
      updateHazards(dt);
      updateShards(dt);
      collide();
    };

    return S;
  };
})(globalThis.CO = globalThis.CO || {});
