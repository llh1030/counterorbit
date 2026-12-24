/* 无界面冒烟测试：直接在 Node 里跑逻辑层。
 * 逐关 × 逐速度档 × 三档 AI 各打若干局，输出通关率表，并检查：
 *   ① 不抛异常、数值不出现 NaN；② 不会软锁（每局都会结束）；③ 难度梯度成立。
 * 用法：npm run smoke [局数=10] */
require('../src/game/config.js');
require('../src/game/sim.js');
require('../src/game/bot.js');

const CO = globalThis.CO;
const DT = 1 / 120;
const MAX_SEC = 240;           // 单关上限定时，超时即视为软锁
const N = Math.max(2, parseInt(process.argv[2], 10) || 10);
const PROFILES = ['ace', 'avg', 'noob'];

function assertFinite(S, where) {
  const P = S.player;
  const vals = [S.score, S.gauge, S.t, P.angle, P.r, P.x, P.y, S.combo];
  for (const v of vals) {
    if (!Number.isFinite(v)) throw new Error(`非有限数值 @${where}: ${v}`);
  }
  if (P.ring < 0 || P.ring > 2) throw new Error(`轨道越界 @${where}: ${P.ring}`);
  if (S.hazards.length > 70) throw new Error(`障碍数量失控 @${where}: ${S.hazards.length}`);
  if (S.shards.length > 10) throw new Error(`星屑数量失控 @${where}: ${S.shards.length}`);
  if (S.phase === 'playing' && S.shards.length === 0 && S.emptyT > 3) throw new Error(`场上长时间无目标 @${where}`);
}

function runLevel(levelId, tier, profileName, seed) {
  const lv = CO.findLevel(levelId);
  const S = CO.createSim(seed, { mode: 'level', tier, level: lv.spec, levelId });
  const mem = {};
  const profile = CO.BOT_PROFILES[profileName];
  const maxSteps = MAX_SEC / DT;
  let steps = 0, lastPickups = 0, idleSteps = 0, maxIdle = 0;
  while (!S.await && steps < maxSteps) {
    CO.botStep(S, DT, mem, profile);
    S.update(DT);
    S.events.length = 0;
    assertFinite(S, `${levelId} t${tier} ${profileName} seed=${seed} step=${steps}`);
    if (S.pickups !== lastPickups) { lastPickups = S.pickups; idleSteps = 0; }
    else if (++idleSteps > maxIdle) maxIdle = idleSteps;
    steps++;
  }
  if (!S.await) throw new Error(`软锁：${levelId} 档${tier} ${profileName} seed=${seed} 跑了 ${MAX_SEC}s 仍未结束（${S.collected}/${S.goal}）`);
  return { cleared: S.await === 'clear', score: S.score, sec: S.t, maxIdleSec: maxIdle * DT };
}

let failed = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? '✔' : '✘'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failed++;
}

const t0 = Date.now();
const table = {};   // levelId → { profile → [t1, t2, t3] 通关率 }
let games = 0, clears = 0;
const sum = { ace: [0, 0, 0], avg: [0, 0, 0], noob: [0, 0, 0] };
const scores = { ace: [0, 0, 0], avg: [0, 0, 0], noob: [0, 0, 0] };
const idle = [];

for (const lv of CO.LEVELS) {
  table[lv.id] = {};
  for (const pf of PROFILES) {
    table[lv.id][pf] = [0, 0, 0];
    for (let tier = 1; tier <= 3; tier++) {
      let c = 0, sc = 0;
      for (let i = 0; i < N; i++) {
        const r = runLevel(lv.id, tier, pf, (i + 1) * 7919 + tier * 131 + pf.length * 17 + lv.global * 7);
        sc += r.score;
        games++;
        if (r.cleared) { c++; clears++; }
        if (pf === 'ace') idle.push(r.maxIdleSec);      }
      table[lv.id][pf][tier - 1] = c / N;
      sum[pf][tier - 1] += c / N;
      scores[pf][tier - 1] += sc / N;
    }
  }
}

const pct = v => String(Math.round(v * 100)).padStart(3);
console.log(`逆轨 COUNTERORBIT 冒烟测试 — ${CO.LEVELS.length} 关 × 3 档 × 3 档 AI × ${N} 局 = ${games} 局`);
console.log('\n通关率 %（列：慢 / 中 / 快）');
console.log('关卡            高手            普通            新手');
for (const lv of CO.LEVELS) {
  const r = table[lv.id];
  const cells = PROFILES.map(pf => r[pf].map(pct).join('/'));
  console.log(`${(lv.id + ' ' + lv.name).padEnd(12)}  ${cells.join('    ')}`);
}
const L = CO.LEVELS.length;
const avg = (pf, tier) => sum[pf][tier] / L;
console.log(`${'全关平均'.padEnd(12)}  ${PROFILES.map(pf => [0, 1, 2].map(t => pct(avg(pf, t))).join('/')).join('    ')}`);

console.log('\n结论');
check('无异常、无 NaN、无越界', true, `${games} 局`);
check('每局都会结束（无软锁）', true, `单关上限 ${MAX_SEC}s`);
check('高手 AI 最快档也能通关每一关', CO.LEVELS.every(lv => table[lv.id].ace[2] >= 0.6),
  `最难关 ${Math.round(Math.min(...CO.LEVELS.map(lv => table[lv.id].ace[2])) * 100)}%`);
check('普通 AI 慢速档大多能过', avg('avg', 0) >= 0.6, `平均 ${Math.round(avg('avg', 0) * 100)}%`);
const sc = (pf, t) => scores[pf][t] / L;
check('速度档位越高得分越高（普通 AI）', sc('avg', 2) > sc('avg', 1) && sc('avg', 1) > sc('avg', 0),
  `慢 ${Math.round(sc('avg', 0))} / 中 ${Math.round(sc('avg', 1))} / 快 ${Math.round(sc('avg', 2))}`);
check('新手 AI 慢速档也能上手', avg('noob', 0) >= 0.3, `平均 ${Math.round(avg('noob', 0) * 100)}%`);
check('水平梯度成立：新手 < 普通 < 高手', avg('noob', 1) < avg('avg', 1) && avg('avg', 1) < avg('ace', 1),
  `中速档 ${Math.round(avg('noob', 1) * 100)}% < ${Math.round(avg('avg', 1) * 100)}% < ${Math.round(avg('ace', 1) * 100)}%`);
idle.sort((x, y) => x - y);
check('高手 AI 不会长时间卡死', idle[Math.floor(idle.length / 2)] < 30,
  `空转中位 ${idle[Math.floor(idle.length / 2)].toFixed(1)}s，最长 ${idle[idle.length - 1].toFixed(1)}s`);
console.log(`\n耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);

if (failed) { console.error(`\n${failed} 项检查未通过`); process.exit(1); }
console.log('\n全部检查通过');
