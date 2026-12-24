/* 逆轨 COUNTERORBIT — 全局配置
 * 数值、速度档位、章节与关卡表都在这里；改平衡只改这一个文件。
 * 单位：像素 / 秒 / 弧度。 */
(function (CO) {
  'use strict';

  CO.TAU = Math.PI * 2;

  CO.CFG = {
    W: 1280, H: 720,            // 逻辑分辨率（16:9，随窗口等比缩放）
    CX: 640, CY: 360,           // 星体中心

    RINGS: [122, 186, 250],     // 三条轨道半径：内 → 外
    RING_OMEGA: [1.85, 1.55, 1.30], // 基础角速度（内快外慢）。比早期版本慢约 20%，开局更从容
    PLANET_R: 56,

    PLAYER_R: 11,
    HOP_TIME: 0.16,             // 换轨补间时长
    REVERSE_LOCK: 0.10,         // 逆轨最小间隔，防止连点抖动
    INVULN_TIME: 1.4,           // 受伤后无敌时间
    MAX_SHIELDS: 3,

    PICKUP_DIST: 27,            // 拾取判定半径
    HIT_DIST: 24,               // 撞障碍判定半径
    GRAZE_DIST: 46,             // 擦弹判定半径

    COMBO_WINDOW: 3.2,          // 连击断档时间
    COMBO_STEP: 0.1,            // 每连击 +0.1 倍率
    COMBO_MAX: 5,               // 倍率上限 ×5
    SHARD_SCORE: 10,
    GRAZE_SCORE: 15,
    KILL_SCORE: 50,
    SHIELD_BONUS: 100,          // 护盾满时拾取护盾电池的得分

    GAUGE_PER_SHARD: 0.085,     // 每枚星屑充能
    GAUGE_PER_GRAZE: 0.03,
    OVERDRIVE_TIME: 6,
    OVERDRIVE_SPEED: 1.25,
    OVERDRIVE_MAGNET: 96,       // 过载磁吸半径

    LEVEL_INTRO: 1.6,           // 开局缓冲：横幅亮起、星屑还没刷出来
    INTERMISSION: 2.2,          // 无尽模式波间喘息
    ARM_TIME: 0.8,              // 新障碍出现到生效的预警
    SHARD_TTL: 14,              // 星屑存在时间
  };

  /* 速度档位：1 / 2 / 3 星 = 慢 / 中 / 快。
   * mul = 轨道角速度倍率；score = 得分倍率。用最快档通关即得三星。 */
  CO.TIERS = [
    { id: 1, name: '慢', mul: 0.85, score: 1.0 },
    { id: 2, name: '中', mul: 1.00, score: 1.5 },
    { id: 3, name: '快', mul: 1.20, score: 2.0 },
  ];

  /* 扫荡光束（第三幕）：覆盖相邻两条轨道的径向光束，绕星球缓慢旋转。
   * half = 光束半宽；speed[n-1] = 一关有 n 束光束时整组共用的角速度（整组必须同向同速，
   * 否则相邻 span 的两束会周期性对齐并封死全部三条轨道，见 sim.js placeBeams）。 */
  CO.BEAM = { half: 5, speed: [0.55, 0.75, 0.95] };

  /* 章节与关卡。字段：goal 目标星屑数；mines 静止雷；drifts 游走雷；sectors 脉冲扇区；
   * beams 扫荡光束；debris 陨石间隔秒数（0 = 不出现）；note 新机制提示。 */
  CO.CHAPTERS = [
    {
      id: 'orbit', no: '01', name: '近地轨道', en: 'NEAR ORBIT', theme: 'orbit', speedMul: 1.0,
      blurb: '一切从家门口开始。先把逆轨和换轨练成肌肉记忆。',
      levels: [
        { name: '启程', goal: 6, mines: 2 },
        { name: '转向', goal: 8, mines: 3 },
        { name: '游走', goal: 9, mines: 3, drifts: 1, note: '新机制 · 游走雷' },
        { name: '扇区', goal: 10, mines: 3, drifts: 2, sectors: 1, note: '新机制 · 脉冲扇区' },
        { name: '收官', goal: 12, mines: 5, drifts: 2, sectors: 1 },
      ],
    },
    {
      id: 'belt', no: '02', name: '碎石带', en: 'DEBRIS BELT', theme: 'belt', speedMul: 1.03,
      blurb: '陨石从外圈砸进来。盯着虚线，别站在它的落点上。',
      levels: [
        { name: '落石', goal: 10, mines: 4, drifts: 2, debris: 3.6, note: '新机制 · 陨石' },
        { name: '穿行', goal: 12, mines: 5, drifts: 3, debris: 3.2 },
        { name: '夹缝', goal: 13, mines: 5, drifts: 3, sectors: 1, debris: 2.8 },
        { name: '密集', goal: 14, mines: 6, drifts: 4, sectors: 1, debris: 2.6 },
        { name: '风暴', goal: 16, mines: 7, drifts: 4, sectors: 2, debris: 2.4 },
      ],
    },
    {
      id: 'pulsar', no: '03', name: '脉冲星域', en: 'PULSAR FIELD', theme: 'pulsar', speedMul: 1.06,
      blurb: '扫荡光束绕着脉冲星缓慢旋转，它盖住两条轨道——躲到第三条上去。',
      levels: [
        { name: '光束', goal: 12, mines: 4, drifts: 2, sectors: 2, beams: 1, note: '新机制 · 扫荡光束' },
        { name: '交叠', goal: 14, mines: 5, drifts: 3, sectors: 2, beams: 1, debris: 3.4 },
        { name: '双扫', goal: 15, mines: 5, drifts: 3, sectors: 3, beams: 2 },
        { name: '共振', goal: 16, mines: 6, drifts: 4, sectors: 3, beams: 2, debris: 3.0 },
        { name: '奇点', goal: 18, mines: 7, drifts: 4, sectors: 3, beams: 3, debris: 2.6 },
      ],
    },
  ];

  CO.ENDLESS = {
    id: 'endless', no: '∞', name: '无尽深渊', en: 'ENDLESS', theme: 'void',
    blurb: '没有终点，波次不断叠加。看你能撑到第几波。',
  };

  /* 展平后的关卡表：[{ id, chapter, index, global, name, spec }] */
  CO.LEVELS = (function () {
    const out = [];
    CO.CHAPTERS.forEach(function (c, ci) {
      c.levels.forEach(function (l, li) {
        out.push({ id: c.id + '-' + (li + 1), chapter: ci, index: li, global: out.length, name: l.name, spec: l });
      });
    });
    return out;
  })();

  CO.findLevel = function (id) {
    for (let i = 0; i < CO.LEVELS.length; i++) if (CO.LEVELS[i].id === id) return CO.LEVELS[i];
    return null;
  };

  /* 无尽模式第 n 波的生成参数（难度线性外推） */
  CO.waveSpec = function (n) {
    return {
      goal: Math.round(6 + n * 2),
      mines: Math.min(2 + Math.floor(n * 0.8), 9),
      drifts: n >= 2 ? Math.min(n - 1, 5) : 0,
      sectors: n >= 3 ? Math.min(1 + Math.floor((n - 3) / 2), 3) : 0,
      beams: n >= 6 ? Math.min(1 + Math.floor((n - 6) / 3), 3) : 0,
      debris: n >= 5 ? Math.max(2.4, 6.2 - n * 0.35) : 0,
      speedMul: Math.min(1 + 0.02 * (n - 1), 1.3),
    };
  };
})(globalThis.CO = globalThis.CO || {});
