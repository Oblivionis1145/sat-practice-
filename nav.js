// 顶栏导航：每个链接换成图标。电脑上鼠标悬停（或键盘聚焦）时展开成「图标 + 文字」，手机上只显示图标。
// 文字仍然留在链接里（视觉上收起），读屏软件照样能读到。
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
  const page = (a) => (a.getAttribute('href') || '').split(/[?#]/)[0].split('/').pop();

  function decorate(a) {
    if (a.classList.contains('nav-item')) return;
    const icon = ICONS[page(a)];
    if (!icon) return;
    const label = document.createElement('span');
    label.className = 'nav-label';
    while (a.firstChild) label.appendChild(a.firstChild); // 搬动原来的文字节点，翻译照常生效
    a.classList.add('nav-item');
    a.insertAdjacentHTML('afterbegin', icon);
    a.appendChild(label);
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

  function run() {
    const nav = document.querySelector('.top .topnav');
    if (!nav) return;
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
