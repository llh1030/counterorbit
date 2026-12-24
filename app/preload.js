'use strict';
/* 预加载脚本：把主进程能力以最小接口暴露给渲染进程。
 * 渲染进程没有 Node 权限（contextIsolation + nodeIntegration:false），只能通过这里调用。 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('co', {
  loadSave: function () { return ipcRenderer.invoke('co:load'); },
  writeSave: function (data) { return ipcRenderer.invoke('co:save', data); },
  setFullscreen: function (on) { return ipcRenderer.invoke('co:fullscreen', on); },
  isFullscreen: function () { return ipcRenderer.sendSync('co:is-fullscreen'); },
  quit: function () { return ipcRenderer.invoke('co:quit'); },
  version: function () { return ipcRenderer.invoke('co:version'); },
  updateEnabled: function () { return ipcRenderer.invoke('co:update-enabled'); },
  checkUpdate: function () { return ipcRenderer.invoke('co:check-update'); },
  openExternal: function (url) { return ipcRenderer.invoke('co:open-external', url); },
  steam: {
    unlock: function (id) { return ipcRenderer.invoke('co:steam-unlock', id); },
  },
});
