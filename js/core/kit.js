// 每个文件都要用的几个小工具。在 i18n.js 后面加载。
window.Kit = (() => {
  const $ = (id) => document.getElementById(id);
  // 放进 HTML 之前转义
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 翻译界面文字；没有加载 i18n.js 的页面（后台）直接用中文原文，只替换 {变量}
  const t = (s, v) => (window.I18N ? I18N.t(s, v) : s.replace(/\{(\w+)\}/g, (m, k) => v?.[k] ?? m));
  return { $, esc, t };
})();
