// 做题页和模考共用的「高亮和笔记」（类似 Bluebook 的 Annotate）。
// 选中文章或题目里的文字 → 弹出小工具条选颜色、下划线或写笔记；点已有的高亮可以改颜色、写笔记、删除。
// 顶栏的「高亮和笔记」按钮：有选中文字时直接加高亮并打开笔记，没有时列出本题所有的高亮和笔记。
// 用法：每次显示新题目后调用
//   Annotate.attach({ roots: { passage: el, stem: el, question: el }, key: '题目的唯一 id', store: { get(key), set(key, list) } })
// 页面里需要一个 id="ann-btn" 的按钮。
window.Annotate = (() => {
  const t = (s, v) => (window.I18N ? I18N.t(s, v) : s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COLORS = [
    { id: 'yellow', name: '黄色' },
    { id: 'blue', name: '蓝色' },
    { id: 'pink', name: '粉色' },
  ];
  const MAX_NOTE = 1000;

  let roots = {};      // { passage: el, ... }
  let key = '';
  let store = null;
  let list = [];       // 本题的标注：{ id, root, start, end, text, color, u, note }
  let menu = null, panel = null;
  let pending = null;  // 浮动工具条对应的选区 { root, start, end, text }

  // ---------- 文字位置 ----------
  // 只算普通文字；公式（KaTeX）里的文字不能高亮，也不计入位置
  function textNodes(root) {
    const out = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest('.katex, script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n);
    return out;
  }
  const rootText = (root) => textNodes(root).map((n) => n.data).join('');
  const rootOf = (node) => Object.entries(roots).find(([, el]) => el && el.contains(node));

  // 把当前选区换成 { root, start, end, text }；选区跨了两块（比如文章和题目）时不算
  function selectionInfo() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const a = rootOf(range.startContainer), b = rootOf(range.endContainer);
    if (!a || !b || a[0] !== b[0]) return null;
    const [name, root] = a;
    let acc = 0, start = -1, end = -1;
    for (const n of textNodes(root)) {
      if (range.intersectsNode(n)) {
        const s = n === range.startContainer ? range.startOffset : 0;
        const e = n === range.endContainer ? range.endOffset : n.length;
        if (e > s) { if (start < 0) start = acc + s; end = acc + e; }
      }
      acc += n.length;
    }
    if (start < 0 || end <= start) return null;
    const full = rootText(root);
    // 去掉两头的空格
    while (start < end && /\s/.test(full[start])) start++;
    while (end > start && /\s/.test(full[end - 1])) end--;
    if (end <= start) return null;
    return { root: name, start, end, text: full.slice(start, end) };
  }

  // ---------- 画高亮 ----------
  function wrap(a) {
    const root = roots[a.root];
    if (!root) return false;
    // 题目内容改过的话按原文字重新找；找不到就不画
    const full = rootText(root);
    if (full.slice(a.start, a.end) !== a.text) {
      const i = full.indexOf(a.text);
      if (i < 0 || !a.text) return false;
      a.start = i; a.end = i + a.text.length;
    }
    let acc = 0;
    const parts = [];
    for (const n of textNodes(root)) {
      const s = Math.max(a.start, acc), e = Math.min(a.end, acc + n.length);
      if (e > s) parts.push([n, s - acc, e - acc]);
      acc += n.length;
    }
    const marks = [];
    for (const [n, s, e] of parts) {
      let mid = n;
      if (s > 0) mid = mid.splitText(s);
      if (e - s < mid.length) mid.splitText(e - s);
      if (!mid.data.trim() && parts.length > 1) continue; // 只有空白的片段不包
      const m = document.createElement('mark');
      m.dataset.ann = a.id;
      mid.parentNode.insertBefore(m, mid);
      m.appendChild(mid);
      marks.push(m);
    }
    // 夹在高亮中间的公式整个一起高亮
    if (marks.length > 1) {
      const first = marks[0], last = marks[marks.length - 1];
      const F = Node.DOCUMENT_POSITION_FOLLOWING, P = Node.DOCUMENT_POSITION_PRECEDING;
      root.querySelectorAll('.katex').forEach((k) => {
        if (k.parentElement.closest('.katex') || !(first.compareDocumentPosition(k) & F) || !(last.compareDocumentPosition(k) & P)) return;
        const m = document.createElement('mark');
        m.dataset.ann = a.id;
        k.parentNode.insertBefore(m, k);
        m.appendChild(k);
      });
    }
    const all = marksOf(a.id);
    style(a, all.length ? all : marks);
    return marks.length > 0;
  }
  function marksOf(id) { return [...document.querySelectorAll(`mark[data-ann="${id}"]`)]; }
  function style(a, marks = marksOf(a.id)) {
    marks.forEach((m, i) => {
      m.className = `ann c-${a.color}${a.u ? ' u' : ''}${a.note && i === marks.length - 1 ? ' has-note' : ''}`;
      m.tabIndex = i === 0 ? 0 : -1;
      m.setAttribute('role', 'button');
      m.setAttribute('aria-label', t(a.note ? '高亮（有笔记）：{s}' : '高亮：{s}', { s: a.text.slice(0, 60) }));
      m.title = a.note || '';
      m.setAttribute('data-no-i18n', '');
    });
  }
  function unwrap(id) {
    const parents = new Set();
    for (const m of marksOf(id)) {
      parents.add(m.parentNode);
      while (m.firstChild) m.parentNode.insertBefore(m.firstChild, m);
      m.remove();
    }
    parents.forEach((p) => p.normalize());
  }

  function persist() { if (store) store.set(key, list.map(({ id, root, start, end, text, color, u, note }) => ({ id, root, start, end, text, color, u, note }))); updateBtn(); }
  function updateBtn() {
    const b = document.getElementById('ann-btn');
    if (!b) return;
    b.classList.toggle('has', list.length > 0);
    b.dataset.count = list.length || '';
  }

  // ---------- 新建 ----------
  function create(info, color = 'yellow') {
    const a = { id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ...info, color, u: false, note: '' };
    list.push(a);
    if (!wrap(a)) { list.pop(); return null; }
    window.getSelection()?.removeAllRanges();
    persist();
    return a;
  }

  // ---------- 选中文字后的小工具条 ----------
  function hideMenu() { if (menu) { menu.remove(); menu = null; } pending = null; }
  function showMenu(info) {
    hideMenu();
    pending = info;
    const rect = window.getSelection().getRangeAt(0).getBoundingClientRect();
    menu = document.createElement('div');
    menu.className = 'ann-menu';
    menu.setAttribute('role', 'toolbar');
    menu.setAttribute('aria-label', t('高亮和笔记'));
    menu.innerHTML = COLORS.map((c) => `<button type="button" class="sw c-${c.id}" data-color="${c.id}" aria-label="${esc(t(c.name + '高亮'))}" title="${esc(t(c.name + '高亮'))}"></button>`).join('')
      + `<button type="button" class="ub" data-u aria-label="${esc(t('下划线'))}" title="${esc(t('下划线'))}"><u>U</u></button>`
      + `<button type="button" class="nb" data-note>✎ ${esc(t('笔记'))}</button>`;
    document.body.appendChild(menu);
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    let top = rect.top - mh - 8;
    if (top < 8) top = rect.bottom + 8;
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - mw / 2), window.innerWidth - mw - 8);
    menu.style.top = `${Math.min(top, window.innerHeight - mh - 8)}px`;
    menu.style.left = `${left}px`;
    // 点工具条时不要丢掉选区
    menu.addEventListener('mousedown', (e) => e.preventDefault());
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b || !pending) return;
      const info = pending;
      hideMenu();
      if (b.dataset.color) create(info, b.dataset.color);
      else if (b.dataset.u !== undefined) { const a = create(info); if (a) { a.u = true; style(a); persist(); } }
      else if (b.dataset.note !== undefined) { const a = create(info); if (a) openEditor(a, true); }
    });
  }
  let clicks = 0;
  function onSelectEnd(e) {
    if (e && e.type === 'mouseup') clicks = e.detail;
    if (e && e.detail >= 2) return; // 双击是查词
    if (menu && e && menu.contains(e.target)) return;
    setTimeout(() => {
      if (clicks >= 2) return; // 第一下之后紧跟着双击了
      const info = selectionInfo();
      if (info) showMenu(info); else hideMenu();
    }, e && e.type === 'touchend' ? 350 : 0);
  }

  // ---------- 底部面板：编辑一个标注，或列出本题所有标注 ----------
  function closePanel() {
    if (!panel) return;
    const ta = panel.querySelector('textarea');
    if (ta) saveNote(panel.dataset.id, ta.value);
    panel.remove(); panel = null;
    document.getElementById('ann-btn')?.setAttribute('aria-expanded', 'false');
  }
  function saveNote(id, v) {
    const a = list.find((x) => x.id === id);
    if (!a) return;
    const note = v.trim().slice(0, MAX_NOTE);
    if (note !== a.note) { a.note = note; style(a); persist(); }
  }
  function makePanel(html) {
    closePanel();
    panel = document.createElement('div');
    panel.className = 'ann-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', t('高亮和笔记'));
    panel.innerHTML = html;
    document.body.appendChild(panel);
    document.getElementById('ann-btn')?.setAttribute('aria-expanded', 'true');
    panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePanel(); } });
    return panel;
  }
  const quote = (s) => (s.length > 90 ? s.slice(0, 88) + '…' : s);

  function openEditor(a, focus) {
    hideMenu();
    const p = makePanel(`
      <div class="ann-head">
        <strong>${esc(t('高亮和笔记'))}</strong>
        <span class="ann-quote" data-no-i18n>“${esc(quote(a.text))}”</span>
        <button type="button" class="x" data-annx aria-label="${esc(t('关闭'))}">×</button>
      </div>
      <div class="ann-tools" role="group" aria-label="${esc(t('高亮样式'))}">
        ${COLORS.map((c) => `<button type="button" class="sw c-${c.id}" data-color="${c.id}" aria-pressed="${a.color === c.id}" aria-label="${esc(t(c.name + '高亮'))}" title="${esc(t(c.name + '高亮'))}"></button>`).join('')}
        <button type="button" class="ub" data-u aria-pressed="${!!a.u}" aria-label="${esc(t('下划线'))}" title="${esc(t('下划线'))}"><u>U</u></button>
      </div>
      <textarea data-no-i18n rows="3" maxlength="${MAX_NOTE}" placeholder="${esc(t('写笔记（可以不写）…'))}" aria-label="${esc(t('笔记'))}">${esc(a.note)}</textarea>
      <div class="ann-foot">
        <button type="button" class="pill" data-del>${esc(t('删除'))}</button>
        ${list.length > 1 ? `<button type="button" class="linkish" data-all>${esc(t('本题全部标注（{n}）', { n: list.length }))}</button>` : ''}
        <span class="sp"></span>
        <button type="button" class="blue" data-save>${esc(t('保存'))}</button>
      </div>`);
    p.dataset.id = a.id;
    p.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.color) {
        a.color = b.dataset.color; style(a); persist();
        p.querySelectorAll('[data-color]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      } else if (b.dataset.u !== undefined) {
        a.u = !a.u; style(a); persist(); b.setAttribute('aria-pressed', String(a.u));
      } else if (b.dataset.del !== undefined) {
        unwrap(a.id); list = list.filter((x) => x !== a); persist();
        panel.remove(); panel = null; document.getElementById('ann-btn')?.setAttribute('aria-expanded', 'false');
      } else if (b.dataset.all !== undefined) {
        closePanel(); openList();
      } else if (b.dataset.save !== undefined || b.dataset.annx !== undefined) {
        closePanel();
      }
    });
    if (focus) p.querySelector('textarea').focus();
  }

  function openList() {
    hideMenu();
    const order = (a) => ['passage', 'stem', 'question'].indexOf(a.root) * 1e6 + a.start;
    const items = [...list].sort((x, y) => order(x) - order(y));
    const p = makePanel(`
      <div class="ann-head">
        <strong>${esc(t('高亮和笔记'))}</strong>
        <span class="ann-quote">${esc(items.length ? t('本题有 {n} 处标注', { n: items.length }) : '')}</span>
        <button type="button" class="x" data-annx aria-label="${esc(t('关闭'))}">×</button>
      </div>
      ${items.length ? `<ul class="ann-list">${items.map((a) => `
        <li><button type="button" data-open="${a.id}"><i class="dot c-${a.color}" aria-hidden="true"></i>
          <span data-no-i18n><span class="q">“${esc(quote(a.text))}”</span>${a.note ? `<span class="n">${esc(a.note)}</span>` : ''}</span></button></li>`).join('')}</ul>
        <div class="ann-foot"><button type="button" class="pill" data-clear>${esc(t('清除本题全部标注'))}</button></div>`
      : `<p class="ann-empty">${esc(t('先在文章或题目里选中一段文字，就可以高亮、加下划线或写笔记。点已经高亮的文字可以修改或删除。'))}</p>`}`);
    p.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.annx !== undefined) closePanel();
      if (b.dataset.open) { const a = list.find((x) => x.id === b.dataset.open); if (a) { openEditor(a); marksOf(a.id)[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }
      if (b.dataset.clear !== undefined) {
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = t('再点一次确认清除'); return; }
        list.forEach((a) => unwrap(a.id)); list = []; persist(); closePanel();
      }
    });
    p.querySelector('button')?.focus();
  }

  // ---------- 对外 ----------
  function attach(opts) {
    close();
    roots = opts.roots || {};
    key = opts.key; store = opts.store;
    list = (store.get(key) || []).map((a) => ({ ...a }));
    const ok = list.filter((a) => wrap(a));
    if (ok.length !== list.length) { list = ok; persist(); }
    updateBtn();
  }
  function close() { hideMenu(); closePanel(); }

  document.addEventListener('mouseup', onSelectEnd);
  document.addEventListener('touchend', onSelectEnd);
  document.addEventListener('keyup', (e) => { if (e.shiftKey && /^Arrow|^Home|^End/.test(e.key)) onSelectEnd(); });
  document.addEventListener('mousedown', (e) => { if (menu && !menu.contains(e.target)) hideMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (menu) hideMenu(); else if (panel) closePanel(); } });
  document.addEventListener('click', (e) => {
    const m = e.target.closest('mark.ann');
    if (!m || !window.getSelection().isCollapsed) return;
    const a = list.find((x) => x.id === m.dataset.ann);
    if (a) openEditor(a);
  });
  document.addEventListener('keydown', (e) => {
    const m = e.target.closest?.('mark.ann');
    if (m && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); const a = list.find((x) => x.id === m.dataset.ann); if (a) openEditor(a); }
  });
  document.getElementById('ann-btn')?.addEventListener('click', () => {
    if (panel) return closePanel();
    const info = selectionInfo();
    if (info) { const a = create(info); if (a) return openEditor(a, true); }
    openList();
  });
  // 点按钮时不要丢掉选区
  document.getElementById('ann-btn')?.addEventListener('mousedown', (e) => e.preventDefault());

  return { attach, close };
})();
