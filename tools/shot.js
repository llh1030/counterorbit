'use strict';
/* 自动截图工具：真实启动游戏，摆出指定画面并截图。
 * 用途：① 验收画面；② 生成 Steam 商店页截图（输出到 shots/）。
 * 用法：npm run shot [名称过滤…]
 * 画面由渲染进程的 window.__shot() 接口摆好（见 src/game/main.js 的 SHOT 分支）。 */

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const OUT = path.join(__dirname, '..', 'shots');
const ROOT = path.join(__dirname, '..');

const SHOTS = [
  { name: '01-title', screen: 'title', progress: true },
  { name: '02-levels', screen: 'levels', chapter: 0, level: 2, tier: 2, progress: true },
  { name: '03-levels-belt', screen: 'levels', chapter: 1, level: 2, tier: 2, progress: true },
  { name: '04-howto', screen: 'how' },
  { name: '05-settings', screen: 'settings' },
  { name: '06-orbit-1', screen: 'play', levelId: 'orbit-1', tier: 1, seconds: 5 },
  { name: '07-belt-3', screen: 'play', levelId: 'belt-3', tier: 2, seconds: 8 },
  { name: '08-pulsar-3', screen: 'play', levelId: 'pulsar-3', tier: 3, seconds: 8, od: true },
  { name: '09-pause', screen: 'pause', levelId: 'pulsar-2', tier: 2, seconds: 6 },
  { name: '10-result', screen: 'result', levelId: 'orbit-3', tier: 3, seconds: 5, progress: true },
  { name: '11-result-fail', screen: 'result-fail', levelId: 'belt-2', tier: 2, seconds: 5 },
];

const only = process.argv.slice(2);

app.whenReady().then(async function () {
  fs.mkdirSync(OUT, { recursive: true });
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    show: true,
    backgroundColor: '#0a0d15',
    webPreferences: {
      preload: path.join(ROOT, 'app', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.webContents.on('console-message', function (e, a, b) {
    // 新版 Electron 把参数收拢成一个 details 对象，两种签名都兼容
    const lv = typeof a === 'object' && a ? a.level : a;
    const msg = typeof a === 'object' && a ? a.message : b;
    if (lv >= 2) console.log('[renderer]', msg);
  });
  await win.loadFile(path.join(ROOT, 'src', 'index.html'), { hash: 'shot' });
  await new Promise(function (r) { setTimeout(r, 500); });

  for (const s of SHOTS) {
    if (only.length && !only.some(function (o) { return s.name.indexOf(o) >= 0; })) continue;
    const info = await win.webContents.executeJavaScript('window.__shot(' + JSON.stringify(s) + ')');
    await new Promise(function (r) { setTimeout(r, 900); }); // 等界面淡入与星级动画播完
    const clip = s.zoom
      ? { x: Math.max(0, Math.round(info.px - 130)), y: Math.max(0, Math.round(info.py - 95)), width: 260, height: 190 }
      : undefined;
    const img = await win.webContents.capturePage(clip);
    const file = path.join(OUT, s.name + '.png');
    fs.writeFileSync(file, img.toPNG());
    console.log('已保存', path.relative(ROOT, file));
  }
  app.quit();
}).catch(function (err) {
  console.error(err);
  app.quit();
});
