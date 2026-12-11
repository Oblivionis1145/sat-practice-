// 做题页和模考页共用的考试工具：公式表、Desmos 计算器、可拖动的左右分隔条。
// 页面里需要有这些 id：calc、calc-body、calc-btn、calc-close、ref-body、xmain、divider、pane-left、pane-right
window.ExamTools = (() => {
  // Desmos 计算器的 API 密钥。下面这个是 Desmos 文档里的演示密钥，只能用来测试。
  // 正式上线前请到 https://www.desmos.com/my-api 申请自己的密钥，替换掉它。
  const DESMOS_API_KEY = '86c3c406bf5d46a1afe909f59bfe600a';
  const DESMOS_VERSION = 'v1.12';

  const $ = (id) => document.getElementById(id);
  const t = (s, v) => I18N.t(s, v);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function renderMath(el) {
    if (window.renderMathInElement) {
      renderMathInElement(el, {
        delimiters: [{ left: '\\(', right: '\\)', display: false }, { left: '\\[', right: '\\]', display: true }],
        throwOnError: false,
      });
    }
  }

  // ---------- 公式表（按考试公式表的排版：图形 + 公式，图形是本站自己画的 SVG） ----------
  const L = (x, y, s, extra = '') => `<text x="${x}" y="${y}" ${extra}>${s}</text>`;
  const SQ = (x, y, dx = 9, dy = -9) => `<path d="M${x + dx} ${y} v${dy} h${-dx}" fill="none" stroke-width="1.5"/>`; // 直角符号
  const FIGS = [
    // 第一行
    { svg: `<circle cx="60" cy="55" r="40"/><line x1="60" y1="55" x2="100" y2="55"/><circle cx="60" cy="55" r="3.5" class="fill"/>${L(80, 47, 'r')}`,
      f: ['A = \\pi r^2', 'C = 2\\pi r'] },
    { svg: `<rect x="15" y="30" width="95" height="50"/>${L(60, 22, 'ℓ')}${L(118, 60, 'w')}`, f: ['A = \\ell w'] },
    { svg: `<path d="M10 95 L55 15 L105 95 Z"/><line x1="55" y1="15" x2="55" y2="95" stroke-dasharray="4 3"/>${SQ(55, 95)}${L(60, 55, 'h')}${L(55, 112, 'b')}`,
      f: ['A = \\tfrac{1}{2} bh'] },
    { svg: `<path d="M25 15 L25 95 L105 95 Z"/>${SQ(25, 95)}${L(12, 58, 'b')}${L(70, 50, 'c')}${L(62, 112, 'a')}`, f: ['c^2 = a^2 + b^2'] },
    { wide: true,
      svg: `<path d="M8 95 L135 95 L135 22 Z"/>${SQ(135, 95, -9)}${L(55, 52, '2x')}${L(142, 62, 'x')}${L(52, 113, 'x√3')}${L(40, 90, '30°', 'class="sm"')}${L(108, 40, '60°', 'class="sm"')}
            <path d="M180 15 L180 95 L255 95 Z"/>${SQ(180, 95)}${L(168, 58, 's')}${L(214, 112, 's')}${L(222, 48, 's√2')}${L(184, 32, '45°', 'class="sm"')}${L(222, 90, '45°', 'class="sm"')}`,
      caption: '特殊直角三角形' },
    // 第二行
    { svg: `<path d="M10 45 L80 45 L80 95 L10 95 Z"/><path d="M10 45 L35 22 L105 22 L80 45 M105 22 L105 72 L80 95"/>${L(112, 50, 'h')}${L(95, 95, 'w')}${L(42, 112, 'ℓ')}`,
      f: ['V = \\ell wh'] },
    { svg: `<ellipse cx="60" cy="28" rx="45" ry="13"/><path d="M15 28 L15 85 A45 13 0 0 0 105 85 L105 28"/><line x1="60" y1="28" x2="90" y2="18"/><circle cx="60" cy="28" r="3.5" class="fill"/>${L(78, 16, 'r')}${L(112, 62, 'h')}`,
      f: ['V = \\pi r^2 h'] },
    { svg: `<circle cx="60" cy="55" r="42"/><path d="M18 55 A42 11 0 0 0 102 55" /><path d="M18 55 A42 11 0 0 1 102 55" stroke-dasharray="4 3"/><line x1="60" y1="55" x2="102" y2="55"/><circle cx="60" cy="55" r="3.5" class="fill"/>${L(80, 40, 'r')}`,
      f: ['V = \\tfrac{4}{3}\\pi r^3'] },
    { svg: `<path d="M20 90 L60 10 L100 90"/><ellipse cx="60" cy="90" rx="40" ry="11"/><line x1="60" y1="10" x2="60" y2="90" stroke-dasharray="4 3"/><line x1="60" y1="90" x2="100" y2="90"/>${SQ(60, 90)}${L(64, 50, 'h')}${L(80, 86, 'r')}`,
      f: ['V = \\tfrac{1}{3}\\pi r^2 h'] },
    { svg: `<path d="M10 88 L80 88 L110 68 M10 88 L62 8 L80 88 M62 8 L110 68"/><path d="M10 88 L40 68 L110 68 M40 68 L62 8" stroke-dasharray="4 3"/><line x1="62" y1="8" x2="60" y2="78" stroke-dasharray="4 3"/>${L(66, 48, 'h')}${L(100, 88, 'w')}${L(42, 106, 'ℓ')}`,
      f: ['V = \\tfrac{1}{3} \\ell wh'] },
  ];
  function renderRef() {
    if ($('ref-body').dataset.done) return;
    $('ref-body').innerHTML = `<div class="ref-grid">${FIGS.map((g) => `
        <figure class="${g.wide ? 'wide' : ''}">
          <svg viewBox="0 0 ${g.wide ? 265 : 125} 120" role="img" aria-hidden="true">${g.svg}</svg>
          <figcaption>${g.f ? g.f.map((f) => `<span>\\(${f}\\)</span>`).join('') : esc(t(g.caption))}</figcaption>
        </figure>`).join('')}</div>
      <p class="ref-notes">${esc(t('一个圆的弧的度数是 360。'))}<br>${esc(t('一个圆的弧的弧度数是 2π。'))}<br>${esc(t('三角形各角度数之和是 180。'))}</p>`;
    renderMath($('ref-body'));
    $('ref-body').dataset.done = '1';
  }

  // ---------- Desmos 计算器 ----------
  let desmosLoading = null, calcKind = 'graphing', calcObj = null;
  function loadDesmos() {
    if (window.Desmos) return Promise.resolve();
    if (!desmosLoading) {
      desmosLoading = new Promise((ok, fail) => {
        const s = document.createElement('script');
        s.src = `https://www.desmos.com/api/${DESMOS_VERSION}/calculator.js?apiKey=${DESMOS_API_KEY}`;
        s.onload = ok; s.onerror = fail;
        document.head.appendChild(s);
      });
    }
    return desmosLoading;
  }
  async function openCalc() {
    $('calc').hidden = false;
    document.body.classList.add('calc-open');
    $('calc-btn').classList.add('on');
    try {
      await loadDesmos();
      if (!calcObj) makeCalc();
    } catch {
      desmosLoading = null;
      $('calc-body').innerHTML = `<p class="calc-msg">${esc(t('Desmos 计算器加载失败。需要联网，并且在预览页面里无法加载，上线后才能使用。'))}</p>
        <a class="calc-link" href="https://www.desmos.com/calculator">${esc(t('在新窗口打开 Desmos'))}</a>`;
    }
  }
  function makeCalc() {
    if (calcObj) calcObj.destroy();
    $('calc-body').innerHTML = '';
    const el = document.createElement('div');
    el.className = 'desmos';
    $('calc-body').appendChild(el);
    const lang = I18N.lang() === 'en' ? 'en' : 'zh-CN';
    calcObj = calcKind === 'graphing'
      ? Desmos.GraphingCalculator(el, { language: lang, settingsMenu: false, expressionsCollapsed: false })
      : Desmos.ScientificCalculator(el, { language: lang });
  }
  function closeCalc() {
    $('calc').hidden = true;
    document.body.classList.remove('calc-open');
    $('calc-btn').classList.remove('on');
  }
  function initCalc() {
  $('calc-btn').addEventListener('click', () => ($('calc').hidden ? openCalc() : closeCalc()));
  $('calc-close').addEventListener('click', closeCalc);
  document.querySelector('.calc-head .seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-calc]'); if (!b || b.dataset.calc === calcKind) return;
    calcKind = b.dataset.calc;
    document.querySelectorAll('[data-calc]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    if (window.Desmos) makeCalc();
  });
  }

  // ---------- 拖动中间分隔条 ----------
  function initDivider() {
    const main = $('xmain'), div = $('divider');
    let drag = false;
    // 拖到正中间附近（±2%）立刻吸附到 50%，不做过渡
    const setSplit = (pct) => { if (Math.abs(pct - 50) < 2) pct = 50; main.style.setProperty('--split', Math.min(75, Math.max(25, pct)) + '%'); };
    div.addEventListener('pointerdown', (e) => { drag = true; div.setPointerCapture(e.pointerId); });
    div.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const left = $('pane-left').getBoundingClientRect().left;
      const right = $('pane-right').getBoundingClientRect().right;
      setSplit(((e.clientX - left) / (right - left)) * 100);
    });
    div.addEventListener('pointerup', () => { drag = false; });
    div.addEventListener('keydown', (e) => {
      const cur = parseFloat(getComputedStyle(main).getPropertyValue('--split')) || 50;
      if (e.key === 'ArrowLeft') setSplit(cur - 5);
      if (e.key === 'ArrowRight') setSplit(cur + 5);
    });
  }


  let inited = false;
  function init() { if (inited) return; inited = true; initCalc(); initDivider(); }
  // 换题时如果公式表需要重新渲染（比如语言变了）可以调用 resetRef
  return { init, renderRef, closeCalc, openCalc, renderMath, resetRef: () => { delete $('ref-body').dataset.done; } };
})();
