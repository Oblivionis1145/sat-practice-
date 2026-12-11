// 长列表的轻量滚动显现：单词本、今天的目标、看板任务这类一行一行重复的项目，
// 滚到眼前时从下方 8px 淡入，同一批错开 40ms。
// - 只在页面第一次画出列表时给首屏的几行一个入场；之后搜索、翻页、筛选重画列表时，首屏的行直接显示，不闪
// - 要求减少动效的系统上什么都不做，内容始终可见
(() => {
  const SEL = '.wordlist > .witem, ul.goals > li, #tasks > li, #focus > li';
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
  const t0 = performance.now();
  const FIRST_PAINT_MS = 1500;

  const io = new IntersectionObserver((entries) => {
    let n = 0;
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      e.target.style.setProperty('--rv-d', `${Math.min(n++, 6) * 40}ms`);
      e.target.classList.add('rv-in');
    }
  }, { rootMargin: '0px 0px -4% 0px' });

  const done = (e) => {
    const el = e.target;
    if (!el.classList.contains('rv-in') || e.animationName !== 'rv') return;
    el.classList.remove('rv', 'rv-in');
    el.style.removeProperty('--rv-d');
  };
  document.addEventListener('animationend', done, true);
  document.addEventListener('animationcancel', done, true);

  function take(el) {
    if (el.dataset.rv) return;
    el.dataset.rv = '1';
    const r = el.getBoundingClientRect();
    const onScreen = r.height > 0 && r.top < innerHeight && r.bottom > 0;
    if (onScreen && performance.now() - t0 > FIRST_PAINT_MS) return;
    el.classList.add('rv');
    io.observe(el);
  }
  const scan = (node) => {
    if (node.nodeType !== 1) return;
    if (node.matches(SEL)) take(node);
    node.querySelectorAll(SEL).forEach(take);
  };

  const start = () => {
    scan(document.body);
    new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach(scan)))
      .observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
