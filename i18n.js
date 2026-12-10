// 中英文切换。放在每个页面的 <head> 里最先加载。
// 原理：页面原本写的是中文；切换到英文时，把页面上每段中文按 EN 词典换成英文。
// 后来由 JavaScript 动态加进页面的文字也会自动翻译（MutationObserver）。
// 带变量的句子在代码里用 I18N.t('已做 {n} 题', { n: 3 })。
// 新增界面文字时，记得在 i18n-en.js 里加对应的英文。
window.I18N = (() => {
  const KEY = 'sat-lang';
  // 界面语言来自学习偏好（prefs.js 的 sat-prefs-v1 里的 ui_language），没有时看旧的 sat-lang，都没有就用英文
  let lang = 'en';
  try {
    const p = JSON.parse(localStorage.getItem('sat-prefs-v1') || 'null');
    lang = (p?.ui_language || localStorage.getItem(KEY)) === 'zh' ? 'zh' : 'en';
  } catch {}
  // 页面可以固定语言：<html data-lang="en">。做题页固定英文，模拟真实考试
  const forced = document.documentElement.dataset.lang;
  if (forced === 'en' || forced === 'zh') lang = forced;
  const EN = window.I18N_EN || {};
  const CJK = /[㐀-鿿]/;
  const missing = new Set(); // 调试用：英文模式下没翻译到的中文

  // 翻译一句话，{name} 会被 vars 里的值替换
  function t(s, vars) {
    let out = s;
    if (lang === 'en') {
      if (EN[s] !== undefined) out = EN[s];
      else if (CJK.test(s)) missing.add(s);
    }
    if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
    return out;
  }

  // 翻译一个文字节点，保留前后空格
  function fixText(node) {
    const v = node.nodeValue;
    const key = v.trim();
    if (!key || !CJK.test(key)) return;
    const tr = t(key);
    if (tr !== key) node.nodeValue = v.replace(key, tr);
  }
  const ATTRS = ['placeholder', 'aria-label', 'title'];
  function fixEl(el) {
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v && CJK.test(v)) { const tr = t(v.trim()); if (tr !== v.trim()) el.setAttribute(a, tr); }
    }
    // 中文和链接混排的段落：在元素上写 data-en="英文 HTML"，整段替换
    if (el.hasAttribute('data-en')) el.innerHTML = el.getAttribute('data-en');
  }
  function walk(root) {
    if (root.nodeType === 3) { if (!root.parentElement?.closest('.katex, script, style, [data-no-i18n]')) fixText(root); return; }
    if (root.nodeType !== 1 || root.closest?.('.katex, script, style, [data-no-i18n]')) return;
    fixEl(root);
    const it = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeType === 1 && n.matches('.katex, script, style, [data-no-i18n]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let n;
    while ((n = it.nextNode())) (n.nodeType === 3 ? fixText(n) : fixEl(n));
  }

  // 改界面语言：同时改学习偏好里的 ui_language（登录的人会同步到云端），然后重新打开页面
  function setLang(l) {
    if (window.Prefs) window.Prefs.set({ ui_language: l });
    else try { localStorage.setItem(KEY, l); } catch {}
    location.reload();
  }

  // 切换按钮：放进每个页面的顶栏
  function addSwitch() {
    const top = document.querySelector('.top');
    if (!top || top.querySelector('.lang') || forced) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lang';
    b.setAttribute('data-no-i18n', '');
    b.textContent = lang === 'en' ? '中文' : 'EN';
    b.setAttribute('aria-label', lang === 'en' ? 'Switch to Chinese' : 'Switch to English');
    b.addEventListener('click', () => setLang(lang === 'en' ? 'zh' : 'en'));
    top.appendChild(b);
  }

  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  if (lang === 'en') {
    new MutationObserver((muts) => {
      for (const m of muts) m.addedNodes.forEach(walk);
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
  document.addEventListener('DOMContentLoaded', () => {
    if (lang === 'en') { walk(document.body); document.title = t(document.title); }
    addSwitch();
  });

  return { t, lang: () => lang, setLang, missing };
})();
