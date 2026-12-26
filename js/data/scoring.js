// 判分和能力分的公式。做题页、模考、看板共用。
window.Scoring = (() => {
  const norm = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();
  const toNum = (x) => { const s = norm(x); if (/^-?\d+\/\d+$/.test(s)) { const [n, d] = s.split('/'); return Number(n) / Number(d); } return Number(s); };

  // 答案对不对。numeric：填空题数值相等也算对（1/2 和 0.5）。
  // 现在模考用 true，做题页用 false（只认题库 acceptable_answers 里列出的写法）
  function isCorrect(q, ans, { numeric = true } = {}) {
    if (ans == null || ans === '') return false;
    if (q.type === 'multiple_choice') return ans === q.answer;
    return (q.acceptable_answers || [q.answer]).some((x) => norm(x) === norm(ans)
      || (numeric && !isNaN(toNum(x)) && Math.abs(toNum(x) - toNum(ans)) < 1e-4));
  }

  // 能力分：答对一道中等难度题的把握，0–100（没有取整）。rs：[{ ok, diff }]，至少一条
  // 题目难度：简单 -1、中等 0、难 +1。用 MAP 估计（先验 N(0,1)），题少时分数会往 50 收一点，不会因为做对 2 道就显示满分
  const DIFF_B = { easy: -1, medium: 0, hard: 1 };
  function ability(rs) {
    let th = 0;
    for (let k = 0; k < 30; k++) {
      let g = -th, h = -1;
      for (const r of rs) {
        const p = 1 / (1 + Math.exp(-(th - (DIFF_B[r.diff] ?? 0))));
        g += (r.ok ? 1 : 0) - p; h -= p * (1 - p);
      }
      const step = g / h; th -= step;
      if (Math.abs(step) < 1e-6) break;
    }
    return 100 / (1 + Math.exp(-th));
  }
  return { isCorrect, ability };
})();
