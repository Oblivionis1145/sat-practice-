// 深浅色：默认跟随系统；用户在顶栏点过一次就记住（localStorage 的 sat-theme = light / dark）。
// 放在 <head> 最前面同步执行，页面画出来之前就定好颜色，不会先白后黑地闪一下。
window.Theme = (() => {
  const KEY = 'sat-theme';
  const root = document.documentElement;
  const sys = matchMedia('(prefers-color-scheme: dark)');
  const stored = () => { try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : null; } catch { return null; } };
  const apply = () => { const v = stored(); if (v) root.dataset.theme = v; else delete root.dataset.theme; };
  const current = () => stored() || (sys.matches ? 'dark' : 'light');
  const listeners = new Set();
  const emit = () => listeners.forEach((f) => f(current()));

  function set(v) {
    const go = () => {
      try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* 隐私模式：只改这一页 */ }
      apply();
      emit();
    };
    // 支持 View Transitions 的浏览器整页淡入淡出；不支持或要求减少动效时直接换
    if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(go);
    else go();
  }

  apply();
  sys.addEventListener('change', emit);
  // 另一个标签页切换了，这里跟着变
  addEventListener('storage', (e) => { if (e.key === KEY) { apply(); emit(); } });

  return {
    current,
    set,
    toggle: () => set(current() === 'dark' ? 'light' : 'dark'),
    onChange: (f) => listeners.add(f),
  };
})();
