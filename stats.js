// 学习数据的统一口径。首页、看板、做题页、题型页、错题本都从这里取数，保证同一个数字在每一页都一样。
// 只读 localStorage，不改任何已有记录。
//
// 数据来源
//   sat-answers-v1         练习页的每次作答 { id, ans, ok, t, ... }
//   sat-mock-attempts-v1   模考和诊断，每次一条，detail 里每道题 { q: { id, ... }, ans, ok, at }
//   sat-progress-v1        每道题「做过几次、最后一次对不对」。只用来补上没有作答明细的老记录
//
// 口径（2026-12-12 Gary 确认）
//   空白作答：记录里有 ans 字段，而且是 null 或空字符串。模考交卷时没作答的题就是空白。空白不算「做过」，也不算「做错」。
//     很早的练习记录没有 ans 字段（2026-12 加试点账号之前），那些是真作答，照常算。
//   做过的题（answered）：至少有一次非空白作答的不同题目数。演示模考（demo.json / demo- 开头）不算。
//   作答次数（answers）：全部非空白作答，包括重做。
//   首次正确率（first-try accuracy）：每道题按时间排在最前面的那次非空白作答，答对的题数 ÷ 有首次作答的题数。
//     之后重做对了也不改变首次结果。少于 MIN_N 道题时不显示百分比。
//   待复习（to review）：最近一次非空白作答是错的题。
//   老记录：sat-progress-v1 里有、但没有任何作答明细的题，算「做过」，待复习看 lastCorrect，
//     不知道第一次对不对，所以不进首次正确率的样本。
//   全空白的模考：交了卷但一道都没答。单独列出来，用来在首页说明为什么这些题没算进去。
(() => {
  const MIN_N = 10;
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const isBlank = (ans) => ans == null || (typeof ans === 'string' && ans.trim() === '');
  const blankRec = (r, k) => Object.prototype.hasOwnProperty.call(r, k) && isBlank(r[k]);
  const isDemo = (id, file) => file === 'demo.json' || /^demo-/.test(String(id || ''));

  // 每道题的全部作答（含空白），按时间排好：Map<id, [{ t, ok, ans, blank, src, n }]>
  function history() {
    const map = new Map();
    let n = 0; // 同一时间的记录保持写入顺序
    const add = (id, r) => {
      if (!id) return;
      if (!map.has(id)) map.set(id, []);
      map.get(id).push({ ...r, n: n++ });
    };
    for (const a of read('sat-answers-v1', [])) {
      if (!a || isDemo(a.id)) continue;
      add(a.id, { t: a.t || 0, ok: !!a.ok, ans: a.ans, blank: blankRec(a, 'ans'), src: 'practice', domain: a.domain, skill: a.skill });
    }
    for (const m of read('sat-mock-attempts-v1', [])) {
      if (!m || m.file === 'preview') continue;
      for (const d of m.detail || []) {
        const id = d?.q?.id;
        if (isDemo(id, m.file)) continue;
        add(id, { t: d.at || m.at || 0, ok: !!d.ok, ans: d.ans, blank: blankRec(d, 'ans'), src: 'mock', domain: d.q.domain, skill: d.q.skill });
      }
    }
    for (const list of map.values()) list.sort((a, b) => a.t - b.t || a.n - b.n);
    return map;
  }

  // 一道题的状态：first / last 都只看非空白作答
  function questionState(list) {
    const real = list.filter((r) => !r.blank);
    if (!real.length) return null;
    return { first: real[0], last: real[real.length - 1], answers: real.length, wrongEver: real.some((r) => !r.ok) };
  }

  // 全部题目的状态：Map<id, { first, last, answers, wrongEver, legacy }>
  function questions() {
    const out = new Map();
    const hist = history();
    for (const [id, list] of hist) {
      const s = questionState(list);
      if (s) out.set(id, s);
    }
    // 没有任何作答明细的老记录
    const progress = read('sat-progress-v1', {});
    for (const [id, p] of Object.entries(progress)) {
      if (!p || hist.has(id) || isDemo(id)) continue;
      if (p.lastCorrect !== true && p.lastCorrect !== false) continue;
      out.set(id, { first: null, last: { ok: p.lastCorrect, t: 0, src: 'legacy' }, answers: p.tries || 1, wrongEver: p.lastCorrect === false, legacy: true });
    }
    return out;
  }

  // 交了卷但全空白的模考
  function blankTests() {
    return read('sat-mock-attempts-v1', [])
      .filter((m) => m && m.file !== 'demo.json' && m.file !== 'preview' && (m.detail || []).length && m.detail.every((d) => blankRec(d, 'ans')))
      .map((m) => ({ title: m.title || '', at: m.at || 0, n: m.detail.length }));
  }

  function summary() {
    const qs = questions();
    let answers = 0, firstN = 0, firstOk = 0;
    const review = [];
    for (const [id, s] of qs) {
      answers += s.legacy ? 0 : s.answers;
      if (s.first) { firstN += 1; if (s.first.ok) firstOk += 1; }
      if (s.last.ok === false) review.push(id);
    }
    const legacyAnswers = [...qs.values()].filter((s) => s.legacy).reduce((a, s) => a + s.answers, 0);
    return {
      answered: qs.size,
      answers: answers + legacyAnswers,
      firstTry: { ok: firstOk, n: firstN, pct: firstN >= MIN_N ? Math.round((firstOk / firstN) * 100) : null },
      toReview: review.length,
      review,
      blankTests: blankTests(),
      minN: MIN_N,
    };
  }

  // 待复习的题目 id 集合
  const reviewSet = () => new Set(summary().review);

  // 看板用的逐条作答记录（去掉空白）：和以前 answerRecords 一样的字段
  function realAnswers() {
    const out = [];
    for (const a of read('sat-answers-v1', [])) if (a && !isDemo(a.id) && !blankRec(a, 'ans')) out.push(a);
    return out;
  }

  window.Stats = { MIN_N, isBlank, blankRec, isDemo, history, questions, summary, reviewSet, blankTests, realAnswers };
})();
