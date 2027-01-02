// 哪些题能用在诊断、模考、掌握验证和能力分析里：只有人工审核通过的。全站只用这里的判断。
// 没审核的题只能出现在普通练习里（会标「草稿」）。
//
// 审核名单在 question-bank/reviews.json（谁、什么时候批准、批准时的内容指纹），reviewed.js 由它生成。
// 批准以后又改了内容的，dev-tests/content/check-questions.js 会报错，要重新审核。
// 后台发布的模考：每道题有 approved_at（管理员勾了「我已人工审核」）才算。
window.Eligibility = (() => {
  const LIST = window.SAT_REVIEWED || { questions: {}, tests: {} };
  const since = (id) => (Object.prototype.hasOwnProperty.call(LIST.questions, id) ? LIST.questions[id] : null);

  // 没审核完的诊断和模考要不要关着（supabase-config.js 的 reviewedTestsOnly，没写就是要）。不影响 isReviewed 和 counts
  const GATE = window.SAT_FLAGS?.reviewedTestsOnly !== false;

  // 一道完整的题
  const isReviewed = (q) => !!q && q.status === 'reviewed' && (!!q.approved_at || since(q.id) != null);

  // 能不能放进诊断的空题位
  const canUse = (q) => !!q && (!GATE || isReviewed(q));

  // 一次作答能不能算进验证和分析：题审核过，而且是在现在这一版内容之后做的。
  // q：后台模考的作答里带着题目（题不在审核名单里，看它自己的 approved_at）
  function counts(id, t, q, file) {
    if (String(file || '').startsWith('remote:')) return q?.status === 'reviewed' && !!q.approved_at && t >= Date.parse(q.approved_at);
    const from = since(id);
    return from != null && t >= from;
  }

  // ---------- 诊断的空题位 ----------
  const slotId = (q) => (typeof q === 'string' ? q : q?.slot ? (typeof q.question === 'string' ? q.question : q.question?.id) : q?.id);
  // 给每个空题位挑一道题：同技能同难度 → 同技能 → 同题型同难度 → 同题型。返回 [题目 | null]，顺序和空题位一样
  function pickSlots(data, pool) {
    const used = new Set(), out = [];
    const each = (fn) => { for (const s of data.sections) for (const m of Object.values(s.modules)) for (const q of m.questions) fn(q, s.section); };
    each((q) => { const id = slotId(q); if (id) used.add(id); }); // 先留出固定要用的题
    each((slot, sec) => {
      if (!slot?.slot || slot.question) return;
      const free = pool.filter((q) => q.section === sec && !used.has(q.id));
      const tries = [
        (q) => q.skill === slot.skill && q.difficulty === slot.difficulty,
        (q) => q.skill === slot.skill,
        (q) => q.domain === slot.domain && q.difficulty === slot.difficulty,
        (q) => q.domain === slot.domain,
      ];
      const got = tries.map((f) => free.find(f)).find(Boolean) || null;
      if (got) used.add(got.id);
      out.push(got);
    });
    return out;
  }
  // 一套题有几道、几道审核过。两个第 2 模块重复的题只算一次。bank：{ id: 题目 }
  function inspect(data, bank = {}, pool = []) {
    const ids = new Map();
    let slots = 0;
    for (const s of data.sections) for (const m of Object.values(s.modules)) for (const q of m.questions) {
      if (q?.slot && !q.question) { slots++; continue; }
      const full = typeof q === 'string' ? bank[q] : q?.slot ? (typeof q.question === 'string' ? bank[q.question] : q.question) : q;
      ids.set(slotId(q), isReviewed(full));
    }
    const filled = slots ? pickSlots(data, pool.filter(isReviewed)).filter(Boolean).length : 0;
    return { total: ids.size + slots, ready: [...ids.values()].filter(Boolean).length + filled };
  }

  // ---------- 网站自带的诊断和模考现在能不能做 ----------
  const info = (file) => LIST.tests[file] || null;
  const allReviewed = (file) => { const i = info(file); return !!i && i.total > 0 && i.ready >= i.total; };
  const isOpen = (file) => !!info(file) && (!GATE || allReviewed(file));
  const anyOpen = (kind) => Object.keys(LIST.tests).some((f) => LIST.tests[f].kind === kind && isOpen(f));

  return { GATE, isReviewed, canUse, allReviewed, counts, pickSlots, inspect, info, isOpen, anyOpen };
})();
