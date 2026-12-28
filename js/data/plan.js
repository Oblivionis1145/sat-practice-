// 每道错题现在到哪一步（待复盘 / 已复盘 / 需要再练 / 已掌握），以及「今天做什么」。
// 首页、看板、错题本都用这里的规则，只写一次。只读 localStorage，不改任何记录。
//
// 今天的任务（STRATEGY.md「先告诉学生下一步」），最多 3 个，每个都带理由，按这个顺序排：
//   1. 还没完成复盘的错题：先看最近做错的，一次最多 5 道
//   2. 已复盘但还没验证掌握的技能：等得最久的先来
//   3. 需要重新验证的薄弱技能：复盘后又做错、学生标了「需要再练」、或到了约好的重做时间；离目标越远、考得越多的先来
//   还有空位时才补：没做的诊断 → 提分空间最大的题型 → 还没做够 3 题的题型 → 错题里存的生词
// 不按「哪里错题最多」挑重点。
window.Plan = (() => {
  const { read, KEYS } = Store;
  const t = (s, v) => I18N.t(s, v);
  const MAX = 3, BATCH = 5;

  // ---------- 一道错题的状态 ----------
  // it: { id, skill, domain, lastOk 最近一次对不对, lastWrongAt }；rv: sat-review-v1 里的复盘记录
  // correct: 全部做对的作答 [{ id, skill, domain, t }]
  // 「已掌握」：原题重做对，并且之后同技能（没有技能就看题型）另做对一道题
  function transferAt(it, since, correct) {
    const key = it.skill ? 'skill' : it.domain ? 'domain' : '';
    if (!key) return since; // 不知道是什么技能，没法再验证
    const ts = correct.filter((r) => r.id !== it.id && r[key] === it[key] && r.t > since).map((r) => r.t);
    return ts.length ? Math.min(...ts) : null;
  }
  function judge(it, rv, correct, now = Date.now()) {
    const fresh = !!rv && rv.at >= it.lastWrongAt; // 最近一次做错之后保存过复盘
    if (it.lastOk) {
      const at = transferAt(it, Math.max(it.lastWrongAt, rv?.at || 0), correct);
      if (at !== null) return { status: 'mastered', redoneOk: false, at };
    }
    const redoneOk = it.lastOk;
    if (!rv) return { status: 'unreviewed', redoneOk };
    if (!fresh && !it.lastOk) return { status: 'needs', redoneOk, why: 'again' }; // 复盘之后又做错了
    if (rv.status === 'needs') return { status: 'needs', redoneOk, why: 'marked' };
    if (rv.due && rv.due <= now && !it.lastOk) return { status: 'needs', redoneOk, why: 'due' };
    return { status: 'reviewed', redoneOk };
  }

  // ---------- 全部错题（练习 + 模考，空白和演示题不算） ----------
  function mistakes(bank = {}, now = Date.now()) {
    const hist = Stats.history(), reviews = read(KEYS.review, {});
    const list = [], correct = [], seen = new Set();
    for (const [id, s] of Stats.questions()) {
      const real = (hist.get(id) || []).filter((r) => !r.blank);
      const pick = (k) => bank[id]?.[k] || real.find((r) => r[k])?.[k] || '';
      const skill = pick('skill'), domain = pick('domain');
      seen.add(id);
      for (const r of real) if (r.ok) correct.push({ id, skill, domain, t: r.t });
      if (!s.wrongEver) continue;
      const wrongs = real.filter((r) => !r.ok);
      const lastWrongAt = wrongs[wrongs.length - 1]?.t || 0;
      list.push({ id, skill, domain, lastOk: s.last.ok === true, lastWrongAt, redoneAt: real.find((r) => r.ok && r.t > lastWrongAt)?.t || 0 });
    }
    return { list: list.map((it) => ({ ...it, rv: reviews[it.id] || null, ...judge(it, reviews[it.id], correct, now) })), seen, reviews };
  }

  // ---------- 今天的任务 ----------
  const dayStart = () => new Date().setHours(0, 0, 0, 0);
  const qLink = (id) => 'practice.html#q-' + encodeURIComponent(id);
  const keyOf = (it) => it.skill || it.domain;
  const domainOf = (code) => Catalog.DOMAINS.find((d) => d.code === code);
  const nameOf = (it) => t(SAT_SKILLS.find((k) => k.code === it.skill)?.name || domainOf(it.domain)?.name || '');

  // 验证一道错题的下一小步：没重做对 → 重做原题；重做对了 → 同技能的一道没做过的题。题库里没有新题可做时返回 null
  function verifyStep(it, bank, seen) {
    const s = nameOf(it);
    if (!it.redoneOk) return { title: t('重做 1 道错题：{s}', { s }), href: qLink(it.id) };
    const pool = Object.values(bank);
    const key = it.skill ? 'skill' : 'domain';
    const next = pool.find((q) => q[key] === it[key] && !seen.has(q.id));
    if (!next && pool.length) return null;
    return { title: t('做 1 道新题：{s}', { s }), href: next ? qLink(next.id) : it.skill ? Stats.skillLink(it.skill) : Stats.domainLink(it.domain) };
  }
  const NEEDS_WHY = { again: '复盘以后又做错了，需要重新验证', marked: '你标了「需要再练」', due: '到了约好的重做时间' };
  const whyOf = (it) => (it.redoneOk ? t('错题重做对了，再做对 1 道同技能新题才算掌握') : t(it.status === 'needs' ? NEEDS_WHY[it.why] : '已经复盘，还没重做对，不算掌握'));

  function practiceTask(d, recs, why) {
    const step = Stats.practiceStep(d, recs);
    return { kind: 'practice', title: t('练 {n} 道题：{s}', { n: step.n, s: t(step.skill ? step.skill.name : d.name) }), why: step.skill ? `${t(d.name)} · ${why}` : why,
      min: step.min, href: step.href, done: Goals.today('questions') >= step.n };
  }

  // 返回最多 3 个 { kind, title, why, min, href, done }。bank：题库 { id: 题目 }；没读到题库时传空的，链接退回到按技能练习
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
        why: done ? t('今天这一批已经复盘完') : t('还有 {m} 道没复盘，先看最近做错的', { m: open.length }) });
    }

    // 2 和 3. 验证：一天最多两个技能。今天刚验证通过的留在列表里打勾，不再往后补
    const used = new Set();
    for (const x of list) {
      if (used.size >= 2 || !x.rv || x.status !== 'mastered' || Math.max(x.at, x.redoneAt) < start || used.has(keyOf(x)) || !keyOf(x)) continue;
      used.add(keyOf(x));
      out.push({ kind: 'verify', title: t('验证掌握：{s}', { s: nameOf(x) }), why: t('错题重做对了，同技能的新题也做对了'), href: 'mistakes.html#review', min: 5, done: true });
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
    const recs = Stats.records(bank), acc = Stats.domainStats(recs);
    const gap = (x) => { const d = domainOf(x.domain); return d ? Stats.priorityOf(d, acc[d.code]) : 0; };
    // 约好了以后再重做的（due 还没到），先不催
    add(list.filter((x) => x.status === 'reviewed' && (x.redoneOk || !x.rv.due)).sort((a, b) => a.rv.at - b.rv.at), 'verify');
    add(list.filter((x) => x.status === 'needs').sort((a, b) => gap(b) - gap(a) || a.rv.at - b.rv.at), 'reverify');

    // 有空位才补的
    const dg = Stats.diagState();
    if (dg.show) {
      const est = !!window.SAT_FLAGS?.showScoreEstimates;
      if (!dg.dm) out.push({ kind: 'diagnostic', title: t('做数学诊断'), why: t(est ? '22 题 · 估分并找出最该先练的技能' : '22 题 · 找出最该先练的技能'), min: 35, href: 'mock.html#diagnostic-math', done: false });
      if (!dg.dr) out.push({ kind: 'diagnostic', title: t('做阅读写作诊断'), why: t(est ? '27 题 · 估分并找出最该先练的技能' : '27 题 · 找出最该先练的技能'), min: 32, href: 'mock.html#diagnostic-rw', done: false });
    }
    const share = (d) => t('占{s} {p}%', { s: t(Catalog.SECTION_NAMES[d.sec]), p: Math.round(d.w * 100) });
    const weak = Stats.priorityList(acc);
    if (weak[0]) out.push(practiceTask(weak[0], recs, t('提分空间最大（{s}）', { s: share(weak[0]) })));
    else if (!dg.show) {
      const d = Catalog.DOMAINS.filter((x) => acc[x.code].n < 3).sort((a, b) => b.w - a.w)[0];
      if (d) out.push(practiceTask(d, [], t('这个题型还没做够 3 题，先看看水平')));
    }
    const book = new Set(read(KEYS.wordbook, []).map((w) => w.word));
    const words = new Set(read(KEYS.wordSources, []).map((l) => l.word).filter((w) => book.has(w)));
    if (words.size) out.push({ kind: 'words', title: t('复习 {n} 个单词', { n: Math.min(8, words.size) }), why: t('从你的错题里存的生词'), min: 5, href: 'vocab.html#mine', done: false });
    if (weak[1]) out.push(practiceTask(weak[1], recs, t('第二大提分机会（{s}）', { s: share(weak[1]) })));
    return out.slice(0, MAX);
  }
  // 下一步：今天第一个还没做完的任务；都做完了是 null
  const next = (bank) => tasks(bank).find((x) => !x.done) || null;

  return { judge, mistakes, tasks, next };
})();
