/* 逆轨 COUNTERORBIT — 启动与主循环
 * 状态机：title（标题 + AI 演示）→ levels（选关）→ playing ⇄ paused → result → levels / title
 * 模拟固定 120Hz 步进，渲染跟随显示器刷新率，两者解耦。 */
(function (CO) {
  'use strict';

  const STEP = 1 / 120;
  const A = CO.Audio, I = CO.Input, UI = CO.UI;
  const canvas = document.getElementById('game');
  const R = CO.createRenderer(canvas);

  const SAVE_KEY = 'counterorbit.save.v2';
  const OLD_KEY = 'counterorbit.save.v1';   // 旧版（波次制）存档，读取时合并
  const SHOT = location.hash === '#shot';   // 截图工具模式（tools/shot.js）
  const MAX_STARS = CO.LEVELS.length * 3;
  const AMBER = '#f0b45a';

  const ACH = {
    firstReverse: '初次逆轨',
    combo20: '连击 20',
    mult5: '满倍率',
    overdrive: '过载启动',
    kill10: '碎雷者',
    graze20: '贴脸飞行',
    cleanWave: '无伤过关',
    tier3: '三星达成',
    chapter2: '进入碎石带',
    chapter3: '进入脉冲星域',
    clear: '奇点',
    allStars: '满星',
    endless5: '无尽五波',
    score50k: '五万俱乐部',
  };

  const DEFAULTS = {
    v: 2, ts: 0,
    levels: {},                                  // 关卡 id → { stars, best }
    endless: { wave: 0, score: 0 },
    best: { score: 0, wave: 0, combo: 0 },       // 全局最高分 / 最长连击；wave 为旧版遗留的最远波次
    totals: { runs: 0, shards: 0 },
    ach: {},
    settings: { master: 0.8, music: 0.5, sfx: 0.8, shake: true, flash: true, calm: false },
    seenHow: false,
    dismissed: '',                                // 已点「稍后」的新版本号
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /* 合并两份存档：进度取大值，设置取时间较新的一份 */
  function mergeSave(base, inc) {
    if (!inc || typeof inc !== 'object') return base;
    const out = clone(base);
    const newer = (inc.ts || 0) > (base.ts || 0) ? inc : base;
    if (newer.settings) out.settings = Object.assign({}, out.settings, newer.settings);
    out.seenHow = !!newer.seenHow;
    out.dismissed = newer.dismissed || '';
    out.ts = Math.max(base.ts || 0, inc.ts || 0);
    for (const k of ['score', 'wave', 'combo']) out.best[k] = Math.max(out.best[k] || 0, (inc.best && inc.best[k]) || 0);
    for (const k of ['runs', 'shards']) out.totals[k] = Math.max(out.totals[k] || 0, (inc.totals && inc.totals[k]) || 0);
    if (inc.endless) {
      out.endless.wave = Math.max(out.endless.wave, inc.endless.wave || 0);
      out.endless.score = Math.max(out.endless.score, inc.endless.score || 0);
    }
    if (inc.levels) {
      for (const id in inc.levels) {
        const a = out.levels[id] || { stars: 0, best: 0 }, b = inc.levels[id] || {};
        out.levels[id] = { stars: Math.max(a.stars || 0, b.stars || 0), best: Math.max(a.best || 0, b.best || 0) };
      }
    }
    if (inc.ach) out.ach = Object.assign({}, out.ach, inc.ach);
    return out;
  }

  let save = clone(DEFAULTS);
  let state = 'title';           // title | levels | playing | paused | result
  let sim = null, botMem = {};
  let cur = null;                 // 当前这一局：{ mode, tier, levelId, level, chapter }
  const sel = { chapter: 0, level: 0, tier: 1 }; // 选关界面的游标
  let acc = 0, last = 0, hitStop = 0, endDelay = 0;
  let prevScreen = 'title';
  let resetArmedAt = 0;
  let shotFreeze = false;
  let hint = null;                // 第一关的分阶段操作提示
  let upd = null;                 // 最近一次检查到的新版本

  /* ---------- 存档与成就 ---------- */

  function persist() {
    save.ts = Date.now();
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* 隐私模式等 */ }
    if (window.co && window.co.writeSave) {
      try {
        const p = window.co.writeSave(save);
        if (p && p.catch) p.catch(function () {});
      } catch (e) { /* 忽略 */ }
    }
  }

  function applySettings() {
    A.setVolume('master', save.settings.master);
    A.setVolume('music', save.settings.music);
    A.setVolume('sfx', save.settings.sfx);
    R.shake = !!save.settings.shake;
    R.flash = !!save.settings.flash;
    UI.calm = !!save.settings.calm;
    document.body.classList.toggle('calm', UI.calm);
  }

  function unlock(id) {
    if (!ACH[id] || save.ach[id]) return;
    save.ach[id] = Date.now();
    persist();
    UI.toast('成就解锁', ACH[id]);
    A.play('ach');
    if (window.co && window.co.steam && window.co.steam.unlock) {
      try {
        const p = window.co.steam.unlock(id);
        if (p && p.catch) p.catch(function () {});
      } catch (e) { /* 未接入 Steam 时忽略 */ }
    }
  }

  /* ---------- 进度 ---------- */

  function lv(id) { return save.levels[id] || { stars: 0, best: 0 }; }
  function isUnlocked(index) { return index === 0 || lv(CO.LEVELS[index - 1].id).stars >= 1; }
  function totalStars() {
    let n = 0;
    for (let i = 0; i < CO.LEVELS.length; i++) n += lv(CO.LEVELS[i].id).stars;
    return n;
  }
  function nextLevelIndex() { // 第一个还没通关的关卡；全部通关则返回关卡总数
    for (let i = 0; i < CO.LEVELS.length; i++) if (lv(CO.LEVELS[i].id).stars < 1) return i;
    return CO.LEVELS.length;
  }
  function chapterTheme(ci) { return CO.CHAPTERS[ci] ? CO.CHAPTERS[ci].theme : CO.ENDLESS.theme; }

  /* 选关界面的数据模型 */
  function model() {
    const chapters = CO.CHAPTERS.map(function (c, ci) {
      const levels = c.levels.map(function (l, li) {
        const g = CO.LEVELS.find(function (x) { return x.chapter === ci && x.index === li; });
        const p = lv(g.id);
        return { id: g.id, no: pad2(li + 1), name: l.name, spec: l, stars: p.stars, best: p.best, unlocked: isUnlocked(g.global) };
      });
      return { no: c.no, name: c.name, blurb: c.blurb, unlocked: levels[0].unlocked, endless: false, levels: levels };
    });
    chapters.push({
      no: CO.ENDLESS.no, name: CO.ENDLESS.name, tab: '无尽', blurb: CO.ENDLESS.blurb,
      unlocked: isUnlocked(CO.LEVELS.length), endless: true, levels: [],
    });
    const ch = chapters[sel.chapter];
    return { chapters: chapters, sel: sel, stars: ch.endless ? 0 : ch.levels[sel.level].stars, endless: save.endless, swap: false };
  }

  function refreshLevels(swap) {
    const m = model();
    m.swap = !!swap;
    UI.renderLevels(m);
  }

  /* 默认选中「下一颗还没拿到的星」对应的速度档：引导玩家逐档挑战 */
  function autoTier() {
    const ch = model().chapters[sel.chapter];
    if (!ch.endless) sel.tier = Math.min(3, ch.levels[sel.level].stars + 1);
  }

  /* ---------- 流程 ---------- */

  function startAttract() {
    sim = CO.createSim((Math.random() * 0x7fffffff) | 0, { mode: 'endless', tier: 2 });
    botMem = {};
    R.reset();
    R.hud = false;
    R.offsetX = 250; // 演示挪到右侧，左边留给标题菜单
    R.theme = 'orbit';
    acc = 0;
  }

  function toTitle() {
    state = 'title';
    I.enabled = false;
    startAttract();
    A.setIntensity(0);
    UI.setBest(save.best, totalStars(), MAX_STARS);
    UI.show('title');
  }

  function openLevels(ci, li) {
    if (ci != null) sel.chapter = ci;
    if (li != null) sel.level = li;
    if (!model().chapters[sel.chapter].unlocked) { sel.chapter = 0; sel.level = 0; }
    const ch = model().chapters[sel.chapter];
    if (!ch.endless && sel.level >= ch.levels.length) sel.level = 0;
    autoTier();
    state = 'levels';
    I.enabled = false;
    sim = null; // 选关界面不跑对局，背景只画当前章节的星图
    R.reset();
    R.hud = false;
    R.offsetX = 0;
    R.theme = chapterTheme(sel.chapter);
    A.setIntensity(0);
    UI.setBest(save.best, totalStars(), MAX_STARS);
    refreshLevels(true);
    UI.show('levels');
  }

  function onSelect(o) {
    if (o.chapter != null && o.chapter !== sel.chapter) {
      if (!model().chapters[o.chapter].unlocked) return;
      sel.chapter = o.chapter; sel.level = 0;
      R.theme = chapterTheme(sel.chapter);
      autoTier();
      refreshLevels(true);
      return;
    }
    if (o.levelId) {
      const g = CO.findLevel(o.levelId);
      if (!g || !isUnlocked(g.global)) return;
      const changed = g.chapter !== sel.chapter || g.index !== sel.level;
      sel.chapter = g.chapter; sel.level = g.index;
      R.theme = chapterTheme(sel.chapter);
      autoTier();
      refreshLevels(changed);
      if (o.start) startSelected();
      return;
    }
    if (o.tier) {
      sel.tier = o.tier;
      refreshLevels(false);
    }
  }

  function switchChapter(d) {
    const m = model();
    let c = sel.chapter + d;
    while (c >= 0 && c < m.chapters.length && !m.chapters[c].unlocked) c += d;
    if (c >= 0 && c < m.chapters.length) onSelect({ chapter: c });
  }

  function onLevelKey(e) {
    const ch = model().chapters[sel.chapter];
    let handled = true;
    switch (e.code) {
      case 'ArrowUp': case 'KeyW':
        if (!ch.endless && sel.level > 0) { sel.level--; autoTier(); refreshLevels(true); }
        break;
      case 'ArrowDown': case 'KeyS':
        if (!ch.endless && sel.level < ch.levels.length - 1) { sel.level++; autoTier(); refreshLevels(true); }
        break;
      case 'ArrowLeft': case 'KeyA': sel.tier = Math.max(1, sel.tier - 1); refreshLevels(false); break;
      case 'ArrowRight': case 'KeyD': sel.tier = Math.min(3, sel.tier + 1); refreshLevels(false); break;
      case 'KeyQ': case 'BracketLeft': switchChapter(-1); break;
      case 'KeyE': case 'BracketRight': case 'Tab': switchChapter(1); break;
      case 'Enter': case 'NumpadEnter': case 'Space': startSelected(); break;
      case 'Escape': toTitle(); break;
      default: handled = false;
    }
    if (handled) e.preventDefault();
  }

  function startSelected() {
    const ch = model().chapters[sel.chapter];
    if (!ch.unlocked) return;
    if (ch.endless) {
      startGame({ mode: 'endless', tier: sel.tier });
    } else {
      const l = ch.levels[sel.level];
      if (l.unlocked) startGame({ mode: 'level', tier: sel.tier, levelId: l.id });
    }
  }

  function startGame(o) {
    const g = o.mode === 'level' ? CO.findLevel(o.levelId) : null;
    const chapter = g ? CO.CHAPTERS[g.chapter] : CO.ENDLESS;
    cur = { mode: o.mode, tier: o.tier, levelId: g ? g.id : null, level: g, chapter: chapter };
    sim = CO.createSim(((Date.now() & 0x7fffffff) ^ ((Math.random() * 0x7fffffff) | 0)) >>> 0,
      { mode: o.mode, tier: o.tier, level: g ? g.spec : null, levelId: g ? g.id : null });
    botMem = {};
    R.reset();
    R.hud = true;
    R.offsetX = 0;
    R.theme = chapter.theme;
    R.tier = o.tier;
    R.best = g ? lv(g.id).best : save.endless.score;
    R.label = g ? chapter.no + ' ' + chapter.name + '　·　' + pad2(g.index + 1) + ' ' + g.name : '无尽深渊';
    R.hint = '';
    acc = 0; hitStop = 0; endDelay = 0;
    hint = g && g.id === 'orbit-1' ? { stage: 0, t: 0, reversed: false, hopped: false, od: false } : null;
    state = 'playing';
    I.queue.length = 0; I.enabled = true;
    UI.show(null);
    A.play('uiStart');
    A.setIntensity(0.5);
    save.totals.runs++;
    if (g) R.setBanner(g.name, g.spec.note || '收集 ' + g.spec.goal + ' 枚星屑', AMBER);
    else R.setBanner('无尽深渊', '波次不断叠加', AMBER);
  }

  function pause() {
    if (state !== 'playing') return;
    state = 'paused';
    I.enabled = false;
    A.setIntensity(0.15);
    UI.show('pause');
  }

  function resume() {
    if (state !== 'paused') return;
    state = 'playing';
    I.queue.length = 0; I.enabled = true;
    A.setIntensity(sim.od > 0 ? 1 : 0.5);
    UI.show(null);
  }

  /* 结算：写进度、发成就、决定主按钮指向哪里 */
  function finish(cleared) {
    const g = cur.level, s = sim.score;
    let newBest = false, stars = 0;
    if (g) {
      const p = lv(g.id);
      const np = { stars: p.stars, best: Math.max(p.best, s) };
      if (s > p.best && p.best > 0) newBest = true;
      if (cleared) {
        stars = cur.tier;
        if (stars > np.stars) np.stars = stars;
      }
      save.levels[g.id] = np;
      if (cleared) {
        if (!sim.waveHit) unlock('cleanWave');
        if (cur.tier === 3) unlock('tier3');
        if (g.id === 'orbit-5') unlock('chapter2');
        if (g.id === 'belt-5') unlock('chapter3');
        if (g.global === CO.LEVELS.length - 1) unlock('clear');
        if (totalStars() === MAX_STARS) unlock('allStars');
      }
    } else {
      const e = save.endless;
      if (s > e.score && e.score > 0) newBest = true;
      e.score = Math.max(e.score, s);
      e.wave = Math.max(e.wave, sim.wave);
      save.best.wave = Math.max(save.best.wave, sim.wave);
      if (sim.wave >= 5) unlock('endless5');
    }
    save.best.score = Math.max(save.best.score, s);
    save.best.combo = Math.max(save.best.combo, sim.maxCombo);
    save.totals.shards += sim.pickups;
    persist();

    let nextAct = 'retry', nextLabel = '再试一次';
    if (cleared && g) {
      if (g.global + 1 < CO.LEVELS.length) { nextAct = 'next'; nextLabel = '下一关'; }
      else { nextAct = 'endless'; nextLabel = '无尽深渊'; }
    }
    const eyebrow = g
      ? cur.chapter.no + ' ' + cur.chapter.name + '　·　' + pad2(g.index + 1) + ' ' + g.name + '　·　' + CO.TIERS[cur.tier - 1].name + '速'
      : '无尽深渊　·　第 ' + sim.wave + ' 波';
    state = 'result';
    I.enabled = false;
    R.hint = '';
    A.setIntensity(0);
    UI.showResult({
      eyebrow: eyebrow, cleared: cleared, stars: stars, newBest: newBest, score: s,
      pickups: sim.pickups, maxCombo: sim.maxCombo, grazes: sim.grazes, kills: sim.kills, sec: sim.t,
      best: g ? lv(g.id).best : save.endless.score, nextAct: nextAct, nextLabel: nextLabel,
    });
    UI.show('result');
  }

  /* ---------- 事件 → 音效 / 成就 ---------- */

  function onSimEvent(e) {
    switch (e.type) {
      case 'pickup':
        if (e.kind === 'shield') A.play('shield');
        else A.play('pickup', { combo: e.combo });
        if (e.combo === 20) unlock('combo20');
        if (e.combo >= 41) unlock('mult5');
        break;
      case 'reverse': A.play('reverse'); unlock('firstReverse'); if (hint) hint.reversed = true; break;
      case 'hop': A.play(e.dir > 0 ? 'hopOut' : 'hopIn'); if (hint) hint.hopped = true; break;
      case 'bump': A.play('bump'); break;
      case 'hit': A.play('hit'); hitStop = 0.09; break;
      case 'graze': A.play('graze'); break;
      case 'kill': A.play('kill'); break;
      case 'comboBreak': A.play('comboBreak'); break;
      case 'odStart': A.play('odStart'); A.setIntensity(1); unlock('overdrive'); if (hint) hint.od = true; break;
      case 'odEnd': A.play('odEnd'); A.setIntensity(0.5); break;
      case 'waveStart':
        A.play('waveStart');
        if (cur && !cur.level) {
          R.label = '无尽深渊　·　第 ' + e.wave + ' 波';
          R.setBanner('第 ' + e.wave + ' 波', '收集 ' + e.goal + ' 枚星屑', AMBER);
        }
        break;
      case 'waveClear': A.play('waveClear'); break;
      case 'levelClear': A.play('victory'); break;
      case 'sectorWarn': A.play('sectorWarn'); break;
      case 'sectorFire': A.play('sectorFire'); break;
      case 'debrisSpawn': A.play('debrisWarn'); break;
      case 'debrisFly': A.play('debrisFly'); break;
      case 'debrisImpact': A.play('thud'); break;
      case 'gameover': A.play('gameover'); break;
      default: break;
    }
  }

  function handleEvents(quiet) {
    const evs = sim.events;
    for (let i = 0; i < evs.length; i++) {
      R.onEvent(evs[i], sim);
      if (!quiet) onSimEvent(evs[i]);
    }
    evs.length = 0;
  }

  function checkCounters() {
    if (sim.kills >= 10) unlock('kill10');
    if (sim.grazes >= 20) unlock('graze20');
    if (sim.score >= 50000) unlock('score50k');
  }

  /* 第一关分阶段提示：逆轨 → 换轨 → 过载，做到了就切到下一条 */
  function updateHint(dt) {
    if (!hint) return;
    hint.t += dt;
    if (hint.stage === 0) {
      R.hint = '空格 / 左键　逆轨';
      if (hint.reversed || hint.t > 7) { hint.stage = 1; hint.t = 0; }
    } else if (hint.stage === 1) {
      R.hint = 'A 外圈　·　D 内圈';
      if (hint.hopped || hint.t > 9) { hint.stage = 2; hint.t = 0; }
    } else if (hint.stage === 2) {
      R.hint = sim.gauge >= 1 && !hint.od ? '能量满了　Shift / 右键 启动过载' : '';
      if (hint.od || hint.t > 40) { hint.stage = 3; R.hint = ''; }
    }
  }

  /* ---------- 主循环 ---------- */

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    I.pollGamepad();
    const acts = I.drain();
    if (state !== 'playing') { // 菜单里：把手柄动作转给菜单导航
      for (let i = 0; i < acts.length; i++) if (acts[i] !== 'pause') UI.nav(acts[i]);
    }

    if (!shotFreeze) {
      if (state === 'playing') {        for (let i = 0; i < acts.length; i++) {
          const a = acts[i];
          if (a === 'pause') { pause(); break; }
          if (a === 'reverse') sim.reverse();
          else if (a === 'out') sim.hop(1);
          else if (a === 'in') sim.hop(-1);
          else if (a === 'overdrive') sim.overdrive();
        }
        if (state === 'playing') {
          if (hitStop > 0) hitStop -= dt; // 受伤瞬间的顿帧
          else {
            acc += dt;
            let guard = 0;
            while (acc >= STEP && guard++ < 12) {
              sim.update(STEP);
              acc -= STEP;
              if (sim.await) break;
            }
            if (acc > STEP * 12) acc = 0;
          }
          handleEvents(false);
          checkCounters();
          updateHint(dt);
          if (sim.await === 'clear') { endDelay += dt; if (endDelay > 1.1) finish(true); }
          else if (sim.await === 'gameover') { endDelay += dt; if (endDelay > 0.9) finish(false); }
        }
      } else if (state === 'title') {
        acc += dt;
        let guard = 0;
        while (acc >= STEP && guard++ < 12) {
          CO.botStep(sim, STEP, botMem, CO.BOT_PROFILES.ace);
          sim.update(STEP);
          acc -= STEP;
          if (sim.await) break;
        }
        if (acc > STEP * 12) acc = 0;
        handleEvents(true); // 演示：有画面反馈，没声音
        if (sim.await) startAttract();
      }
      R.tick(dt);
    }

    R.draw(sim, now / 1000);
    requestAnimationFrame(frame);
  }

  /* ---------- 更新检查（自己分发时用；更新源在 app/main.js 的 UPDATE_FEED 配置） ---------- */

  function isNewer(a, b) {
    const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) {
      const x = pa[i] || 0, y = pb[i] || 0;
      if (x !== y) return x > y;
    }
    return false;
  }

  function checkUpdate(manual) {
    if (!window.co || !window.co.checkUpdate) return;
    window.co.checkUpdate().then(function (r) {
      if (!r || !r.ok) {
        if (manual) UI.toast('检查更新', r && r.reason === 'disabled' ? '未配置更新源' : '检查失败，稍后再试');
        return;
      }
      if (!isNewer(r.latest, r.current) || !/^https:\/\//i.test(r.url)) {
        if (manual) UI.toast('检查更新', '已是最新版本 ' + r.current);
        return;
      }
      upd = r;
      if (!manual && save.dismissed === r.latest) return;   // 这个版本玩家已经点过「稍后」
      if (state === 'playing' || state === 'paused') return; // 不打断对局
      prevScreen = UI.current || 'title';
      UI.showUpdate(r);
      UI.show('update');
    }).catch(function () { if (manual) UI.toast('检查更新', '检查失败，稍后再试'); });
  }

  function dismissUpdate() {
    if (upd) { save.dismissed = upd.latest; persist(); }
    UI.show(prevScreen || 'title');
  }

  /* ---------- 菜单回调 ---------- */

  function onAction(act, el) {
    A.resume();
    A.play(act === 'back' || act === 'title' ? 'uiBack' : 'ui');
    switch (act) {
      case 'play': { // 打开选关，游标停在第一个还没通关的关卡
        const i = nextLevelIndex();
        if (i < CO.LEVELS.length) openLevels(CO.LEVELS[i].chapter, CO.LEVELS[i].index);
        else openLevels(CO.CHAPTERS.length, 0);
        break;
      }
      case 'how':
      case 'settings':
        prevScreen = UI.current || 'title';
        UI.show(act);
        break;
      case 'back': UI.show(prevScreen || 'title'); break;
      case 'start-level': startSelected(); break;
      case 'resume': resume(); break;
      case 'title': toTitle(); break;
      case 'levels':
        if (cur && cur.level) openLevels(cur.level.chapter, cur.level.index);
        else openLevels(CO.CHAPTERS.length, 0);
        break;
      case 'retry': if (cur) startGame({ mode: cur.mode, tier: cur.tier, levelId: cur.levelId }); break;
      case 'next': {
        const n = cur && cur.level ? CO.LEVELS[cur.level.global + 1] : null;
        if (n) startGame({ mode: 'level', tier: cur.tier, levelId: n.id });
        break;
      }
      case 'endless': if (cur) startGame({ mode: 'endless', tier: cur.tier }); break;
      case 'quit': if (window.co && window.co.quit) window.co.quit(); break;
      case 'fullscreen':
        if (window.co && window.co.setFullscreen) window.co.setFullscreen(!window.co.isFullscreen());
        break;
      case 'reset': {
        const now = Date.now();
        if (now - resetArmedAt < 4000) {
          const keep = clone(save.settings);
          save = clone(DEFAULTS);
          save.settings = keep;
          resetArmedAt = 0;
          UI.setResetLabel(false);
          UI.setBest(save.best, 0, MAX_STARS);
          persist();
          UI.toast('存档已重置', '星级、最高分与成就已清空');
        } else {
          resetArmedAt = now;
          UI.setResetLabel(true);
          setTimeout(function () { if (Date.now() - resetArmedAt >= 3900) { resetArmedAt = 0; UI.setResetLabel(false); } }, 4000);
        }
        break;
      }
      case 'check-update': checkUpdate(true); break;
      case 'update-download':
        if (upd && window.co && window.co.openExternal) window.co.openExternal(upd.url);
        dismissUpdate();
        break;
      case 'update-later': dismissUpdate(); break;
      default: break;
    }
    void el;
  }

  function onSetting(key, value) {
    save.settings[key] = value;
    applySettings();
    UI.setOut(key, value);
    persist();
  }

  function onEscape(screen) {
    if (screen === 'how' || screen === 'settings') { A.play('uiBack'); UI.show(prevScreen || 'title'); }
    else if (screen === 'pause') { A.play('uiBack'); resume(); }
    else if (screen === 'result') onAction('levels');
    else if (screen === 'update') dismissUpdate();
  }

  /* ---------- 启动 ---------- */

  async function boot() {
    R.resize();
    window.addEventListener('resize', R.resize);

    let local = null, old = null, file = null;
    try { local = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) { /* 损坏的存档按没有处理 */ }
    try { old = JSON.parse(localStorage.getItem(OLD_KEY) || 'null'); } catch (e) { /* 同上 */ }
    if (window.co && window.co.loadSave) { try { file = await window.co.loadSave(); } catch (e) { /* 忽略 */ } }
    save = mergeSave(mergeSave(mergeSave(clone(DEFAULTS), old), local), file);
    applySettings();

    I.init(canvas);
    I.onAny = function () { A.resume(); };
    UI.init({ onAction: onAction, onSetting: onSetting, onEscape: onEscape, onSelect: onSelect, onLevelKey: onLevelKey });
    UI.setSettings(save.settings);
    if (window.co && window.co.version) {
      window.co.version().then(UI.setVersion).catch(function () {});
      window.co.updateEnabled().then(function (on) {
        UI.setUpdateEnabled(!!on);
        if (on && !SHOT) setTimeout(function () { checkUpdate(false); }, 2500); // 启动两秒后静默检查一次
      }).catch(function () {});
    }

    if (!SHOT) {
      window.addEventListener('blur', function () { if (state === 'playing') pause(); });
      document.addEventListener('visibilitychange', function () { if (document.hidden && state === 'playing') pause(); });
    }

    toTitle();
    if (!save.seenHow && !SHOT) { // 第一次进来先看操作说明
      save.seenHow = true;
      prevScreen = 'title';
      UI.show('how');
      persist();
    }

    last = performance.now();
    requestAnimationFrame(frame);
  }

  /* 截图工具接口：摆好指定画面后冻结主循环，等一帧再返回 */
  if (SHOT) {
    window.__shot = function (o) {
      return new Promise(function (resolve) {
        shotFreeze = true;
        const run = function (secs) {
          for (let i = 0; i < secs * 120 && sim && !sim.await; i++) {
            CO.botStep(sim, STEP, botMem, CO.BOT_PROFILES.ace);
            sim.update(STEP);
            handleEvents(true);
            updateHint(STEP);
            R.tick(STEP);
          }
        };
        if (o.progress) { // 截图用的假进度：前两关三星、碎石带已解锁
          save.levels = {
            'orbit-1': { stars: 3, best: 1840 }, 'orbit-2': { stars: 3, best: 2310 }, 'orbit-3': { stars: 2, best: 2120 },
            'orbit-4': { stars: 1, best: 1760 }, 'orbit-5': { stars: 1, best: 2050 }, 'belt-1': { stars: 2, best: 3180 },
            'belt-2': { stars: 1, best: 2890 },
          };
          save.endless = { wave: 4, score: 5230 };
          save.best.score = 3180;
        }
        if (o.screen === 'title') { toTitle(); run(4); }
        else if (o.screen === 'levels') {
          toTitle(); openLevels(o.chapter || 0, o.level || 0);
          if (o.tier) { sel.tier = o.tier; refreshLevels(false); }
        }
        else if (o.screen === 'how' || o.screen === 'settings') { toTitle(); UI.show(o.screen); }
        else if (o.screen === 'endless') { startGame({ mode: 'endless', tier: o.tier || 2 }); run(o.seconds || 20); }
        else {
          startGame({ mode: 'level', tier: o.tier || 2, levelId: o.levelId || 'orbit-1' });
          run(o.seconds || 6);
          if (o.od) { sim.gauge = 1; sim.overdrive(); run(1.2); }
          if (o.screen === 'pause') pause();
          else if (o.screen === 'result') { sim.debugClear(); handleEvents(true); finish(true); }
          else if (o.screen === 'result-fail') {
            sim.player.shields = 0; sim.await = 'gameover';
            sim.events.push({ type: 'gameover', score: sim.score });
            handleEvents(true); finish(false);
          }
        }
        R.draw(sim, performance.now() / 1000);
        const info = { px: sim ? sim.player.x + R.offsetX : 640, py: sim ? sim.player.y : 360 };
        requestAnimationFrame(function () { R.draw(sim, performance.now() / 1000); resolve(info); });
      });
    };
  }

  boot();
})(globalThis.CO = globalThis.CO || {});
