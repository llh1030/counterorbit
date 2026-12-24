/* 逆轨 COUNTERORBIT — 自动驾驶
 * 两个用途：① 标题画面的「演示模式」；② tools/smoke.js 里的平衡性与防软锁测试。
 * 它只通过 S.reverse / S.hop / S.overdrive 操作，与玩家走同一条输入通道。
 *
 * 做法：把「不操作 / 逆轨 / 外圈 / 内圈」四种选择各向前推演一小段，
 * 先挑出「眼前不会撞」的，再在其中选「离目标星屑更近」的——和人的思路一样：
 * 远处的雷先不管，真靠近了下一轮自然会躲。推演只读公开状态，不修改模拟层。
 * 三档「手感」用来近似不同水平的玩家：反应越慢、越容易走神和手滑，死得越早。 */
(function (CO) {
  'use strict';

  const CFG = CO.CFG;
  const U = CO.util;
  const STEP = 1 / 30;
  const NR = CFG.RINGS.length;
  const SAFE_T = 0.5; // 眼前这段时间内不撞，才算「安全」

  CO.BOT_PROFILES = {
    ace:  { plan: 0.10, lapse: 0.00, blunder: 0.00, horizon: 1.3 }, // 演示模式 / 上限参考
    avg:  { plan: 0.30, lapse: 0.20, blunder: 0.15, horizon: 1.3 }, // 普通玩家
    noob: { plan: 0.45, lapse: 0.35, blunder: 0.30, horizon: 1.3 }, // 新手
  };

  /* 推演一个动作。返回 { hitT: 最早撞击时刻(不撞为 Infinity), score: 进展分 } */
  function simulate(S, act, target, horizon) {
    const P = S.player;
    let ring = P.ring, angle = P.angle, dir = P.dir, r = P.r;
    let hopFrom = P.hopFrom, hopTo = P.hopTo, hopT = P.hopT;
    if (act === 'reverse') dir = -dir;
    else if ((act === 'out' || act === 'in') && hopT >= 1) {
      const t = ring + (act === 'out' ? 1 : -1);
      if (t < 0 || t >= NR) return { hitT: 0, score: -1e9 }; // 撞墙
      ring = t; hopFrom = r; hopTo = CFG.RINGS[t]; hopT = 0;
    }
    const om = CFG.RING_OMEGA[ring] * S.speedMul * (S.od > 0 ? CFG.OVERDRIVE_SPEED : 1);
    const od = S.od > 0;
    let got = 0, hitT = Infinity;

    for (let i = 1; i <= Math.round(horizon / STEP); i++) {
      const t = i * STEP;
      angle = U.wrap(angle + dir * om * STEP);
      if (hopT < 1) {
        hopT = Math.min(1, hopT + STEP / CFG.HOP_TIME);
        r = hopFrom + (hopTo - hopFrom) * (1 - Math.pow(1 - hopT, 3));
      } else {
        r = hopTo;
      }
      const x = CFG.CX + Math.cos(angle) * r, y = CFG.CY + Math.sin(angle) * r;

      if (hitT === Infinity) {
        for (let j = 0; j < S.hazards.length; j++) {
          const h = S.hazards[j];
          if (h.arm > t) continue; // 还在预警期
          let hit = false;
          if (h.type === 'mine' || h.type === 'drift') {
            const ha = h.type === 'drift' ? h.angle + h.w * t : h.angle;
            const d = Math.hypot(CFG.CX + Math.cos(ha) * CFG.RINGS[h.ring] - x, CFG.CY + Math.sin(ha) * CFG.RINGS[h.ring] - y);
            hit = d < CFG.HIT_DIST + 6;
          } else if (h.type === 'sector') {
            if (!od && h.state !== 'idle') {
              const c = (h.t + t) % h.cycle;
              const active = c >= U.SECTOR.idle + U.SECTOR.warn || h.state === 'active';
              if (active && Math.abs(r - CFG.RINGS[h.ring]) < 20 && U.angDiff(h.angle, angle) < h.half + 0.08) hit = true;
            }
          } else if (h.type === 'debris') {
            if (h.state === 'fly' || h.warn <= t) {
              const rr = (h.state === 'fly' ? h.r : U.DEBRIS.startR) - U.DEBRIS.speed * (h.state === 'fly' ? t : t - h.warn);
              if (rr > U.DEBRIS.endR) {
                const d = Math.hypot(CFG.CX + Math.cos(h.angle) * rr - x, CFG.CY + Math.sin(h.angle) * rr - y);
              hit = d < CFG.HIT_DIST + 6;
            }
          }
        } else if (h.type === 'beam') {
          if (!od) {
            const a = h.angle + h.w * t, c = Math.cos(a), s = Math.sin(a);
            const r0 = CFG.RINGS[h.span[0]], r1 = CFG.RINGS[h.span[1]];
            if (U.segDist(x, y, CFG.CX + c * r0, CFG.CY + s * r0, CFG.CX + c * r1, CFG.CY + s * r1) <
                CFG.PLAYER_R + CO.BEAM.half + 6) hit = true;
          }
        }
        if (hit) { hitT = t; break; }
        }
      }

      for (let j = 0; j < S.shards.length; j++) {
        const s = S.shards[j];
        if (s.mag) continue;
        if (Math.hypot(s.x - x, s.y - y) < CFG.PICKUP_DIST) got++;
      }
    }

    let score = 100 + got * 8;
    if (target) {
      const d = U.angDiff(target.angle, angle) + Math.abs(target.ring - ring) * 0.2;
      score -= d * 10;
    }
    if (act === 'none') score += 0.5;   // 能不动就不动，避免来回抖动
    if (act === 'reverse') score -= 1.0;
    return { hitT, score };
  }

  function pickTarget(S, mem) {
    const P = S.player;
    if (!mem.bad) mem.bad = {};
    const cost = function (s) {
      const behind = U.wrap(s.angle - P.angle) * P.dir < 0;
      return U.angDiff(s.angle, P.angle) + Math.abs(s.ring - P.ring) * 0.4 + (behind ? 0.6 : 0);
    };
    const scan = function (skipBad) {
      let best = null, bestCost = Infinity, cur = null, curCost = Infinity;
      for (let i = 0; i < S.shards.length; i++) {
        const s = S.shards[i];
        if (skipBad && mem.bad[s.id]) continue;
        const c = cost(s);
        if (c < bestCost) { bestCost = c; best = s; }
        if (mem.targetId === s.id) { cur = s; curCost = c; }
      }
      return { best, bestCost, cur, curCost };
    };
    let r = scan(true);
    if (!r.best && S.shards.length) { mem.bad = {}; r = scan(false); } // 全被拉黑就重新来
    if (r.cur && r.curCost < r.bestCost + 0.5) return r.cur;           // 目标粘性，避免左右横跳
    return r.best;
  }

  CO.botStep = function (S, dt, mem, profile) {
    const pf = profile || CO.BOT_PROFILES.ace;
    if (!mem.rnd) mem.rnd = U.mulberry32((S.seed ^ 0x9e3779b9) >>> 0);
    mem.cool = (mem.cool || 0) - dt;
    if (mem.cool > 0 || S.await) return;
    mem.cool = pf.plan;

    // 进度看门狗：太久没吃到东西，先把当前目标拉黑（多半是够不着），再不行就强行挪窝
    if (mem.pickups !== S.pickups) { mem.pickups = S.pickups; mem.idle = 0; }
    else if (S.phase === 'playing') mem.idle = (mem.idle || 0) + pf.plan;

    if (mem.idle > 2.5 && mem.targetId) {
      if (!mem.bad) mem.bad = {};
      mem.bad[mem.targetId] = true;
      mem.targetId = 0;
      const keys = Object.keys(mem.bad);
      if (keys.length > 60) delete mem.bad[keys[0]];
    }

    const act = function (a) {
      if (a === 'reverse') S.reverse();
      else if (a === 'out') S.hop(1);
      else if (a === 'in') S.hop(-1);
    };

    if (mem.idle > 6) {
      mem.idle = 0;
      const opts = S.player.ring === 0 ? ['out', 'reverse'] : (S.player.ring === NR - 1 ? ['in', 'reverse'] : ['out', 'in', 'reverse']);
      act(opts[Math.floor(mem.rnd() * opts.length)]);
      mem.lastAct = 'watchdog';
      mem.targetId = 0;
      return;
    }

    if (S.gauge >= 1 && S.od <= 0) { S.overdrive(); return; }
    if (mem.rnd() < pf.lapse) return; // 走神

    const target = pickTarget(S, mem);
    mem.targetId = target ? target.id : 0;

    if (mem.rnd() < pf.blunder) { // 手滑：随便按一个
      const opts = ['reverse', 'out', 'in'];
      act(opts[Math.floor(mem.rnd() * opts.length)]);
      return;
    }

    const acts = ['none', 'reverse', 'out', 'in'];
    const recentReverse = mem.lastAct === 'reverse' && S.t - mem.lastActT < 1.0;
    const res = [];
    for (let i = 0; i < acts.length; i++) {
      const r = simulate(S, acts[i], target, pf.horizon);
      res.push({ act: acts[i], hitT: r.hitT, score: r.score });
    }

    const safe = res.filter(function (r) { return r.hitT >= SAFE_T; });
    let best = null, bestKey = -Infinity;
    for (let i = 0; i < res.length; i++) {
      const r = res[i];
      let key;
      if (safe.length) {
        if (r.hitT < SAFE_T) continue;
        key = r.score + Math.min(r.hitT, pf.horizon) * 1.5;      // 安全时：看进展，撞得晚的略优
        if (r.act === 'reverse' && recentReverse) key -= 6;
      } else {
        key = r.hitT * 100 + r.score;                            // 怎么都要撞：选撞得最晚的
        if (r.act === 'reverse' && recentReverse) key -= 40;      // 迟滞：别刚逆完又逆回去
      }
      if (key > bestKey) { bestKey = key; best = r; }
    }
    if (best.act !== 'none') { mem.lastAct = best.act; mem.lastActT = S.t; }
    act(best.act);
  };
})(globalThis.CO = globalThis.CO || {});
