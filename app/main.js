'use strict';
/* 逆轨 COUNTERORBIT — Electron 主进程
 * 负责：窗口、存档文件、全屏、可选的 Steamworks 接入。游戏逻辑全部在渲染进程（src/）。 */

const { app, BrowserWindow, ipcMain, shell, net } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_ID = 'com.counterorbit.game';
const ROOT = path.join(__dirname, '..');
const PKG = require('../package.json'); // 版本号以它为准（开发、e2e、打包后三种运行方式都一致）

let win = null;
let steam = null;

if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

/* 只允许开一个实例：第二次启动时把已有窗口拉到前台 */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', function () {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(createWindow);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 960,
    minHeight: 540,
    title: '逆轨 COUNTERORBIT',
    backgroundColor: '#05070f',
    show: false, // 等首帧渲染完再显示，避免白屏一闪
    autoHideMenuBar: true,
    icon: path.join(ROOT, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  win.setMenuBarVisibility(false);
  win.loadFile(path.join(ROOT, 'src', 'index.html'));
  win.once('ready-to-show', function () { win.show(); });
  win.on('closed', function () { win = null; });

  /* F11 全屏：系统菜单栏已隐藏，所以自己接管 */
  win.webContents.on('before-input-event', function (e, input) {
    if (input.type === 'keyDown' && input.key === 'F11' && win) {
      e.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    }
  });
  win.webContents.setWindowOpenHandler(function () { return { action: 'deny' }; });

  initSteam();
}

app.on('window-all-closed', function () { app.quit(); });

/* ---------- 存档（userData/save.json，原子写入） ---------- */

function savePath() { return path.join(app.getPath('userData'), 'save.json'); }

ipcMain.handle('co:load', function () {
  try { return JSON.parse(fs.readFileSync(savePath(), 'utf8')); } catch (e) { return null; }
});

ipcMain.handle('co:save', function (e, data) {
  try {
    const p = savePath(), tmp = p + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, p);
    return true;
  } catch (err) {
    return false;
  }
});

/* ---------- 窗口控制 ---------- */

ipcMain.handle('co:fullscreen', function (e, on) {
  if (!win) return false;
  win.setFullScreen(!!on);
  return win.isFullScreen();
});

ipcMain.on('co:is-fullscreen', function (e) {
  e.returnValue = win ? win.isFullScreen() : false;
});

ipcMain.handle('co:quit', function () { app.quit(); });

/* ---------- 自己分发时的更新检查 ----------
 * 更新源：腾讯云 COS 上的 latest.json（国内访问稳定）。地址固定，之后每次发版都不用改代码
 * —— 只需用新的 latest.json 覆盖 COS 上同名文件即可。
 *   { "version": "1.2.0", "url": "https://.../CounterOrbit-1.2.0-x64.exe", "notes": "更新内容" }
 * 留空 = 关闭更新检查（设置里的按钮也会隐藏）。也可以用环境变量 CO_UPDATE_FEED 覆盖。
 * 只做「检查 + 打开下载链接」：玩家下载安装包后覆盖安装，存档在 userData 里不会丢。
 * 安装包本身仍放在 GitHub Releases —— latest.json 里的 url 指向它。
 *
 * 选 COS 而非 GitHub Releases 的原因（2026-12-25 实测）：
 *   - github.com 在国内时通时断（本机出现过 HTTP 000 / TLS 中断），更新检查会时灵时不灵；
 *   - raw.githubusercontent.com 更糟：curl 返回 000、Electron net.request 15s 超时。
 *   COS 默认域名实测 0.97s 返回 200、Content-Type: application/json。
 *   注意 COS 会带 `x-cos-force-download: true`，但那只影响浏览器（打开变下载），不影响读取正文。 */
const UPDATE_FEED = process.env.CO_UPDATE_FEED ||
  'https://counterorbit-update-1578718313.cos.ap-guangzhou.myqcloud.com/latest.json';

ipcMain.handle('co:version', function () { return PKG.version; });
ipcMain.handle('co:update-enabled', function () { return !!UPDATE_FEED; });

ipcMain.handle('co:open-external', function (e, url) {
  if (typeof url === 'string' && /^https:\/\//i.test(url)) shell.openExternal(url); // 只允许 https
});

ipcMain.handle('co:check-update', function () {
  return new Promise(function (resolve) {
    if (!UPDATE_FEED) { resolve({ ok: false, reason: 'disabled' }); return; }
    let done = false;
    const finish = function (r) { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const req = net.request(UPDATE_FEED + (UPDATE_FEED.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now());
    const timer = setTimeout(function () { try { req.abort(); } catch (err) { /* 忽略 */ } finish({ ok: false, reason: 'timeout' }); }, 8000);
    let body = '';
    req.on('response', function (res) {
      if (res.statusCode !== 200) { finish({ ok: false, reason: 'http ' + res.statusCode }); return; }
      res.on('data', function (c) {
        body += c;
        if (body.length > 20000) { try { req.abort(); } catch (err) { /* 忽略 */ } finish({ ok: false, reason: 'too large' }); }
      });
      res.on('end', function () {
        try {
          const j = JSON.parse(body);
          // 用 PKG.version 而不是 app.getVersion()：后者在非打包运行（npm start / e2e）时
          // 返回的是 Electron 版本号（45.8.2），会让版本比较整个失真。co:version 也是取 PKG.version。
          finish({ ok: true, current: PKG.version, latest: String(j.version || ''), url: String(j.url || ''), notes: String(j.notes || '') });
        } catch (err) { finish({ ok: false, reason: 'bad json' }); }
      });
    });
    req.on('error', function (err) { finish({ ok: false, reason: String((err && err.message) || err) }); });
    req.end();
  });
});

/* ---------- Steamworks（可选） ----------
 * 没有安装 steamworks.js、没有 steam_appid.txt、或不在 Steam 客户端里启动时，
 * 全部静默降级为「无 Steam」，游戏照常运行。接入步骤见 steam/README.md。 */
function initSteam() {
  if (process.env.CO_NO_STEAM) return;
  try {
    const sw = require('steamworks.js');
    if (typeof sw.electronEnableSteamOverlay === 'function') sw.electronEnableSteamOverlay();
    steam = sw.init();
    console.log('[steam] Steamworks 已连接');
  } catch (err) {
    steam = null;
  }
}

ipcMain.handle('co:steam-unlock', function (e, id) {
  if (!steam) return false;
  try {
    if (steam.achievement && typeof steam.achievement.activate === 'function') steam.achievement.activate(id);
    else if (typeof steam.activateAchievement === 'function') steam.activateAchievement(id);
    return true;
  } catch (err) {
    return false;
  }
});
