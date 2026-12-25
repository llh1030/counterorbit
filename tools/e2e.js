'use strict';
/* 端到端自检：用「真实主进程」（app/main.js）启动游戏，检查
 *   ① 窗口与页面加载正常；② 预加载桥与存档 IPC 可用（写入 → 读回 → 落盘）；
 *   ③ 首次引导、选关、速度档切换、键盘操作、暂停/继续都能驱动游戏；④ 全程无脚本错误。
 * 存档写在临时目录，不会碰你真实的存档。
 * 用法：npm run e2e */

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const userData = path.join(app.getPath('temp'), 'counterorbit-e2e-' + process.pid);
app.setPath('userData', userData); // 隔离测试存档

require('../app/main.js'); // 真实主进程：窗口 + 存档 IPC + 全屏

const errors = [];
let failed = 0;
function check(name, ok, detail) {
  if (!ok) failed++;
  console.log((ok ? '✔ ' : '✘ ') + name + (detail ? ' — ' + detail : ''));
}

function watchConsole(win) {
  win.webContents.on('console-message', function (e, a, b) {
    const lv = typeof a === 'object' && a ? a.level : a;
    const msg = typeof a === 'object' && a ? a.message : b;
    if (lv >= 3) errors.push(msg); // error 级别
  });
}

const PAGE_SCRIPT = `(async () => {
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const open = () => [...document.querySelectorAll('.screen.on')].map(s => s.dataset.screen);
  const fire = (code) => window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
  const out = { hasBridge: !!window.co, title: document.title, first: open() };
  const howBack = document.querySelector('.screen[data-screen="how"] [data-act="back"]');
  if (howBack && howBack.closest('.screen.on')) { howBack.click(); await wait(150); }
  out.afterBack = open();
  document.querySelector('[data-act="play"]').click();
  await wait(400);
  out.afterPlay = open();
  out.levelCount = document.querySelectorAll('#level-list .lv-item').length;
  out.tabs = document.querySelectorAll('#chapter-tabs .tab').length;
  out.tierBefore = (document.querySelector('.tier.on') || {}).dataset ? document.querySelector('.tier.on').dataset.tier : null;
  fire('ArrowRight'); await wait(120);
  out.tierAfter = document.querySelector('.tier.on') ? document.querySelector('.tier.on').dataset.tier : null;
  fire('Enter'); await wait(600);
  out.afterStart = open();
  fire('Space'); await wait(80);
  fire('KeyA'); await wait(80);
  fire('KeyD'); await wait(80);
  fire('ShiftLeft'); await wait(80);
  fire('Escape'); await wait(250);
  out.afterEsc = open();
  document.querySelector('.screen[data-screen="pause"] [data-act="resume"]').click();
  await wait(250);
  out.afterResume = open();
  const probe = { v: 2, ts: Date.now(), probe: true, levels: { 'orbit-1': { stars: 2, best: 7 } }, endless: { wave: 0, score: 0 }, best: {}, totals: {}, ach: {}, settings: {} };
  out.wrote = await window.co.writeSave(probe);
  const back = await window.co.loadSave();
  out.roundTrip = !!(back && back.probe === true && back.levels && back.levels['orbit-1'].stars === 2);
  out.fullscreen = typeof window.co.isFullscreen() === 'boolean';
  const c = document.getElementById('game');
  out.canvas = c.width + 'x' + c.height;
  out.version = document.getElementById('app-version').textContent;
  // 更新源：按「是否配置了 UPDATE_FEED」自适应，两种状态都要自洽
  out.updateEnabled = await window.co.updateEnabled();
  out.updateBtnHidden = document.getElementById('btn-update').classList.contains('gone');
  out.updateScreens = document.querySelectorAll('.screen[data-screen="update"]').length;
  try { out.updateCheck = await window.co.checkUpdate(); } catch (e) { out.updateCheck = { ok: false, reason: 'throw: ' + e }; }
  return out;
})()`;

app.whenReady().then(async function () {
  try {
    await new Promise(function (r) { setTimeout(r, 2000); });
    const win = BrowserWindow.getAllWindows()[0];
    check('主窗口已创建', !!win);
    if (!win) throw new Error('没有窗口');
    watchConsole(win);

    const out = await win.webContents.executeJavaScript(PAGE_SCRIPT);
    check('页面标题', out.title.indexOf('逆轨') >= 0, out.title);
    check('预加载桥可用', out.hasBridge);
    check('首次进入先展示操作说明', out.first.indexOf('how') >= 0, out.first.join(','));
    check('返回后回到标题', out.afterBack.join(',') === 'title', out.afterBack.join(','));
    check('点击「开始」进入选关', out.afterPlay.join(',') === 'levels', out.afterPlay.join(','));
    check('第一章有 5 个关卡、3 幕 + 无尽共 4 个页签', out.levelCount === 5 && out.tabs === 4, out.levelCount + ' 关 / ' + out.tabs + ' 页签');
    check('方向键切换速度档', out.tierBefore === '1' && out.tierAfter === '2', out.tierBefore + ' → ' + out.tierAfter);
    check('回车开始对局', out.afterStart.length === 0, '可见界面数 ' + out.afterStart.length);
    check('Esc 暂停', out.afterEsc.join(',') === 'pause', out.afterEsc.join(','));
    check('继续后回到对局', out.afterResume.length === 0);
    check('存档 IPC 写入成功', out.wrote === true);
    check('存档 IPC 读回一致', out.roundTrip);
    check('全屏状态接口', out.fullscreen);
    check('画布尺寸', /^\d+x\d+$/.test(out.canvas), out.canvas);
    check('标题页显示版本号', /^\d+\.\d+\.\d+$/.test(out.version), out.version);
    // 更新源：按钮显隐必须与「是否配置了 UPDATE_FEED」一致
    check('「检查更新」按钮显隐与更新源配置一致',
      out.updateBtnHidden === !out.updateEnabled && out.updateScreens === 1,
      (out.updateEnabled ? '已配置 → 按钮可见' : '未配置 → 按钮隐藏'));
    if (out.updateEnabled) {
      // 不要求联网成功（发布 Release 前会是 404），只要求返回结构正确、失败时给出原因
      const r = out.updateCheck || {};
      const shapeOk = typeof r.ok === 'boolean' &&
        (r.ok ? (typeof r.latest === 'string' && /^https:\/\//i.test(r.url || '')) : typeof r.reason === 'string');
      check('更新检查返回结构正确', shapeOk,
        r.ok ? `远端 ${r.latest} / 当前 ${r.current}` : `未取得新版（${r.reason}）`);
    }
    check('存档文件已落盘', fs.existsSync(path.join(userData, 'save.json')), path.join(userData, 'save.json'));
    check('无脚本错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (err) {
    check('自检过程异常', false, String(err && err.stack || err));
  }
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
  console.log(failed ? '\n' + failed + ' 项未通过' : '\n端到端自检通过');
  app.exit(failed ? 1 : 0);
});
