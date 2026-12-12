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

  // ---------- 题型和能力分（看板和首页共用） ----------
  // w：占这一科的比例，qs：每次考试大约几道题（College Board 公布的考试结构）
  const DOMAINS = [
    { code: 'information_and_ideas', short: '信息与观点', sec: 'reading_writing', name: '信息与观点', w: 0.26, qs: '12–14' },
    { code: 'craft_and_structure', short: '写作手法', sec: 'reading_writing', name: '写作手法与结构', w: 0.28, qs: '13–15' },
    { code: 'expression_of_ideas', short: '观点表达', sec: 'reading_writing', name: '观点表达', w: 0.20, qs: '8–12' },
    { code: 'standard_english_conventions', short: '英语规范', sec: 'reading_writing', name: '标准英语规范', w: 0.26, qs: '11–15' },
    { code: 'algebra', short: '代数', sec: 'math', name: '代数', w: 0.35, qs: '13–15' },
    { code: 'advanced_math', short: '高级数学', sec: 'math', name: '高级数学', w: 0.35, qs: '13–15' },
    { code: 'problem_solving_data_analysis', short: '数据分析', sec: 'math', name: '问题解决与数据分析', w: 0.15, qs: '5–7' },
    { code: 'geometry_trigonometry', short: '几何三角', sec: 'math', name: '几何与三角', w: 0.15, qs: '5–7' },
  ];
  // 题目难度：简单 -1、中等 0、难 +1。用 MAP 估计（先验 N(0,1)），题少时分数会往 50 收一点，不会因为做对 2 道就显示满分。
  // 能力分 = 答对一道中等难度题的把握，0–100。
  const DIFF_B = { easy: -1, medium: 0, hard: 1 };
  function abilityOf(rs) {
    if (!rs.length) return null;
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
    return Math.round(100 / (1 + Math.exp(-th)));
  }
  // 正式考试的平均节奏：阅读和写作 32 分钟 27 题 ≈ 71 秒；数学 35 分钟 22 题 ≈ 95 秒
  const PACE = { reading_writing: 1920 / 27, math: 2100 / 22 };
  const skillLink = (code) => 'practice.html#skill-' + code.replace(/_/g, '-');
  const domainLink = (code) => 'practice.html#' + code.replace(/_/g, '-');

  // 所有非空白作答（练习 + 模考），带题型和难度。bank：题库 { id: 题目 }，用来补老记录缺的技能和难度（可以不传）
  function records(bank = {}) {
    const out = [];
    for (const a of realAnswers()) out.push({ id: a.id, domain: a.domain || bank[a.id]?.domain, skill: a.skill || bank[a.id]?.skill, diff: a.diff || bank[a.id]?.difficulty, ok: !!a.ok });
    for (const m of read('sat-mock-attempts-v1', [])) {
      if (!m || m.file === 'demo.json' || m.file === 'preview') continue;
      for (const d of m.detail || []) if (d?.q && !blankRec(d, 'ans')) out.push({ id: d.q.id, domain: d.q.domain, skill: d.q.skill, diff: d.q.difficulty, ok: !!d.ok });
    }
    return out.filter((r) => r.domain);
  }
  // 先练哪个题型：能力分离目标差多少 × 题型占比（和看板的「今天的优先任务」同一条规则）
  function benchmark() {
    const target = read('sat-dashboard-v1', {}).target;
    return Math.max(30, Math.min(95, Math.round(((target || 1400) / 2 - 200) / 6)));
  }
  function domainStats(recs) {
    const out = {};
    for (const d of DOMAINS) {
      const rs = recs.filter((r) => r.domain === d.code);
      out[d.code] = { n: rs.length, ok: rs.filter((r) => r.ok).length, ability: abilityOf(rs) };
    }
    return out;
  }
  const priorityOf = (d, v) => (v && v.n >= 3 && v.ability != null ? Math.max(0, benchmark() - v.ability) * d.w : 0);
  function weakestSkillIn(dcode, recs) {
    const list = (window.SAT_SKILLS || []).filter((k) => k.domain === dcode)
      .map((k) => { const rs = recs.filter((r) => r.skill === k.code); return { k, n: rs.length, a: abilityOf(rs) }; })
      .filter((x) => x.n >= 2).sort((a, b) => a.a - b.a);
    return list[0]?.k || null;
  }
  function practiceStep(d, recs) {
    const sk = weakestSkillIn(d.code, recs);
    return { kind: 'practice', n: 5, domain: d, skill: sk, href: sk ? skillLink(sk.code) : domainLink(d.code),
      min: Math.max(10, Math.ceil((5 * PACE[d.sec] * 1.5) / 60 / 5) * 5) };
  }

  // 下一步做什么：只用真实数据，一次只给一个。
  //   1. 还该做诊断（和看板同一个条件）→ 诊断，数学优先
  //   2. 有待复习的题 → 先复习最多 5 道（今天已经复习够这一批就跳到 3）
  //   3. 有弱项（某题型至少 3 道真实作答）→ 在最弱的技能上练 5 道
  //   4. 都没有 → 在占比最大、还没做够 3 题的题型上练 5 道
  function nextAction(bank) {
    const s = summary();
    const cfg = read('sat-dashboard-v1', {});
    const attempts = read('sat-mock-attempts-v1', []);
    const diags = attempts.filter((a) => a && a.diagnostic);
    const done = (k) => diags.some((a) => (a.detail || []).some((d) => d.sec === k) || a.scores?.[k] != null);
    const dm = done('math'), dr = done('reading_writing');
    const showDiag = !cfg.hideOnboard && !(cfg.scores || []).length && !(dm && dr) && !(!diags.length && s.answers >= 20);
    if (showDiag) return { kind: 'diagnostic', section: dm ? 'reading_writing' : 'math', href: dm ? 'mock.html#diagnostic-rw' : 'mock.html#diagnostic-math', n: dm ? 27 : 22, min: dm ? 32 : 35 };
    const recs = records(bank);
    if (s.toReview) {
      const n = Math.min(5, s.toReview);
      const reviewedToday = window.Goals ? Goals.today('reviews') : 0;
      if (reviewedToday < n) {
        const set = new Set(s.review), cnt = {};
        const hist = history();
        for (const id of set) { const dom = (hist.get(id) || []).find((r) => r.domain)?.domain || bank?.[id]?.domain; if (dom) cnt[dom] = (cnt[dom] || 0) + 1; }
        const top = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
        return { kind: 'review', n, total: s.toReview, domain: DOMAINS.find((d) => d.code === top) || null, href: 'mistakes.html#review', min: Math.max(5, Math.ceil((n * 3) / 5) * 5) };
      }
    }
    const acc = domainStats(recs);
    const prio = DOMAINS.filter((d) => priorityOf(d, acc[d.code]) > 0).sort((a, b) => priorityOf(b, acc[b.code]) - priorityOf(a, acc[a.code]));
    if (prio[0]) return { ...practiceStep(prio[0], recs), why: 'weak' };
    const d = DOMAINS.filter((x) => acc[x.code].n < 3).sort((a, b) => b.w - a.w)[0];
    if (d) return { ...practiceStep(d, []), skill: null, href: domainLink(d.code), why: 'sample' };
    return { kind: 'practice', n: 5, domain: null, skill: null, href: 'section.html', min: 10, why: 'more' };
  }

  window.Stats = { MIN_N, isBlank, blankRec, isDemo, history, questions, summary, reviewSet, blankTests, realAnswers,
    DOMAINS, abilityOf, PACE, records, domainStats, nextAction };
})();
