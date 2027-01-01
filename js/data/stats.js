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
//   首次正确率（first-try accuracy）：只算人工审核过的题（2027-01-01 起）。每道题按时间排在最前面的那次非空白作答，答对的题数 ÷ 有首次作答的题数。
//     之后重做对了也不改变首次结果。少于 MIN_N 道题时不显示百分比。
//   待复习（to review）：最近一次非空白作答是错的题。
//   老记录：sat-progress-v1 里有、但没有任何作答明细的题，算「做过」，待复习看 lastCorrect，
//     不知道第一次对不对，所以不进首次正确率的样本。
//   全空白的模考：交了卷但一道都没答。单独列出来，用来在首页说明为什么这些题没算进去。
(() => {
  // 一组题里有几道合格的题，决定能说到什么程度（Gary 2027-01-01 定的暂行门槛，不是验证过的能力标准）：
  //   少于 5：数据不足；5–9：只写答对几道和正确率；10–19：可以说初步趋势；20 以上：可以细分
  // 合格的题：人工审核过的不同题目，每道只看第一次作答。空白、重做、没审核的题都不算。不显示能力分和预测分。
  const TIERS = [{ k: 'detail', min: 20 }, { k: 'trend', min: 10 }, { k: 'desc', min: 5 }, { k: 'none', min: 0 }];
  const tierOf = (n) => TIERS.find((x) => n >= x.min).k;
  const atLeast = (n, k) => n >= TIERS.find((x) => x.k === k).min;
  const MIN_N = 5;
  const { read, KEYS } = Store;
  const { isBlank, blankRec, isDemo } = Attempts;

  // 每道题的全部作答（含空白），按时间排好：Map<id, [{ t, ok, ans, blank, src, n, first, elig }]>。elig：题人工审核过，能用来验证掌握和分析（eligibility.js）
  function history() {
    const map = new Map();
    let n = 0; // 同一时间的记录保持写入顺序
    const add = (id, r) => {
      if (!id) return;
      if (!map.has(id)) map.set(id, []);
      map.get(id).push({ ...r, n: n++ });
    };
    for (const a of read(KEYS.answers, [])) {
      if (!a || isDemo(a.id)) continue;
      add(a.id, { t: a.t || 0, ok: !!a.ok, ans: a.ans, blank: blankRec(a, 'ans'), src: 'practice', domain: a.domain, skill: a.skill, diff: a.diff, sec: a.sec ?? null, vl: a.vl, elig: Eligibility.counts(a.id, a.t || 0) });
    }
    for (const m of read(KEYS.mockAttempts, [])) {
      if (!m || m.file === 'preview') continue;
      for (const d of m.detail || []) {
        const id = d?.q?.id;
        if (isDemo(id, m.file)) continue;
        add(id, { t: d.at || m.at || 0, ok: !!d.ok, ans: d.ans, blank: blankRec(d, 'ans'), src: 'mock', domain: d.q.domain, skill: d.q.skill, diff: d.q.difficulty, sec: d.time ?? null, at: m.at, elig: Eligibility.counts(id, d.at || m.at || 0, d.q, m.file) });
      }
    }
    const progress = read(KEYS.progress, {});
    for (const [id, list] of map) {
      list.sort((a, b) => a.t - b.t || a.n - b.n);
      // first：第一次见到这道题。有明细之前就做过的（progress 里的次数更多）不算
      list[0].first = !((progress[id]?.tries || 0) > list.filter((r) => !r.blank).length);
    }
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
    const progress = read(KEYS.progress, {});
    for (const [id, p] of Object.entries(progress)) {
      if (!p || hist.has(id) || isDemo(id)) continue;
      if (p.lastCorrect !== true && p.lastCorrect !== false) continue;
      out.set(id, { first: null, last: { ok: p.lastCorrect, t: 0, src: 'legacy' }, answers: p.tries || 1, wrongEver: p.lastCorrect === false, legacy: true });
    }
    return out;
  }

  // 交了卷但全空白的模考
  function blankTests() {
    return read(KEYS.mockAttempts, [])
      .filter((m) => m && m.file !== 'demo.json' && m.file !== 'preview' && (m.detail || []).length && m.detail.every((d) => blankRec(d, 'ans')))
      .map((m) => ({ title: m.title || '', at: m.at || 0, n: m.detail.length }));
  }

  // 分析用的样本：每道合格的题一条，只取第一次非空白作答。bank：题库 { id: 题目 }，补老记录缺的技能和难度
  function sample(bank = {}) {
    const out = [];
    for (const [id, list] of history()) {
      const r = list.find((x) => !x.blank);
      if (!r || !r.elig || !list[0].first) continue;
      const q = bank[id] || {};
      const domain = r.domain || q.domain;
      if (domain) out.push({ ...r, id, domain, skill: r.skill || q.skill, diff: r.diff || q.difficulty });
    }
    return out.sort((a, b) => a.t - b.t || a.n - b.n);
  }

  function summary() {
    const qs = questions();
    let answers = 0;
    const sm = [...history().values()].filter((l) => l[0].first).map((l) => l.find((x) => !x.blank)).filter((x) => x?.elig);
    const firstN = sm.length, firstOk = sm.filter((x) => x.ok).length;
    const review = [];
    for (const [id, s] of qs) {
      answers += s.legacy ? 0 : s.answers;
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
    for (const a of read(KEYS.answers, [])) if (a && !isDemo(a.id) && !blankRec(a, 'ans')) out.push(a);
    return out;
  }

  // ---------- 题型（看板和首页共用） ----------
  const { DOMAINS } = Catalog; // 题型列表在 catalog.js
  // 正式考试的平均节奏：阅读和写作 32 分钟 27 题 ≈ 71 秒；数学 35 分钟 22 题 ≈ 95 秒
  const PACE = { reading_writing: 1920 / 27, math: 2100 / 22 };
  const skillLink = (code) => 'practice.html#skill-' + code.replace(/_/g, '-');
  const domainLink = (code) => 'practice.html#' + code.replace(/_/g, '-');

  function domainStats(recs) {
    const out = {};
    for (const d of DOMAINS) {
      const rs = recs.filter((r) => r.domain === d.code), ok = rs.filter((r) => r.ok).length;
      out[d.code] = { n: rs.length, ok, pct: rs.length ? Math.round((ok / rs.length) * 100) : null, tier: tierOf(rs.length) };
    }
    return out;
  }
  // 先练哪个题型：第一次就做错的比例 × 题型占比。至少 10 道合格的题才比较，再少不排先后
  const priorityOf = (d, v) => (v && atLeast(v.n, 'trend') ? ((v.n - v.ok) / v.n) * d.w : 0);
  function weakestSkillIn(dcode, recs) {
    const list = SAT_SKILLS.filter((k) => k.domain === dcode)
      .map((k) => { const rs = recs.filter((r) => r.skill === k.code); return { k, n: rs.length, p: rs.filter((r) => r.ok).length / rs.length }; })
      .filter((x) => atLeast(x.n, 'trend') && x.p < 1).sort((a, b) => a.p - b.p);
    return list[0]?.k || null;
  }
  function practiceStep(d, recs) {
    const sk = weakestSkillIn(d.code, recs);
    return { kind: 'practice', n: 5, domain: d, skill: sk, href: sk ? skillLink(sk.code) : domainLink(d.code),
      min: Math.max(10, Math.ceil((5 * PACE[d.sec] * 1.5) / 60 / 5) * 5) };
  }

  const priorityList = (acc) => DOMAINS.filter((d) => priorityOf(d, acc[d.code]) > 0).sort((a, b) => priorityOf(b, acc[b.code]) - priorityOf(a, acc[a.code]));

  // 还要不要推荐诊断：两科都做过、填过成绩、学生点了「不做诊断」、或者没做诊断但已经做了 20 次题，就不再推荐
  function diagState() {
    const cfg = read(KEYS.dashboard, {});
    const diags = read(KEYS.mockAttempts, []).filter((a) => a && a.diagnostic);
    const done = (k) => diags.some((a) => (a.detail || []).some((d) => d.sec === k) || a.scores?.[k] != null);
    const dm = done('math'), dr = done('reading_writing');
    return { show: !cfg.hideOnboard && !(cfg.scores || []).some((s) => !s.deleted) && !(dm && dr) && !(!diags.length && summary().answers >= 20), dm, dr };
  }

  window.Stats = { MIN_N, isBlank, blankRec, isDemo, history, questions, summary, reviewSet, blankTests, realAnswers,
    DOMAINS, PACE, TIERS, tierOf, atLeast, sample, domainStats, priorityOf, priorityList, weakestSkillIn, practiceStep, skillLink, domainLink, diagState };
})();
