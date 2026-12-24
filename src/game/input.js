/* 逆轨 COUNTERORBIT — 输入
 * 键鼠 + 手柄统一翻译成四个动作：reverse / out / in / overdrive，外加 pause。
 * 菜单打开时（I.enabled = false）不拦截按键，把键盘留给菜单自己处理。 */
(function (CO) {
  'use strict';

  const I = { queue: [], enabled: false, onAny: null };

  const KEY = {
    Space: 'reverse', KeyJ: 'reverse',
    KeyA: 'out', ArrowUp: 'out', ArrowLeft: 'out',     // A = 外圈
    KeyD: 'in', ArrowDown: 'in', ArrowRight: 'in',     // D = 内圈
    ShiftLeft: 'overdrive', ShiftRight: 'overdrive', KeyK: 'overdrive',
    Escape: 'pause', KeyP: 'pause',
  };

  function push(a) { if (I.queue.length < 8) I.queue.push(a); }

  I.init = function (canvas) {
    window.addEventListener('keydown', function (e) {
      if (I.onAny) I.onAny(e);
      const a = KEY[e.code];
      if (!a) return;
      if (!I.enabled && a !== 'pause') return; // 菜单里不抢键
      e.preventDefault();
      if (!e.repeat) push(a);
    });

    canvas.addEventListener('mousedown', function (e) {
      if (I.onAny) I.onAny(e);
      if (!I.enabled) return;
      e.preventDefault();
      if (e.button === 0) push('reverse');
      else if (e.button === 2) push('overdrive');
    });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    // 手柄边沿检测
    const prev = {};
    I.pollGamepad = function () {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      let gp = null;
      for (let i = 0; i < pads.length; i++) if (pads[i] && pads[i].connected) { gp = pads[i]; break; }
      if (!gp) return;
      const b = function (i) { return !!(gp.buttons[i] && gp.buttons[i].pressed); };
      const ax = gp.axes && gp.axes.length > 0 ? gp.axes[0] : 0;
      const ay = gp.axes && gp.axes.length > 1 ? gp.axes[1] : 0;
      // 对局中翻译成游戏动作；菜单中翻译成导航动作（十字键 / 摇杆 / A 确认 / B·Start 返回）
      const now = I.enabled ? {
        reverse: b(0),
        out: b(12) || b(14) || ax < -0.6 || ay < -0.6,
        in: b(13) || b(15) || ax > 0.6 || ay > 0.6,
        overdrive: b(2) || b(5) || b(7),
        pause: b(9),
      } : {
        menuUp: b(12) || ay < -0.6,
        menuDown: b(13) || ay > 0.6,
        menuLeft: b(14) || ax < -0.6,
        menuRight: b(15) || ax > 0.6,
        menuOk: b(0),
        menuBack: b(1) || b(9),
      };
      for (const k in now) {
        if (now[k] && !prev[k]) {
          if (I.onAny) I.onAny({ type: 'gamepad' });
          push(k);
        }
        prev[k] = now[k];
      }
    };
  };

  I.drain = function () {
    const q = I.queue;
    I.queue = [];
    return q;
  };

  CO.Input = I;
})(globalThis.CO = globalThis.CO || {});
