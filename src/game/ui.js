/* 逆轨 COUNTERORBIT — 菜单界面（DOM）
 * 菜单用 DOM 而不是 Canvas：文字清晰、按钮天然支持键盘与无障碍。
 * 同一时刻只显示一个界面：UI.show(name)；传 null 关闭全部。选关界面由 UI.renderLevels(model) 动态渲染。 */
(function (CO) {
  'use strict';

  const UI = { current: null, calm: false };
  let H = {};

  const $ = function (s, r) { return (r || document).querySelector(s); };
  const $$ = function (s, r) { return Array.from((r || document).querySelectorAll(s)); };
  const fmt = function (n) { return Math.round(n).toLocaleString('en-US'); };
  const esc = function (s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  };

  function screenEl(name) { return $('.screen[data-screen="' + name + '"]'); }

  UI.init = function (handlers) {
    H = handlers;
    /* 事件委托：选关列表与详情是动态渲染的 */
    $('#ui').addEventListener('click', function (e) {
      const b = e.target.closest('[data-act]');
      if (b && !b.disabled) { H.onAction(b.dataset.act, b); return; }
      const t = e.target.closest('[data-tier]');
      if (t) { H.onSelect({ tier: +t.dataset.tier }); return; }
      const lv = e.target.closest('[data-level]');
      if (lv && !lv.disabled) { H.onSelect({ levelId: lv.dataset.level, start: e.detail >= 2 }); return; } // 双击直接开打
      const tab = e.target.closest('[data-chapter]');
      if (tab && !tab.disabled) H.onSelect({ chapter: +tab.dataset.chapter });
    });
    $$('[data-set]').forEach(function (el) {
      const key = el.dataset.set;
      const ev = el.type === 'range' ? 'input' : 'change';
      el.addEventListener(ev, function () {
        H.onSetting(key, el.type === 'checkbox' ? el.checked : parseFloat(el.value));
      });
    });
    window.addEventListener('keydown', onKey);
  };

  UI.show = function (name) {
    UI.current = name || null;
    $$('.screen').forEach(function (s) { s.classList.toggle('on', s.dataset.screen === name); });
    if (name) {
      const scr = screenEl(name);
      const first = scr && (scr.querySelector('.cta') || scr.querySelector('.item') || scr.querySelector('.back'));
      if (first) first.focus({ preventScroll: true });
    } else if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur(); // 避免空格误触已经隐藏的按钮
    }
  };

  function moveFocus(items, d) {
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    const n = i < 0 ? 0 : (i + d + items.length) % items.length;
    items[n].focus({ preventScroll: true });
  }

  function onKey(e) {
    if (!UI.current) return;
    if (UI.current === 'levels') { H.onLevelKey(e); return; } // 选关界面的按键全部自己处理
    if (e.code === 'Escape') { e.preventDefault(); H.onEscape(UI.current); return; }
    const scr = screenEl(UI.current);
    if (!scr) return;
    const items = $$('button, input', scr).filter(function (el) { return !el.disabled; });
    if (e.code === 'ArrowDown' || e.code === 'KeyS') {
      e.preventDefault();
      moveFocus(items, 1);
    } else if (e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      moveFocus(items, -1);
    }
  }

  /* 手柄菜单导航（由主循环转发）：与键盘的方向键 / 回车 / Esc 等价 */
  UI.nav = function (a) {
    if (!UI.current) return;
    if (UI.current === 'levels') {
      const map = { menuUp: 'ArrowUp', menuDown: 'ArrowDown', menuLeft: 'ArrowLeft', menuRight: 'ArrowRight', menuOk: 'Enter', menuBack: 'Escape' };
      if (map[a]) H.onLevelKey({ code: map[a], preventDefault: function () {} });
      return;
    }
    const scr = screenEl(UI.current);
    if (!scr) return;
    const items = $$('button, input', scr).filter(function (el) { return !el.disabled; });
    const el = document.activeElement;
    if (a === 'menuUp') moveFocus(items, -1);
    else if (a === 'menuDown') moveFocus(items, 1);
    else if (a === 'menuBack') H.onEscape(UI.current);
    else if (a === 'menuOk') { if (el && scr.contains(el) && el.click) el.click(); }
    else if ((a === 'menuLeft' || a === 'menuRight') && el && el.type === 'range') { // 调音量
      el.value = Math.min(1, Math.max(0, parseFloat(el.value) + (a === 'menuLeft' ? -0.05 : 0.05)));
      el.dispatchEvent(new Event('input'));
    }
  };

  UI.setVersion = function (v) { $('#app-version').textContent = v; };

  UI.setUpdateEnabled = function (on) { $('#btn-update').classList.toggle('gone', !on); };

  UI.showUpdate = function (d) {
    $('#upd-title').textContent = '发现新版本 ' + d.latest;
    $('#upd-notes').textContent = d.notes || '（没有填写更新说明）';
    $('#upd-cur').textContent = '当前版本 ' + d.current + '　·　下载后直接覆盖安装，存档不会丢';
  };

  /* ---------- 标题 / 设置 ---------- */

  UI.setBest = function (b, stars, maxStars) {
    $('#best-score').textContent = fmt(b.score);
    $('#best-wave').textContent = b.wave;
    $('#total-stars').textContent = stars;
    $('#max-stars').textContent = maxStars;
  };

  UI.setSettings = function (s) {
    $$('[data-set]').forEach(function (el) {
      const key = el.dataset.set;
      if (el.type === 'checkbox') {
        el.checked = !!s[key];
      } else {
        el.value = s[key];
        const out = $('[data-out="' + key + '"]');
        if (out) out.textContent = Math.round(s[key] * 100) + '%';
      }
    });
    UI.calm = !!s.calm;
    document.body.classList.toggle('calm', UI.calm);
  };

  UI.setOut = function (key, v) {
    const out = $('[data-out="' + key + '"]');
    if (out) out.textContent = Math.round(v * 100) + '%';
  };

  UI.setResetLabel = function (armed) {
    $('#btn-reset').textContent = armed ? '再点一次确认重置' : '重置存档';
  };

  /* ---------- 选关 ---------- */

  function starsHtml(n) {
    let s = '';
    for (let i = 0; i < 3; i++) s += '<b' + (i < n ? ' class="on"' : '') + '></b>';
    return s;
  }

  function tiersHtml(m) {
    return '<div class="tiers">' + CO.TIERS.map(function (t) {
      return '<button class="tier' + (t.id === m.sel.tier ? ' on' : '') + (t.id <= m.stars ? ' done' : '') + '" data-tier="' + t.id + '">' +
        '<i></i><b>' + t.name + '</b><span>×' + t.score.toFixed(1) + '</span></button>';
    }).join('') + '</div>';
  }

  function detailHtml(m) {
    const ch = m.chapters[m.sel.chapter];
    const go = '<div class="dv-go"><button class="cta" data-act="start-level">开始<kbd>Enter</kbd></button></div>';
    if (ch.endless) {
      return '<div class="dv-no">∞</div><h3 class="dv-name">' + esc(ch.name) + '</h3>' +
        '<p class="dv-best">最佳　第 <b>' + m.endless.wave + '</b> 波　·　<b>' + fmt(m.endless.score) + '</b> 分</p>' +
        tiersHtml(m) + go;
    }
    const l = ch.levels[m.sel.level], sp = l.spec, chips = [];
    if (sp.mines) chips.push('静止雷 ×' + sp.mines);
    if (sp.drifts) chips.push('游走雷 ×' + sp.drifts);
    if (sp.sectors) chips.push('脉冲扇区 ×' + sp.sectors);
    if (sp.beams) chips.push('扫荡光束 ×' + sp.beams);
    if (sp.debris) chips.push('陨石');
    return '<div class="dv-no">' + l.no + '</div><h3 class="dv-name">' + esc(l.name) + '</h3>' +
      (sp.note ? '<p class="dv-note">' + esc(sp.note) + '</p>' : '') +
      (chips.length ? '<ul class="chips">' + chips.map(function (c) { return '<li>' + c + '</li>'; }).join('') + '</ul>' : '') +
      '<p class="dv-goal">目标　收集 <b>' + sp.goal + '</b> 枚星屑</p>' +
      tiersHtml(m) +
      '<p class="dv-best">本关最佳　<b>' + fmt(l.best) + '</b> 分' + (l.stars ? '　·　' + l.stars + ' 星' : '') + '</p>' + go;
  }

  /* m: { chapters, sel: {chapter, level, tier}, stars（当前关已得星数）, endless, swap（是否重播入场动画） } */
  UI.renderLevels = function (m) {
    $('#chapter-tabs').innerHTML = m.chapters.map(function (c, i) {
      return '<button class="tab' + (i === m.sel.chapter ? ' on' : '') + '" data-chapter="' + i + '"' +
        (c.unlocked ? '' : ' disabled') + '><b>' + c.no + '</b>' + esc(c.tab || c.name) + '</button>';
    }).join('');
    const ch = m.chapters[m.sel.chapter];
    $('#chapter-blurb').textContent = ch.blurb;
    $('#level-list').innerHTML = ch.endless ? '' : ch.levels.map(function (l, i) {
      return '<li><button class="lv-item' + (i === m.sel.level ? ' on' : '') + '" data-level="' + l.id + '"' +
        (l.unlocked ? '' : ' disabled') + '><i>' + l.no + '</i><span>' + esc(l.name) + '</span>' +
        '<span class="st">' + starsHtml(l.stars) + '</span></button></li>';
    }).join('');
    const d = $('#level-detail');
    d.innerHTML = detailHtml(m);
    if (m.swap) {
      d.classList.remove('swap');
      void d.offsetWidth;
      d.classList.add('swap');
    }
  };

  /* ---------- 结算 ---------- */

  function countUp(el, target) {
    if (UI.calm) { el.textContent = fmt(target); return; }
    const t0 = performance.now(), dur = 650;
    (function step(now) {
      const p = Math.min(1, Math.max(0, (now - t0) / dur));
      el.textContent = fmt(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1 && UI.current === 'result') requestAnimationFrame(step);
      else el.textContent = fmt(target);
    })(t0);
  }

  UI.showResult = function (d) {
    $('#res-eyebrow').textContent = d.eyebrow;
    $('#res-title').textContent = d.cleared ? '关卡完成' : '轨道失联';
    const stars = $$('#res-stars b');
    stars.forEach(function (b) { b.classList.remove('on'); });
    $('#res-badge').classList.toggle('on', !!d.newBest);
    $('#res-pickups').textContent = d.pickups;
    $('#res-combo').textContent = d.maxCombo;
    $('#res-graze').textContent = d.grazes;
    $('#res-kill').textContent = d.kills;
    $('#res-time').textContent = d.sec.toFixed(1) + 's';
    $('#res-best').textContent = fmt(d.best);
    const next = $('#res-next');
    next.textContent = d.nextLabel;
    next.dataset.act = d.nextAct;
    countUp($('#res-score'), d.score);
    setTimeout(function () { // 等界面淡入后再点亮星星，动画才看得见
      stars.forEach(function (b, i) { if (i < d.stars) b.classList.add('on'); });
    }, 320);
  };

  /* ---------- 成就提示 ---------- */

  let toastTimer = null;
  UI.toast = function (label, str) {
    const el = $('#toast');
    el.querySelector('b').textContent = label;
    $('#toast-text').textContent = str;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 3200);
  };

  CO.UI = UI;
})(globalThis.CO = globalThis.CO || {});
