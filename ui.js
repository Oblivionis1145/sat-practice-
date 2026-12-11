// 全站共用的提示和反馈组件。每个页面在 i18n.js 后面加载，样式在 ui.css。
// 五种，各管一件事，不要混用：
//   UI.tip      图标、不熟悉的控件的简短说明。写 data-tip="…" 就行，悬停或键盘聚焦时出现，手机上长按出现。不要把必要信息只放在这里。
//   UI.toast    不打断操作的结果反馈（已保存、已加入单词本）。只在操作真的成功后才说成功；失败要说清楚数据有没有丢。
//   UI.alert    页面顶部常驻的系统通知（离线、上传失败、账号通知、维护）。info / warning / error 三种。
//   UI.confirm  按钮旁边的小确认气泡，用于重置、清空这类不能撤销的操作。单条删除用 UI.undo，不用确认。
//   UI.modal    居中对话框，只在必须专心做决定时用（退出没做完的模考、核对识别出来的 PDF 文字）。
// 所有文字由调用方先翻译好再传进来；按钮的默认文字（取消、确定、关闭、撤销）这里自己翻译。
window.UI = (() => {
  const t = (s, v) => (window.I18N ? I18N.t(s, v) : s);
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let seq = 0;
  const uid = (p) => `ui-${p}-${++seq}`;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const ready = (fn) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn, { once: true }) : fn());
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const visible = (n) => !!(n.offsetWidth || n.offsetHeight || n.getClientRects().length);

  // 把浮层放在锚点下面（放不下就放上面），左右不超出屏幕。返回实际放的方向
  function place(pop, anchor, gap = 8) {
    const r = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    const below = r.bottom + gap + ph <= vh || r.top - gap - ph < 0;
    const top = below ? r.bottom + gap : r.top - gap - ph;
    const left = Math.max(8, Math.min(vw - pw - 8, r.left + r.width / 2 - pw / 2));
    pop.style.top = `${Math.round(top + window.scrollY)}px`;
    pop.style.left = `${Math.round(left + window.scrollX)}px`;
    pop.style.setProperty('--arrow-x', `${Math.round(r.left + r.width / 2 - left)}px`);
    pop.dataset.side = below ? 'bottom' : 'top';
    return pop.dataset.side;
  }

  // ---------------- Tooltip ----------------
  const tip = (() => {
    let box = null, owner = null, timer = 0, press = 0;
    function show(target) {
      const text = target.getAttribute('data-tip');
      if (!text) return;
      if (!box) { box = el('div', 'ui-tip'); box.id = uid('tip'); box.setAttribute('role', 'tooltip'); document.body.appendChild(box); }
      owner = target;
      box.textContent = t(text);
      box.hidden = false;
      const prev = target.getAttribute('aria-describedby') || '';
      if (!prev.split(' ').includes(box.id)) target.setAttribute('aria-describedby', `${prev} ${box.id}`.trim());
      place(box, target, 6);
      box.classList.add('on');
    }
    function hide() {
      clearTimeout(timer); clearTimeout(press);
      if (!box || !owner) return;
      box.classList.remove('on');
      box.hidden = true;
      const ids = (owner.getAttribute('aria-describedby') || '').split(' ').filter((x) => x && x !== box.id);
      if (ids.length) owner.setAttribute('aria-describedby', ids.join(' ')); else owner.removeAttribute('aria-describedby');
      owner = null;
    }
    const later = (target, ms) => { clearTimeout(timer); timer = setTimeout(() => show(target), ms); };
    ready(() => {
      document.addEventListener('pointerover', (e) => {
        if (e.pointerType === 'touch') return;
        const target = e.target.closest?.('[data-tip]');
        if (target && target !== owner) later(target, 300);
      });
      document.addEventListener('pointerout', (e) => {
        if (e.pointerType === 'touch') return;
        const target = e.target.closest?.('[data-tip]');
        if (target && !target.contains(e.relatedTarget)) hide();
      });
      document.addEventListener('focusin', (e) => {
        const target = e.target.closest?.('[data-tip]');
        if (target && target.matches(':focus-visible')) later(target, 150);
      });
      document.addEventListener('focusout', (e) => { if (e.target.closest?.('[data-tip]')) hide(); });
      // 手机：按住半秒显示，松手 2.5 秒后消失；轻点照常触发按钮
      document.addEventListener('touchstart', (e) => {
        const target = e.target.closest?.('[data-tip]');
        if (!target) { hide(); return; }
        press = setTimeout(() => { show(target); setTimeout(hide, 2500); }, 500);
      }, { passive: true });
      document.addEventListener('touchend', () => clearTimeout(press), { passive: true });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && owner) hide(); });
      addEventListener('scroll', hide, { passive: true });
    });
    return { show, hide };
  })();

  // ---------------- Toast ----------------
  let toastBox = null, toastTimer = 0;
  function toast(message, { tone = 'ok', action = null, duration } = {}) {
    if (!toastBox) {
      toastBox = el('div', 'ui-toast-region');
      document.body.appendChild(toastBox);
    }
    clearTimeout(toastTimer);
    toastBox.textContent = '';
    const card = el('div', `ui-toast ui-${tone}`);
    // 出错用 alert，读屏马上读；其余礼貌地排队读
    card.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    card.appendChild(el('span', 'ui-toast-text', message));
    const close = () => {
      clearTimeout(toastTimer);
      card.classList.remove('on');
      setTimeout(() => card.remove(), reduced() ? 0 : 200);
    };
    if (action) {
      const b = el('button', 'ui-toast-act', action.label);
      b.type = 'button';
      b.addEventListener('click', () => { close(); action.onClick?.(); });
      card.appendChild(b);
    }
    // 出错的提示不自动消失，要用户关掉
    const sticky = tone === 'error' && duration == null;
    if (sticky || action) {
      const x = el('button', 'ui-toast-x', '×');
      x.type = 'button';
      x.setAttribute('aria-label', t('关闭'));
      x.addEventListener('click', close);
      card.appendChild(x);
    }
    toastBox.appendChild(card);
    requestAnimationFrame(() => card.classList.add('on'));
    if (!sticky) {
      const ms = duration ?? (action ? 6000 : 4000);
      const arm = () => { clearTimeout(toastTimer); toastTimer = setTimeout(close, ms); };
      arm();
      card.addEventListener('pointerenter', () => clearTimeout(toastTimer));
      card.addEventListener('pointerleave', arm);
      card.addEventListener('focusin', () => clearTimeout(toastTimer));
    }
    return { close };
  }
  // 单条删除：先删掉，给 6 秒撤销
  const undo = (message, onUndo) => toast(message, { tone: 'info', action: { label: t('撤销'), onClick: onUndo } });

  // ---------------- Alert（顶部常驻通知） ----------------
  const alerts = new Map();
  function alert(message, { tone = 'info', id = uid('alert'), closable = true } = {}) {
    clearAlert(id);
    const bar = el('div', `ui-alert ui-${tone}`);
    bar.setAttribute('role', tone === 'info' ? 'status' : 'alert');
    bar.dataset.id = id;
    bar.appendChild(el('span', 'ui-alert-dot'));
    bar.appendChild(el('span', 'ui-alert-text', message));
    if (closable) {
      const x = el('button', 'ui-alert-x', '×');
      x.type = 'button';
      x.setAttribute('aria-label', t('关闭'));
      x.addEventListener('click', () => clearAlert(id));
      bar.appendChild(x);
    }
    const top = document.querySelector('header.top, .top');
    if (top?.parentNode) top.after(bar); else document.body.prepend(bar);
    alerts.set(id, bar);
    return { id, close: () => clearAlert(id) };
  }
  function clearAlert(id) { alerts.get(id)?.remove(); alerts.delete(id); }

  // ---------------- Popconfirm ----------------
  let openConfirm = null;
  function confirm(anchor, { text, ok = t('确定'), cancel = t('取消'), danger = true } = {}) {
    openConfirm?.(false);
    return new Promise((resolve) => {
      const pop = el('div', 'ui-pop');
      pop.setAttribute('role', 'alertdialog');
      const tid = uid('pop');
      pop.setAttribute('aria-labelledby', tid);
      const p = el('p', 'ui-pop-text', text); p.id = tid;
      const row = el('div', 'ui-pop-row');
      const no = el('button', 'ui-btn', cancel); no.type = 'button';
      const yes = el('button', `ui-btn ${danger ? 'ui-danger' : 'ui-primary'}`, ok); yes.type = 'button';
      row.append(no, yes);
      pop.append(p, row);
      document.body.appendChild(pop);
      place(pop, anchor, 10);
      requestAnimationFrame(() => pop.classList.add('on'));
      const done = (v) => {
        if (openConfirm !== done) return;
        openConfirm = null;
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', key, true);
        pop.remove();
        if (anchor.isConnected) anchor.focus({ preventScroll: true });
        resolve(v);
      };
      const outside = (e) => { if (!pop.contains(e.target)) done(false); };
      const key = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
        if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === no ? yes : no).focus(); }
      };
      no.addEventListener('click', () => done(false));
      yes.addEventListener('click', () => done(true));
      openConfirm = done;
      setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', key, true); }, 0);
      no.focus({ preventScroll: true });
    });
  }

  // ---------------- Modal ----------------
  // actions: [{ label, value, primary, danger }]。返回点了哪个按钮的 value；按 Esc、点关闭或点遮罩（dismissible 时）返回 null
  function modal({ title = '', body = '', actions = [{ label: t('确定'), value: true, primary: true }], dismissible = true, className = '' } = {}) {
    return new Promise((resolve) => {
      const back = el('div', `ui-modal-bg ${className}`.trim());
      const box = el('div', 'ui-modal');
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      const hid = uid('modal');
      if (title) { const h = el('h2', 'ui-modal-title', title); h.id = hid; box.appendChild(h); box.setAttribute('aria-labelledby', hid); }
      const content = el('div', 'ui-modal-body');
      if (typeof body === 'string') content.appendChild(el('p', '', body)); else if (body) content.appendChild(body);
      if (!title) { content.id = hid; box.setAttribute('aria-labelledby', hid); }
      box.appendChild(content);
      if (dismissible) {
        const x = el('button', 'ui-modal-x', '×'); x.type = 'button';
        x.setAttribute('aria-label', t('关闭'));
        x.addEventListener('click', () => done(null));
        box.appendChild(x);
      }
      const row = el('div', 'ui-modal-row');
      for (const a of actions) {
        const b = el('button', `ui-btn${a.primary ? ' ui-primary' : ''}${a.danger ? ' ui-danger' : ''}`, a.label);
        b.type = 'button';
        b.addEventListener('click', () => done(a.value));
        row.appendChild(b);
      }
      box.appendChild(row);
      back.appendChild(box);
      const before = document.activeElement;
      document.body.appendChild(back);
      document.documentElement.classList.add('ui-modal-open');
      requestAnimationFrame(() => back.classList.add('on'));
      const key = (e) => {
        if (e.key === 'Escape' && dismissible) { e.preventDefault(); e.stopPropagation(); done(null); return; }
        if (e.key !== 'Tab') return;
        const items = [...box.querySelectorAll(FOCUSABLE)].filter(visible);
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        else if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      };
      if (dismissible) back.addEventListener('pointerdown', (e) => { if (e.target === back) done(null); });
      document.addEventListener('keydown', key, true);
      function done(v) {
        document.removeEventListener('keydown', key, true);
        back.remove();
        if (!document.querySelector('.ui-modal-bg')) document.documentElement.classList.remove('ui-modal-open');
        if (before?.isConnected) before.focus({ preventScroll: true });
        resolve(v);
      }
      // 焦点放在主要按钮上；危险操作放在「取消」上
      const btns = [...row.children];
      const target = actions.some((a) => a.danger) ? btns.find((b, i) => !actions[i].danger) : btns.find((b, i) => actions[i].primary);
      (target || btns[0] || box).focus({ preventScroll: true });
    });
  }

  // ---------------- 联网状态 ----------------
  // 断网时页面顶部常驻提示；恢复后收起。做题记录本来就先存在本机，所以说清楚「没丢」
  ready(() => {
    const ALERT = 'offline';
    const signedIn = () => !!window.Pilot?.state?.role;
    const update = () => {
      if (navigator.onLine) { clearAlert(ALERT); return; }
      alert(signedIn()
        ? t('网络已断开。做题记录会先保存在这台设备上，联网后自动上传。')
        : t('网络已断开。做题记录会保存在这台设备上；查词和扫描版 PDF 识别需要联网。'), { tone: 'warning', id: ALERT, closable: true });
    };
    addEventListener('online', update);
    addEventListener('offline', update);
    update();

    // 试点账号的上传结果（pilot.js 在服务器确认后发 pilot:sync）
    const SYNC = 'sync-failed';
    let fails = 0;
    addEventListener('pilot:sync', (e) => {
      const { uploaded, backlog, failed, pending } = e.detail || {};
      if (failed && navigator.onLine) {
        // 连续三次都传不上去才提示，偶尔一次网络抖动不打扰
        if (++fails >= 3) alert(t('有 {n} 条做题记录还没上传。它们保存在这台设备上，网站会自动重试。', { n: pending }), { tone: 'error', id: SYNC });
        return;
      }
      if (uploaded || !pending) { fails = 0; clearAlert(SYNC); }
      if (backlog) toast(t('已上传 {n} 条离线时保存的做题记录。', { n: backlog }));
    });
  });

  return { tip, toast, undo, alert, clearAlert, confirm, modal };
})();
