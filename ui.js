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
      requestAnimationFrame(() => { place(pop, anchor, 10); pop.classList.add('on'); });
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
      document.addEventListener('keydown', key, true);
      setTimeout(() => document.addEventListener('pointerdown', outside, true), 0); // 等这次点击结束，免得一打开就被当成点外面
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

  // ---------------- 表单字段 ----------------
  // UI.field(input, { label, help, optional, star, reveal, check, messages })
  // 必填标记：一张表里大多数都必填时，只给选填的加「（可不填）」（optional）；只有少数必填时，给必填的加红色星号（star）
  // 把一个输入框变成统一的字段：标签在框里，聚焦或有内容时缩小移到上方；灰色说明常驻在框下面（和占位符分开）；
  // 离开输入框和提交时检查，具体的错误写在框正下方。原来的校验规则不变，只是换了显示的位置。
  // check(value, input) 返回错误文字（没问题返回空）。messages 可以覆盖默认的 required / range / step 文字。
  const fields = new WeakMap();
  function field(input, { label, help = '', optional = false, reveal = false, revealText = null, star = false, check = null, messages = {} } = {}) {
    if (!input || fields.has(input)) return fields.get(input);
    input.id = input.id || uid('f');
    // 原来的 <label>文字<input></label>：取出文字当标签，然后拆掉
    const wrapLabel = input.closest('label');
    let text = label;
    if (wrapLabel && !text) text = [...wrapLabel.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
    const box = el('div', 'ui-field');
    if (input.tagName === 'SELECT' || ['date', 'time', 'month'].includes(input.type)) box.classList.add('ui-pinned'); // 这几种框里总有内容，标签固定在上方
    if (wrapLabel) { box.className += ` ${wrapLabel.className}`.replace(/\s+$/, ''); wrapLabel.replaceWith(box); } else input.replaceWith(box);
    const lab = el('label', 'ui-fl', text || '');
    lab.htmlFor = input.id;
    if (optional) lab.appendChild(el('span', 'ui-opt', t('（可不填）')));
    if (star) { const star = el('span', 'ui-req', ' *'); star.setAttribute('aria-hidden', 'true'); lab.appendChild(star); }
    box.append(input, lab);
    const helpEl = el('p', 'ui-help', help); helpEl.id = uid('help'); if (!help) helpEl.hidden = true;
    const errEl = el('p', 'ui-err'); errEl.id = uid('err'); errEl.hidden = true;
    box.append(helpEl, errEl);
    input.setAttribute('aria-describedby', [input.getAttribute('aria-describedby'), helpEl.id, errEl.id].filter(Boolean).join(' '));
    if (reveal && input.type === 'password') {
      const [SHOW, HIDE, SHOW_L, HIDE_L] = revealText || [t('显示'), t('隐藏'), t('显示密码'), t('隐藏密码')];
      const eye = el('button', 'ui-reveal', SHOW);
      eye.type = 'button';
      eye.setAttribute('aria-pressed', 'false');
      eye.setAttribute('aria-controls', input.id);
      eye.addEventListener('click', () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        eye.textContent = show ? HIDE : SHOW;
        eye.setAttribute('aria-pressed', String(show));
        eye.setAttribute('aria-label', show ? HIDE_L : SHOW_L);
        input.focus();
      });
      eye.setAttribute('aria-label', SHOW_L);
      box.classList.add('ui-has-reveal');
      box.appendChild(eye);
    }
    const name = (text || '').replace(/[（(].*$/, '').trim();
    const msg = {
      required: messages.required || t('请填写{l}。', { l: name }),
      range: messages.range || (input.min && input.max ? t('请输入 {min} 到 {max} 之间的数。', { min: input.min, max: input.max }) : t('这个数不在允许的范围内。')),
      step: messages.step || t('请输入 {s} 的倍数。', { s: input.step }),
      type: messages.type || t('格式不对，请检查一下。'),
    };
    const sync = () => box.classList.toggle('ui-filled', input.value !== '');
    let touched = false;
    function validate() {
      const v = input.value.trim();
      let m = '';
      const vs = input.validity;
      if (vs.valueMissing || (input.required && !v)) m = msg.required;
      else if (vs.badInput || vs.typeMismatch) m = msg.type;
      else if (vs.rangeUnderflow || vs.rangeOverflow) m = msg.range;
      else if (vs.stepMismatch) m = msg.step;
      else if (check) m = check(v, input) || '';
      show(m);
      return !m;
    }
    function show(m) {
      errEl.textContent = m || '';
      errEl.hidden = !m;
      box.classList.toggle('ui-invalid', !!m);
      if (m) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    }
    input.addEventListener('input', () => { sync(); if (touched && box.classList.contains('ui-invalid')) validate(); });
    input.addEventListener('change', sync);
    input.addEventListener('blur', () => { if (input.value !== '' || touched) { touched = true; validate(); } });
    sync();
    const api = { box, input, validate, show, sync, setHelp: (s) => { helpEl.textContent = s; helpEl.hidden = !s; }, reset: () => { touched = false; show(''); sync(); } };
    fields.set(input, api);
    return api;
  }
  // 少于 5 个选项的 <select> 换成分段按钮（选项都看得见，点一下就选）。原来的 select 留着、藏起来，
  // 页面代码照样读它的 value、听它的 change。方向键在选项间移动。
  function segment(select, { label } = {}) {
    if (!select || select.dataset.uiSeg) return;
    select.dataset.uiSeg = '1';
    const wrapLabel = select.closest('label');
    const text = label || (wrapLabel ? [...wrapLabel.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim() : select.getAttribute('aria-label') || '');
    const group = el('div', 'ui-seg-field');
    const cap = el('span', 'ui-seg-cap', text);
    cap.id = uid('seg');
    const seg = el('div', 'ui-seg');
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-labelledby', cap.id);
    const btns = [...select.options].map((o) => {
      const b = el('button', '', o.textContent);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.dataset.v = o.value;
      seg.appendChild(b);
      return b;
    });
    const sync = () => btns.forEach((b) => { const on = b.dataset.v === select.value; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
    const pick = (b) => { if (select.value !== b.dataset.v) { select.value = b.dataset.v; select.dispatchEvent(new Event('change', { bubbles: true })); } sync(); };
    seg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) pick(b); });
    seg.addEventListener('keydown', (e) => {
      const i = btns.indexOf(document.activeElement);
      if (i < 0) return;
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const b = btns[(i + d + btns.length) % btns.length];
      pick(b); b.focus();
    });
    select.addEventListener('change', sync);
    // 页面代码直接改 select.value 时（比如按网址里的 #math 选好科目），按钮也跟着变
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    Object.defineProperty(select, 'value', { configurable: true, get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); sync(); } });
    if (wrapLabel) wrapLabel.replaceWith(group); else select.replaceWith(group);
    select.hidden = true;
    group.append(cap, seg, select);
    sync();
    return { group, sync };
  }

  // 边输入边提示（combobox）。source(q) 返回 [{ value, detail }]；选中后调用 onPick(value)。
  // 上下键移动、回车选中、Esc 收起；没有选中项时回车照常提交表单。匹配的开头加粗。
  function autocomplete(input, { source, onPick, min = 1, label = '' } = {}) {
    const list = el('ul', 'ui-ac');
    list.id = uid('ac');
    list.setAttribute('role', 'listbox');
    if (label) list.setAttribute('aria-label', label);
    list.hidden = true;
    const host = input.parentElement;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.appendChild(list);
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', list.id);
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('autocomplete', 'off');
    let items = [], active = -1, token = 0;
    const open = (on) => { list.hidden = !on; input.setAttribute('aria-expanded', String(on)); if (!on) { active = -1; input.removeAttribute('aria-activedescendant'); } };
    const mark = (i) => {
      active = i;
      [...list.children].forEach((li, j) => li.setAttribute('aria-selected', String(j === i)));
      if (i >= 0) { input.setAttribute('aria-activedescendant', list.children[i].id); list.children[i].scrollIntoView({ block: 'nearest' }); }
      else input.removeAttribute('aria-activedescendant');
    };
    const pick = (i) => { const it = items[i]; if (!it) return; input.value = it.value; open(false); onPick?.(it.value); };
    input.addEventListener('input', async () => {
      const q = input.value.trim(), my = ++token;
      if (q.length < min) { open(false); return; }
      const got = await source(q);
      if (my !== token) return; // 只显示最新一次输入的结果
      items = got || [];
      list.textContent = '';
      items.forEach((it, i) => {
        const li = el('li', 'ui-ac-item');
        li.id = `${list.id}-${i}`;
        li.setAttribute('role', 'option');
        const v = String(it.value);
        const n = v.toLowerCase().startsWith(q.toLowerCase()) ? q.length : 0;
        const main = el('span', 'ui-ac-main');
        if (n) main.appendChild(el('b', '', v.slice(0, n)));
        main.appendChild(document.createTextNode(v.slice(n)));
        li.appendChild(main);
        if (it.detail) li.appendChild(el('span', 'ui-ac-detail', it.detail));
        li.addEventListener('pointerdown', (e) => { e.preventDefault(); pick(i); });
        list.appendChild(li);
      });
      open(items.length > 0);
      mark(-1);
    });
    input.addEventListener('keydown', (e) => {
      if (list.hidden) { if (e.key === 'ArrowDown' && items.length) { open(true); mark(0); e.preventDefault(); } return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); mark((active + 1) % items.length); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(active <= 0 ? items.length - 1 : active - 1); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(active); }
      else if (e.key === 'Escape') { e.preventDefault(); open(false); }
    });
    input.addEventListener('blur', () => setTimeout(() => open(false), 100));
    input.form?.addEventListener('submit', () => { token++; open(false); });
    return { close: () => open(false) };
  }

  // 上传区：点选或拖进来；写明支持的格式和大小上限；选好后显示文件名、进度和移除按钮。
  // UI.dropzone(label, input, { maxMB, types: /pdf/i, typeText: 'PDF', onFile(file, dz), onRemove() })
  // dz.progress('正在读取第 2 / 5 页…') 会从「x / y」算出进度条；dz.done(msg)、dz.fail(msg)、dz.clear()
  function dropzone(label, input, { maxMB = 20, types = /pdf$/i, typeText = 'PDF', onFile, onRemove } = {}) {
    if (!label || !input) return null;
    label.classList.add('ui-drop');
    const meta = el('span', 'ui-drop-meta', t('{f} 文件，最大 {n} MB', { f: typeText, n: maxMB }));
    label.appendChild(meta);
    if (!label.hasAttribute('tabindex')) label.tabIndex = 0;
    label.setAttribute('role', 'button');
    label.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === label) { e.preventDefault(); input.click(); } });
    const card = el('div', 'ui-file');
    card.hidden = true;
    card.setAttribute('aria-live', 'polite');
    const name = el('span', 'ui-file-name');
    const info = el('span', 'ui-file-info');
    const bar = el('span', 'ui-file-bar'); const fill = el('i'); bar.appendChild(fill);
    bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100');
    const x = el('button', 'ui-file-x', '×'); x.type = 'button'; x.setAttribute('aria-label', t('移除文件'));
    card.append(name, x, info, bar);
    label.after(card);
    let current = null;
    const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
    const setBar = (frac) => { bar.hidden = frac == null; if (frac != null) { fill.style.width = `${Math.round(frac * 100)}%`; bar.setAttribute('aria-valuenow', String(Math.round(frac * 100))); } };
    const api = {
      progress(msg, frac) {
        if (frac == null) { const m = /(\d+)\s*\/\s*(\d+)/.exec(msg || ''); if (m) frac = Number(m[1]) / Math.max(1, Number(m[2])); }
        card.classList.remove('ui-file-bad', 'ui-file-ok');
        info.textContent = msg || ''; setBar(frac ?? 0.05);
      },
      done(msg) { card.classList.add('ui-file-ok'); info.textContent = msg || t('读取完成。'); setBar(1); },
      fail(msg) { card.classList.add('ui-file-bad'); info.textContent = msg; setBar(null); },
      clear() { current = null; card.hidden = true; card.className = 'ui-file'; input.value = ''; },
      get file() { return current; },
    };
    x.addEventListener('click', () => { api.clear(); onRemove?.(); label.focus(); });
    function take(file) {
      if (!file) return;
      current = file;
      card.hidden = false;
      name.textContent = `${file.name} · ${size(file.size)}`;
      if (!types.test(file.name) && !types.test(file.type)) { api.fail(t('只支持 {f} 文件，请换一个文件。', { f: typeText })); return; }
      if (file.size > maxMB * 1048576) { api.fail(t('文件太大（{s}），最大 {n} MB。', { s: size(file.size), n: maxMB })); return; }
      api.progress(t('正在读取…'));
      onFile?.(file, api);
    }
    input.addEventListener('change', () => { const f = input.files[0]; input.value = ''; take(f); });
    // 拖进来：立刻变色，不做过渡（拖拽类动作要瞬间响应）
    label.addEventListener('dragover', (e) => { e.preventDefault(); label.classList.add('over'); });
    label.addEventListener('dragleave', () => label.classList.remove('over'));
    label.addEventListener('drop', (e) => { e.preventDefault(); label.classList.remove('over'); take(e.dataTransfer.files[0]); });
    return api;
  }

  // 第一次用到某个控件时的小提示（每个提示每个账号只出现一次，记在 sat-tips-v1，换人登录时跟着 pilot.js 一起收起）。
  // UI.hint(target, { key, text }) → 关掉后 resolve。已经看过、或目标不在页面上时直接 resolve(false)
  const TIPS_KEY = 'sat-tips-v1';
  const seenTips = () => { try { return JSON.parse(localStorage.getItem(TIPS_KEY)) || {}; } catch { return {}; } };
  function hint(target, { key, text, title = '' } = {}) {
    return new Promise((resolve) => {
      if (!target || !visible(target) || seenTips()[key] || document.querySelector('.ui-hint, .tour-layer')) { resolve(false); return; }
      const pop = el('div', 'ui-pop ui-hint');
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', title || t('提示'));
      if (title) pop.appendChild(el('p', 'ui-hint-title', title));
      pop.appendChild(el('p', 'ui-pop-text', text));
      const row = el('div', 'ui-pop-row');
      const okBtn = el('button', 'ui-btn ui-primary', t('知道了')); okBtn.type = 'button';
      row.appendChild(okBtn); pop.appendChild(row);
      document.body.appendChild(pop);
      place(pop, target, 10);
      // 字体和换行稳定后再量一次，免得卡片宽度变了伸出屏幕
      requestAnimationFrame(() => { place(pop, target, 10); pop.classList.add('on'); });
      const close = () => {
        const s = seenTips(); s[key] = Date.now();
        try { localStorage.setItem(TIPS_KEY, JSON.stringify(s)); } catch { /* 存不下就下次再提示 */ }
        removeEventListener('resize', move); document.removeEventListener('keydown', esc, true);
        pop.remove(); resolve(true);
      };
      const move = () => place(pop, target, 10);
      const esc = (e) => { if (e.key === 'Escape') close(); };
      okBtn.addEventListener('click', close);
      addEventListener('resize', move);
      document.addEventListener('keydown', esc, true);
    });
  }

  // 提交时检查整张表里的字段；有错就把焦点放到第一个错的框上。全部没问题返回 true
  function validate(form) {
    let first = null;
    for (const input of form.querySelectorAll('input, select, textarea')) {
      const f = fields.get(input);
      if (!f || input.closest('[hidden]')) continue;
      if (!f.validate() && !first) first = input;
    }
    first?.focus();
    return !first;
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
        if (++fails >= 3) alert(t('有 {n} 条学习记录还没上传。它们保存在这台设备上，网站会自动重试。', { n: pending }), { tone: 'error', id: SYNC });
        return;
      }
      if (uploaded || !pending) { fails = 0; clearAlert(SYNC); }
      if (backlog) toast(t('已上传 {n} 条离线时保存的学习记录。', { n: backlog }));
    });
  });

  return { tip, toast, undo, alert, clearAlert, confirm, modal, field, validate, segment, autocomplete, dropzone, hint, fieldOf: (input) => fields.get(input) };
})();
