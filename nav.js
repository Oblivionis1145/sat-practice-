// 顶栏导航：每个链接换成图标。
// 电脑：鼠标悬停（或键盘聚焦）时，以这个图标为中心向两边展开成「图标 + 文字」的浮层，不推动旁边的图标。
// 手机：顶栏只留品牌、语言和菜单按钮，所有入口、深浅色、设置、账号都收进右侧抽屉。
// 文字仍然留在链接里，读屏软件照样能读到。
// 「设置」由 prefs.js、登录入口由 pilot.js 后加进顶栏，这里用 MutationObserver 一起处理。
// 图标来自 Lucide（ISC 许可）。
(() => {
  const svg = (body) => `<svg class="nav-ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  const BOOK = '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>';
  const ICONS = {
    'dashboard.html': svg('<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>'),
    'section.html': svg('<path d="M12 20h9"/><path d="M16.38 3.62a1 1 0 0 1 3 3L7.37 18.64a2 2 0 0 1-.86.5l-2.87.84a.5.5 0 0 1-.62-.62l.84-2.87a2 2 0 0 1 .5-.86z"/>'),
    'mock.html': svg('<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>'),
    'mistakes.html': svg(BOOK + '<path d="m14.5 7-5 5"/><path d="m9.5 7 5 5"/>'),
    'goals.html': svg('<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>'),
    'vocab.html': svg(BOOK + '<path d="m8 13 4-7 4 7"/><path d="M9.1 11h5.7"/>'),
    'settings.html': svg('<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>'),
    'login.html': svg('<circle cx="12" cy="12" r="10"/><circle cx="12" cy="10" r="3"/><path d="M7 20.66V19a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.66"/>'),
  };
  const SUN = svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>');
  const MOON = svg('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>');
  const MENU = svg('<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>');
  const CLOSE = svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>');
  const t = (s) => (window.I18N ? I18N.t(s) : s);
  const page = (a) => (a.getAttribute('href') || '').split(/[?#]/)[0].split('/').pop();

  // 图标和文字包在 .nav-face 里：链接本身固定成一个图标大小，展开的是这层浮层
  function face(icon, text) {
    const f = document.createElement('span');
    f.className = 'nav-face';
    f.innerHTML = icon;
    const label = document.createElement('span');
    label.className = 'nav-label';
    label.appendChild(text);
    f.appendChild(label);
    return f;
  }

  function decorate(a) {
    if (a.classList.contains('nav-item')) return;
    const icon = ICONS[page(a)];
    if (!icon) return;
    const text = document.createElement('span');
    text.className = 'nav-text';
    while (a.firstChild) text.appendChild(a.firstChild); // 搬动原来的文字节点，翻译照常生效
    a.classList.add('nav-item');
    a.appendChild(face(icon, text));
    if (page(a) === 'settings.html' || page(a) === 'login.html') a.classList.add('nav-util');
  }

  // 访客的「Pilot sign in」：换成和其他入口一样的图标，文字跟着界面语言
  function decorateBadge(nav) {
    const badge = nav.querySelector('#pilot-badge');
    if (!badge) return;
    const signIn = badge.querySelector('.pilot-in:not(.nav-item)');
    if (signIn) {
      signIn.textContent = window.I18N ? I18N.t('登录') : '登录';
      const guest = badge.querySelector('.pilot-guest');
      if (guest) signIn.title = guest.title;
      decorate(signIn);
    }
    if (badge !== nav.lastElementChild) nav.appendChild(badge); // 账号入口放最后，排在「设置」后面
  }

  // 深浅色切换：和「设置」「登录」排在一组；手机抽屉里显示成一行带开关
  function themeButton(nav) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nav-item nav-util nav-theme';
    b.setAttribute('data-no-i18n', '');
    const text = document.createElement('span');
    text.className = 'nav-text';
    text.textContent = t('深色模式');
    b.appendChild(face('', text));
    b.insertAdjacentHTML('beforeend', '<span class="nav-switch" aria-hidden="true"></span>');
    const sync = () => {
      const dark = window.Theme ? Theme.current() === 'dark' : false;
      b.setAttribute('aria-pressed', String(dark));
      b.title = t(dark ? '切换到浅色模式' : '切换到深色模式');
      const f = b.querySelector('.nav-face');
      f.querySelector('.nav-ico')?.remove();
      f.insertAdjacentHTML('afterbegin', dark ? SUN : MOON);
    };
    sync();
    b.addEventListener('click', () => window.Theme?.toggle());
    window.Theme?.onChange(sync);
    nav.appendChild(b);
  }

  // 手机抽屉：顶栏右边一个菜单按钮，点开从右侧滑出；点遮罩、按 Esc、点关闭都能收起
  // 和 style.css、tour.js 的抽屉断点一致：窄屏，或者横过来的触屏手机（高度很矮）。
  // iPad 不论横竖都用电脑版顶栏。
  const MOBILE = matchMedia('(max-width: 700px), (hover: none) and (pointer: coarse) and (max-height: 500px)');
  function drawer(top, nav) {
    nav.id = nav.id || 'site-nav';
    const burger = document.createElement('button');
    burger.type = 'button';
    burger.className = 'nav-burger';
    burger.setAttribute('aria-controls', nav.id);
    burger.setAttribute('aria-expanded', 'false');
    burger.setAttribute('aria-label', t('打开菜单'));
    burger.setAttribute('data-no-i18n', '');
    burger.innerHTML = MENU;
    top.appendChild(burger);

    const head = document.createElement('div');
    head.className = 'nav-head';
    head.setAttribute('data-no-i18n', '');
    head.innerHTML = `<span class="nav-head-title"></span><button type="button" class="nav-close">${CLOSE}</button>`;
    head.querySelector('.nav-head-title').textContent = t('菜单');
    const close = head.querySelector('.nav-close');
    close.setAttribute('aria-label', t('关闭菜单'));
    nav.prepend(head);

    const scrim = document.createElement('div');
    scrim.className = 'nav-scrim';
    document.body.appendChild(scrim);

    const root = document.documentElement;
    const isOpen = () => root.classList.contains('nav-open');
    const setOpen = (open, { focus = true } = {}) => {
      if (open === isOpen()) return;
      root.classList.toggle('nav-open', open);
      burger.setAttribute('aria-expanded', String(open));
      if (open) {
        nav.setAttribute('role', 'dialog');
        nav.tabIndex = -1;
        nav.setAttribute('aria-modal', 'true');
        nav.setAttribute('aria-label', t('菜单'));
        // 等滑入开始后再聚焦，避免浏览器为了显示焦点把抽屉瞬间拉进来
        // 焦点先放在抽屉本身（不画焦点框），按 Tab 再进入第一项
        if (focus) setTimeout(() => nav.focus({ preventScroll: true }), 60);
      } else {
        ['role', 'aria-modal', 'aria-label', 'tabindex'].forEach((a) => nav.removeAttribute(a));
        if (focus) burger.focus({ preventScroll: true });
      }
    };
    burger.addEventListener('click', () => setOpen(true));
    close.addEventListener('click', () => setOpen(false));
    scrim.addEventListener('click', () => setOpen(false));
    nav.addEventListener('click', (e) => { if (e.target.closest('a[href]')) setOpen(false, { focus: false }); });
    document.addEventListener('keydown', (e) => {
      if (!isOpen()) return;
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); return; }
      if (e.key !== 'Tab') return;
      // 焦点留在抽屉里
      const items = [...nav.querySelectorAll('a[href], button:not([disabled])')].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    // 转成横屏或拉宽窗口到电脑布局时，自动收起
    MOBILE.addEventListener('change', () => { if (!MOBILE.matches) setOpen(false, { focus: false }); });
    // 刚加载时不要播放「收起」的过渡
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('nav-ready')));
  }

  function run() {
    const top = document.querySelector('.top');
    const nav = document.querySelector('.top .topnav');
    if (!nav) return;
    themeButton(nav);
    drawer(top, nav);
    const apply = () => {
      nav.querySelectorAll(':scope > a').forEach(decorate);
      decorateBadge(nav);
    };
    apply();
    new MutationObserver(apply).observe(nav, { childList: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
  else run();
})();
