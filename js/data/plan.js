// 每道错题现在到哪一步（待复盘 → 已复盘 → 待验证 → 已掌握），以及「今天做什么」。
// 首页、看板、错题本都用这里的规则，只写一次。只读 localStorage，不改任何记录。
//
// 今天的任务（STRATEGY.md「先告诉学生下一步」），最多 3 个，每个都带理由，按这个顺序排：
//   1. 还没完成复盘的错题（包括复盘后又做错的）：先看最近做错的，一次最多 5 道
//   2. 已复盘或待验证的技能（没有合格新题的不推荐）：等得最久的先来
//   3. 需要重新验证的薄弱技能：学生标了「需要再练」、或到了约好的重做时间；离目标越远、考得越多的先来
//   还有空位时才补：第一次做错比例最高、考得多的题型（至少 10 道合格的题），或数据不够的题型 → 错题里存的生词 → 没做的诊断（选做）
// 不按「哪里错题最多」挑重点。
window.Plan = (() => {
  const { read, KEYS } = Store;
  const t = (s, v) => I18N.t(s, v);
  const MAX = 3, BATCH = 5;

  // ---------- 一道错题的状态 ----------
  // 只有四种：待复盘 unreviewed → 已复盘 reviewed → 待验证 pending → 已掌握 mastered。
  // redo 写明为什么要再做一次，不是另一种状态：again 复盘后又做错（退回待复盘）、marked 学生标了「需要再练」、due 到了约好的重做时间（这两种停在已复盘）。
  // 已掌握要按顺序做到三件事（Gary 2027-01-01）：
  //   1. 最近一次做错之后保存过复盘；
  //   2. 复盘之后原题独立重做对（redoAt）；
  //   3. 再往后，另一道同技能、审核过、从来没见过的题，第一次就做对（at）。
  // 见过就不算新题：以前做过、或者在模考里出现过但没作答，都算见过。做错过的验证题，重试也不算。
  // 一次验证只能确认一道错题：把全部记录按时间重放一遍，每次验证给等得最久的那一道。
  // 缺技能标签、或者没有合格的新题可做：停在待验证，blocked 写明原因（skill / inventory）。
  // 又做错、或学生标了「需要再练」，从头再来。
  const logOf = (rv) => (rv?.log?.length ? rv.log : rv ? [{ at: rv.at, status: rv.status }] : []);
  function replay(hist, reviews, skillOf) {
    const ev = [], M = new Map();
    for (const [id, list] of hist) for (const r of list) ev.push({ t: r.t, k: 0, n: r.n, id, r, first: !!r.first });
    for (const [id, rv] of Object.entries(reviews)) for (const l of logOf(rv)) ev.push({ t: l.at || 0, k: 1, n: 0, id, needs: l.status === 'needs' });
    ev.sort((a, b) => a.t - b.t || a.k - b.k || a.n - b.n);
    const fresh = (t) => ({ wrongAt: t, reviewedAt: 0, redoAt: 0, at: 0 });
    for (const e of ev) {
      const m = M.get(e.id);
      if (e.k) { // 复盘
        const x = m || fresh(0); // 没有作答明细的老记录也能复盘
        if (e.needs || !x.reviewedAt) Object.assign(x, { reviewedAt: e.t, redoAt: 0, at: 0 });
        M.set(e.id, x);
      } else if (!e.r.blank) {
        if (!e.r.ok) { M.set(e.id, fresh(e.t)); continue; }
        if (m?.reviewedAt && !m.redoAt) m.redoAt = e.t;
        const skill = skillOf(e.id);
        if (!e.first || !e.r.elig || !skill) continue;
        const wait = [...M].filter(([id, x]) => id !== e.id && x.redoAt && x.redoAt < e.t && !x.at && skillOf(id) === skill).sort((a, b) => a[1].redoAt - b[1].redoAt)[0];
        if (wait) Object.assign(wait[1], { at: e.t, by: e.id });
      }
    }
    return M;
  }
  function judge(m, rv, blocked, now) {
    if (!m?.reviewedAt) return rv ? { status: 'unreviewed', redoneOk: false, redo: 'again' } : { status: 'unreviewed', redoneOk: false }; // 复盘之后又做错了
    if (m.at) return { status: 'mastered', redoneOk: false, at: m.at };
    if (m.redoAt) { const b = blocked(); return { status: 'pending', redoneOk: true, redoneAt: m.redoAt, ...(b ? { blocked: b } : {}) }; }
    if (rv?.status === 'needs') return { status: 'reviewed', redoneOk: false, redo: 'marked' };
    if (rv?.due && rv.due <= now) return { status: 'reviewed', redoneOk: false, redo: 'due' };
    return { status: 'reviewed', redoneOk: false };
  }
  // 能用来验证某个技能的新题：同技能、审核过、没见过
  const verifyPool = (skill, bank, seen) => (skill ? Object.values(bank).filter((q) => q.skill === skill && !seen.has(q.id) && Eligibility.isReviewed(q)) : []);

  // ---------- 全部错题（练习 + 模考，空白和演示题不算） ----------
  // bank：{ id: 题目 }。没读到题库时传空的，这时不判断还有没有新题
  function mistakes(bank = {}, now = Date.now()) {
    const hist = Stats.history(), reviews = read(KEYS.review, {}), states = Stats.questions();
    const pick = (id, k) => bank[id]?.[k] || (hist.get(id) || []).find((r) => r[k])?.[k] || '';
    const skillOf = (id) => pick(id, 'skill');
    const M = replay(hist, reviews, skillOf);
    const seen = new Set([...hist.keys(), ...states.keys()]), loaded = Object.keys(bank).length > 0;
    const list = [];
    for (const [id, s] of states) {
      if (!s.wrongEver) continue;
      const wrongs = (hist.get(id) || []).filter((r) => !r.blank && !r.ok);
      const skill = skillOf(id), rv = reviews[id] || null;
      const blocked = () => (!skill ? 'skill' : loaded && !verifyPool(skill, bank, seen).length ? 'inventory' : null);
      list.push({ id, skill, domain: pick(id, 'domain'), lastWrongAt: wrongs[wrongs.length - 1]?.t || 0, rv, ...judge(M.get(id), rv, blocked, now) });
    }
    return { list, seen, reviews };
  }

  // ---------- 今天的任务 ----------
  const dayStart = () => new Date().setHours(0, 0, 0, 0);
  const qLink = (id) => 'practice.html#q-' + encodeURIComponent(id);
  const keyOf = (it) => it.skill || it.domain;
  const domainOf = (code) => Catalog.DOMAINS.find((d) => d.code === code);
  const nameOf = (it) => t(SAT_SKILLS.find((k) => k.code === it.skill)?.name || domainOf(it.domain)?.name || '');

  // 验证一道错题的下一小步：没重做对 → 重做原题；重做对了 → 一道合格的新题。没有合格的新题时返回 null
  function verifyStep(it, bank, seen) {
    const s = nameOf(it);
    if (!it.redoneOk) return { title: t('重做 1 道错题：{s}', { s }), href: qLink(it.id) };
    const next = verifyPool(it.skill, bank, seen)[0];
    return next ? { title: t('做 1 道新题：{s}', { s }), href: qLink(next.id) } : null;
  }
  const REDO_WHY = { again: '复盘以后又做错了，再复盘一次', marked: '你标了「需要再练」', due: '到了约好的重做时间' };
  const whyOf = (it) => (it.redoneOk ? t('错题重做对了。第一次就做对 1 道没见过的同技能题，才算掌握') : t(it.redo ? REDO_WHY[it.redo] : '已经复盘，还没重做对，不算掌握'));

  function practiceTask(d, recs, why) {
    const step = Stats.practiceStep(d, recs);
    return { kind: 'practice', title: t('练 {n} 道题：{s}', { n: step.n, s: t(step.skill ? step.skill.name : d.name) }), why: step.skill ? `${t(d.name)} · ${why}` : why,
      min: step.min, href: step.href, done: Goals.today('questions') >= step.n };
  }

  // 返回最多 3 个 { kind, title, why, min, href, done, optional? }。bank：题库 { id: 题目 }；没读到题库时传空的，链接退回到按技能练习
  function tasks(bank = {}) {
    const { list, seen, reviews } = mistakes(bank);
    const start = dayStart(), out = [];

    // 1. 复盘
    const open = list.filter((x) => x.status === 'unreviewed');
    const doneToday = Object.values(reviews).filter((r) => r && r.at >= start).length;
    const goal = Math.min(BATCH, open.length + doneToday);
    if (goal) {
      const done = doneToday >= goal, n = done ? goal : goal - doneToday;
      out.push({ kind: 'review', title: t('复盘 {n} 道错题', { n }), href: 'mistakes.html#untagged', min: Math.ceil((n * 3) / 5) * 5, done,
        why: done ? t('今天这一批已经复盘完') : open.every((x) => x.redo) ? t(REDO_WHY.again) : t('还有 {m} 道没复盘，先看最近做错的', { m: open.length }) });
    }

    // 2 和 3. 验证：一天最多两个技能。今天刚验证通过的留在列表里打勾，不再往后补
    const used = new Set();
    for (const x of list) {
      if (used.size >= 2 || !x.rv || x.status !== 'mastered' || x.at < start || used.has(keyOf(x)) || !keyOf(x)) continue;
      used.add(keyOf(x));
      out.push({ kind: 'verify', title: t('验证掌握：{s}', { s: nameOf(x) }), why: t('错题重做对了，没见过的同技能题也第一次就做对了'), href: 'mistakes.html#review', min: 5, done: true });
    }
    const add = (items, kind) => {
      for (const x of items) {
        if (used.size >= 2) return;
        if (!keyOf(x) || used.has(keyOf(x))) continue;
        const step = verifyStep(x, bank, seen);
        if (!step) continue;
        used.add(keyOf(x));
        out.push({ kind, ...step, why: whyOf(x), min: 5, done: false });
        return;
      }
    };
    const recs = Stats.sample(bank), acc = Stats.domainStats(recs);
    const gap = (x) => { const d = domainOf(x.domain); return d ? Stats.priorityOf(d, acc[d.code]) : 0; };
    // 约好了以后再重做的（due 还没到），先不催
    add(list.filter((x) => (x.status === 'pending' && !x.blocked) || (x.status === 'reviewed' && !x.redo && !x.rv?.due)).sort((a, b) => (a.rv?.at || 0) - (b.rv?.at || 0)), 'verify');
    add(list.filter((x) => x.status === 'reviewed' && x.redo).sort((a, b) => gap(b) - gap(a) || (a.rv?.at || 0) - (b.rv?.at || 0)), 'reverify');

    // 有空位才补的
    const share = (d) => t('占{s} {p}%', { s: t(Catalog.SECTION_NAMES[d.sec]), p: Math.round(d.w * 100) });
    const weak = Stats.priorityList(acc);
    if (weak[0]) out.push(practiceTask(weak[0], recs, t('第一次做对 {ok}/{n}，{s}，先从这里练', { ok: acc[weak[0].code].ok, n: acc[weak[0].code].n, s: share(weak[0]) })));
    else {
      const d = Catalog.DOMAINS.filter((x) => !Stats.atLeast(acc[x.code].n, 'desc')).sort((a, b) => b.w - a.w)[0];
      if (d) out.push(practiceTask(d, [], t('这个题型还没有足够的数据，考得又多（{s}）', { s: share(d) })));
    }
    const book = new Set(read(KEYS.wordbook, []).map((w) => w.word));
    const words = new Set(read(KEYS.wordSources, []).map((l) => l.word).filter((w) => book.has(w)));
    if (words.size) out.push({ kind: 'words', title: t('复习 {n} 个单词', { n: Math.min(8, words.size) }), why: t('从你的错题里存的生词'), min: 5, href: 'vocab.html#mine', done: false });
    // 诊断是选做的：排在练习和单词后面，一次只放一科。题没全部审核完时不推荐（eligibility.js）
    const dg = Stats.diagState();
    const est = !!window.SAT_FLAGS?.showScoreEstimates;
    const diag = !dg.show ? null
      : !dg.dm && Eligibility.isOpen('diagnostic-math.json') ? { title: t('数学诊断（选做）'), why: t(est ? '22 题 · 估分并找出最该先练的技能' : '22 题 · 找出最该先练的技能'), min: 35, href: 'mock.html#diagnostic-math' }
        : !dg.dr && Eligibility.isOpen('diagnostic-rw.json') ? { title: t('阅读写作诊断（选做）'), why: t(est ? '27 题 · 估分并找出最该先练的技能' : '27 题 · 找出最该先练的技能'), min: 32, href: 'mock.html#diagnostic-rw' } : null;
    if (diag) out.push({ kind: 'diagnostic', optional: true, done: false, ...diag });
    if (weak[1]) out.push(practiceTask(weak[1], recs, t('第一次做对 {ok}/{n}，{s}', { ok: acc[weak[1].code].ok, n: acc[weak[1].code].n, s: share(weak[1]) })));
    return out.slice(0, MAX);
  }
  // 下一步：今天第一个还没做完的任务（选做的不算）；都做完了是 null
  const next = (bank) => tasks(bank).find((x) => !x.done && !x.optional) || null;

  return { mistakes, tasks, next, REDO_WHY };
})();
