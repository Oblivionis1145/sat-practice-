// 水墨晕染：解析出现时，文字先轻微模糊再变清楚，逐字（英文逐词）错开出场。
// 只拆纯文本，公式（KaTeX）和按钮不动；动画结束后还原成原来的文字节点，不影响选中和复制。
window.Ink = (() => {
  const SEG = /[　-〿㐀-鿿＀-￯]|[^\s　-〿㐀-鿿＀-￯]+\s*|\s+/g;
  const SKIP = '.katex, .MathJax, button, svg, code, input, select, textarea';
  function reveal(root) {
    if (!root || root.dataset.inking) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const nodes = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeValue.trim() && !n.parentElement.closest(SKIP) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    while (w.nextNode()) nodes.push(w.currentNode);
    if (!nodes.length) return;
    const parts = nodes.map((n) => n.nodeValue.match(SEG) || []);
    const total = parts.reduce((a, p) => a + p.length, 0);
    // 每个字错开约 24ms；字多时压缩间隔，整段最多约 1.1 秒出齐
    const step = Math.max(4, Math.min(24, 1100 / total));
    root.style.setProperty('--ink-step', step.toFixed(1) + 'ms');
    root.dataset.inking = '1';
    let i = 0;
    const wraps = nodes.map((n, k) => {
      const box = document.createElement('span');
      for (const seg of parts[k]) {
        if (!seg.trim()) { box.appendChild(document.createTextNode(seg)); continue; }
        const c = document.createElement('span');
        c.className = 'ink-c'; c.style.setProperty('--i', i++); c.textContent = seg;
        box.appendChild(c);
      }
      n.replaceWith(box);
      return [box, n];
    });
    setTimeout(() => {
      wraps.forEach(([box, n]) => box.isConnected && box.replaceWith(n));
      delete root.dataset.inking; root.style.removeProperty('--ink-step');
    }, step * i + 600);
  }
  return { reveal };
})();
