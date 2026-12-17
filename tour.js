// 第一次来的导览（spotlight tour）：依次圈出顶栏的 6 个主要入口和「帮助」，每一步一句话说明，约一分钟。
// - 每个账号只自动出现一次。状态存在 sat-tour-v1（pilot.js 的 PERSONAL_KEYS 里有它，同一台电脑换人登录时各是各的）。
// - 已经做过题的老用户不自动弹，只出一条提示，点「开始」才看。
// - 顶栏的「帮助」按钮随时可以重看。
// - 跳过、按 Esc、点暗处、点完成都算看过，以后不再自动出现。
// - 键盘：左右方向键上一步 / 下一步，Tab 在按钮间切换，Esc 结束；结束后焦点回到原来的位置。
// - 手机（窄屏）：打开顶栏抽屉，说明卡片放在屏幕底部，不挡住圈出的入口。
// 放在有顶栏导航的页面（首页、看板、练习选择、错题本、目标、单词、学习表现、设置），在 nav.js、ui.js 之后加载。
window.Tour = (() => {
  const KEY = 'sat-tour-v1';
  const VERSION = 1;
  const t = (s, v) => (window.I18N ? I18N.t(s, v) : s);
  // 和 nav.js 的抽屉断点一致：抽屉布局时先打开抽屉再圈入口
  const MOBILE = matchMedia('(max-width: 700px), (hover: none) and (pointer: coarse) and (max-height: 500px)');
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
  const mark = (status) => { try { localStorage.setItem(KEY, JSON.stringify({ version: VERSION, status, at: new Date().toISOString() })); } catch { /* 存不下就下次再问 */ } };
  const seen = () => (read()?.version || 0) >= VERSION;

  const STEPS = [
    { href: 'dashboard.html', title: '看板', text: '今天该做什么：最多三个任务、最需要提高的技能；数据够了以后，这里也会显示你的水平。' },
    { href: 'section.html', title: '练习', text: '按阅读和写作、数学或单个技能选题。做错的题会自动收进错题本。' },
    { href: 'mock.html', title: '模考', text: '正式计时，第二模块按表现变难或变易。第一次来，可以先做一科诊断。' },
    { href: 'mistakes.html', title: '错题本', text: '回看做错的题，选出错的原因，按原因给你下一步。' },
    { href: 'vocab.html', title: '单词', text: '查单词，管理自己的单词本，包括从题目里存下来的生词。' },
    { href: 'goals.html', title: '目标', text: '每天和每周的学习目标。做题、复习错题、新单词会自动记录。' },
    { help: true, title: '随时可以重看', text: '点「帮助」可以再看一遍这个导览。电脑上把鼠标放在图标上，会显示它的名字。' },
  ];

  const nav = () => document.querySelector('.top .topnav');
  const targetOf = (s) => (s.help ? nav()?.querySelector('.nav-help') : nav()?.querySelector(`a.nav-item[href^="${s.href}"]`));

  // ---------- 顶栏的「帮助」按钮 ----------
  const HELP_ICON = '<svg class="nav-ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>';
  function addHelp() {
    const n = nav();
    if (!n) return;
    const have = n.querySelector('.nav-help');
    if (have) { placeHelp(n, have); return; }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nav-item nav-util nav-help';
    b.setAttribute('data-no-i18n', '');
    b.title = t('重新看一遍导览');
    b.innerHTML = `<span class="nav-face">${HELP_ICON}<span class="nav-label"><span class="nav-text"></span></span></span>`;
    b.querySelector('.nav-text').textContent = t('帮助');
    b.addEventListener('click', () => start({ replay: true }));
    placeHelp(n, b);
  }
  // 放在「深色模式」「设置」「登录」这组的最前面（只在位置不对时才移动，免得和 MutationObserver 互相触发）
  function placeHelp(n, b) {
    const firstUtil = n.querySelector(':scope > .nav-util:not(.nav-help)');
    if (firstUtil) { if (b.nextElementSibling !== firstUtil) n.insertBefore(b, firstUtil); }
    else if (b.parentNode !== n) n.appendChild(b);
  }

  // ---------- 导览本体 ----------
  let state = null;
  function start({ replay = false } = {}) {
    if (state) return;
    const steps = STEPS.filter((s) => targetOf(s)); // 页面上没有的入口跳过，不圈空白
    if (!steps.length) return;
    const before = document.activeElement;
    const layer = document.createElement('div');
    layer.className = 'tour-layer';
    const hole = document.createElement('div');
    hole.className = 'tour-hole';
    const card = document.createElement('div');
    card.className = 'tour-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'tour-title');
    card.setAttribute('aria-describedby', 'tour-text');
    card.innerHTML = `<p class="tour-count" id="tour-count"></p><h2 class="tour-title" id="tour-title"></h2><p class="tour-text" id="tour-text"></p>
      <div class="tour-row"><button type="button" class="tour-skip"></button><span class="tour-dots" aria-hidden="true"></span>
      <span class="tour-btns"><button type="button" class="ui-btn tour-prev"></button><button type="button" class="ui-btn ui-primary tour-next"></button></span></div>`;
    card.querySelector('.tour-skip').textContent = t('跳过导览');
    card.querySelector('.tour-prev').textContent = t('上一步');
    card.querySelector('.tour-dots').innerHTML = steps.map(() => '<i></i>').join('');
    layer.append(hole, card);
    document.body.appendChild(layer);
    document.documentElement.classList.add('tour-on');
    state = { steps, i: 0, layer, hole, card, before, openedDrawer: false };
    if (!replay) mark('started');

    card.querySelector('.tour-skip').addEventListener('click', () => end('skipped'));
    card.querySelector('.tour-prev').addEventListener('click', () => go(state.i - 1));
    card.querySelector('.tour-next').addEventListener('click', () => (state.i === steps.length - 1 ? end('finished') : go(state.i + 1)));
    layer.addEventListener('click', (e) => { if (e.target === layer) end('skipped'); }); // 点暗处结束
    document.addEventListener('keydown', onKey, true);
    addEventListener('resize', reposition);
    addEventListener('scroll', reposition, { passive: true });
    requestAnimationFrame(() => layer.classList.add('on'));
    go(0);
  }

  function onKey(e) {
    if (!state) return;
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); end('skipped'); return; }
    if (k === 'ArrowRight' && !e.target.closest?.('input, textarea')) { e.preventDefault(); e.stopPropagation(); state.card.querySelector('.tour-next').click(); return; }
    if (k === 'ArrowLeft' && state.i > 0) { e.preventDefault(); e.stopPropagation(); go(state.i - 1); return; }
    if (k === 'Tab') {
      // 焦点留在说明卡片里（也挡住抽屉自己的 Tab 处理）
      e.preventDefault(); e.stopPropagation();
      const items = [...state.card.querySelectorAll('button')].filter((b) => !b.hidden && b.offsetParent !== null);
      const i = items.indexOf(document.activeElement);
      items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
    }
  }

  function setDrawer(open) {
    const root = document.documentElement;
    if (open && !root.classList.contains('nav-open')) { document.querySelector('.nav-burger')?.click(); state.openedDrawer = true; return true; }
    if (!open && root.classList.contains('nav-open')) document.querySelector('.nav-close')?.click();
    return false;
  }

  function go(i) {
    const s = state.steps[i];
    if (!s) return;
    state.i = i;
    const { card } = state;
    const n = state.steps.length;
    card.querySelector('#tour-count').textContent = t('第 {i} 步，共 {n} 步', { i: i + 1, n });
    card.querySelector('#tour-title').textContent = t(s.title);
    card.querySelector('#tour-text').textContent = t(s.text);
    card.querySelector('.tour-prev').hidden = i === 0;
    card.querySelector('.tour-next').textContent = i === n - 1 ? t('完成') : t('继续');
    card.querySelectorAll('.tour-dots i').forEach((d, j) => d.classList.toggle('on', j === i));
    const opening = MOBILE.matches && setDrawer(true);
    // 抽屉滑出要 0.4 秒，等它到位再量位置；抽屉打开时会抢焦点，量完再把焦点放回卡片
    const settle = () => { reposition(); card.querySelector('.tour-next').focus({ preventScroll: true }); };
    if (opening && !reduced()) { state.hole.style.opacity = '0'; setTimeout(() => { state.hole.style.opacity = ''; settle(); }, 460); }
    else { settle(); setTimeout(() => { if (state) card.querySelector('.tour-next').focus({ preventScroll: true }); }, 80); }
  }

  function reposition() {
    if (!state) return;
    const target = targetOf(state.steps[state.i]);
    if (!target) return;
    const r = target.getBoundingClientRect();
    const pad = 6;
    Object.assign(state.hole.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const { card } = state;
    if (MOBILE.matches) { card.classList.add('sheet'); card.style.left = card.style.top = ''; return; }
    card.classList.remove('sheet');
    const cw = card.offsetWidth, ch = card.offsetHeight, vw = document.documentElement.clientWidth, vh = innerHeight;
    const below = r.bottom + 14 + ch <= vh;
    const left = Math.max(12, Math.min(vw - cw - 12, r.left + r.width / 2 - cw / 2));
    card.style.left = `${left}px`;
    card.style.top = `${below ? r.bottom + 14 : Math.max(12, r.top - 14 - ch)}px`;
    card.style.setProperty('--arrow-x', `${r.left + r.width / 2 - left}px`);
    card.dataset.side = below ? 'bottom' : 'top';
  }

  function end(status) {
    if (!state) return;
    const { layer, before, openedDrawer } = state;
    mark(status);
    document.removeEventListener('keydown', onKey, true);
    removeEventListener('resize', reposition);
    removeEventListener('scroll', reposition);
    state = null;
    if (openedDrawer) setDrawer(false);
    layer.classList.remove('on');
    document.documentElement.classList.remove('tour-on');
    setTimeout(() => layer.remove(), reduced() ? 0 : 200);
    if (before?.isConnected && !openedDrawer) before.focus({ preventScroll: true });
    if (status === 'finished') UI?.toast(t('导览结束。随时可以点「帮助」再看一遍。'), { tone: 'info' });
  }

  // ---------- 什么时候自动出现 ----------
  // 等语言设置（prefs.js 的第一次弹窗）关掉、登录状态确认之后；老用户只给一条可以点开的提示
  function hasHistory() {
    try {
      const p = JSON.parse(localStorage.getItem('sat-progress-v1')) || {};
      const a = JSON.parse(localStorage.getItem('sat-answers-v1')) || [];
      return Object.keys(p).length > 0 || a.length > 0;
    } catch { return false; }
  }
  function whenQuiet(fn) {
    const busy = () => document.querySelector('.pf-dialog, .ui-modal-bg') || document.documentElement.classList.contains('nav-open');
    const tick = () => (busy() ? setTimeout(tick, 400) : fn());
    tick();
  }
  function auto() {
    if (seen() || new URLSearchParams(location.search).has('notour')) return;
    whenQuiet(() => {
      if (seen() || state) return;
      if (hasHistory()) {
        mark('offered');
        UI?.toast(t('新功能：用一分钟认识 KnowPath 的主要功能。'), { tone: 'info', action: { label: t('开始导览'), onClick: () => start({ replay: true }) } });
        return;
      }
      start();
    });
  }

  function run() {
    if (!nav()) return;
    addHelp();
    // 顶栏是 nav.js 和 pilot.js 后加的，有变化时把「帮助」补回来
    new MutationObserver(addHelp).observe(nav(), { childList: true });
    const ready = window.Pilot?.ready || Promise.resolve();
    ready.then(() => setTimeout(auto, 300));
  }
  // nav.js 在 DOMContentLoaded 时才装好顶栏，排在它后面
  if (document.readyState === 'complete') run();
  else document.addEventListener('DOMContentLoaded', () => setTimeout(run, 0), { once: true });

  return { start, seen, KEY };
})();
