// 题目文字怎么显示：做题页、模考、错题本、解析共用。
window.QuestionView = (() => {
  const { esc } = Kit;
  // 同词同义题（“most nearly mean”）：文中考的词下划线并加粗，和 Bluebook 一致
  const wic = (q) => (/most nearly mean/i.test(q.question || '') ? ' wic' : '');
  // 文章里写 __文字__ 会显示成下划线
  const rich = (s) => esc(s).replace(/(?<!_)__([^_\n][^_]*?)__(?!_)/g, '<u>$1</u>');
  // 题目配图（图片路径）
  const fig = (q) => (q && q.figure ? `<figure class="qfig"><img src="${esc(q.figure)}" alt="${esc(q.figure_alt || 'Figure')}" loading="lazy"></figure>` : '');
  // LaTeX 公式。没有加载 KaTeX 的页面（错题本）什么都不做
  function renderMath(el) {
    if (!window.renderMathInElement) return;
    renderMathInElement(el, {
      delimiters: [{ left: '\\(', right: '\\)', display: false }, { left: '\\[', right: '\\]', display: true }],
      throwOnError: false,
    });
  }
  return { wic, rich, fig, renderMath };
})();
