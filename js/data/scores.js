// 学生自己填的成绩（看板「考试成绩」）：合并两台设备的列表。只有纯函数，不读写存储、不联网。
// 一条成绩：{ id, date, kind, rw, math, note, at }，at 是添加的时间（旧记录没有）。
// 删除不是把记录拿掉，而是换成墓碑 { id, deleted: true, at }：另一台设备还留着旧的那条时，合并后不会复活。
window.Scores = (() => {
  const MAX = 200; // user_study_settings.scores 最多 200 项（数据库约束），墓碑也算
  const ok = (s) => !!s && typeof s === 'object' && !Array.isArray(s);
  // 字段按固定顺序排，数据库（jsonb）换了顺序也能比
  const text = (s) => JSON.stringify(Object.keys(s).sort().map((k) => [k, s[k]]));
  // 很旧的记录万一没有编号：用内容当编号，每台设备算出来都一样
  const withId = (s) => (s.id ? s : { ...s, id: `l${s.date}-${s.kind}-${s.rw}-${s.math}` });
  const time = (s) => Number(s.at) || 0;
  const live = (list) => (Array.isArray(list) ? list : []).filter((s) => ok(s) && !s.deleted && s.date && Number.isFinite(s.rw) && Number.isFinite(s.math));

  // 同一个编号有两个版本时留哪个：删过的一定留墓碑；否则留较新的；时间一样时按内容定，保证每台设备选的都一样
  function winner(a, b) {
    if (!!a.deleted !== !!b.deleted) return a.deleted ? a : b;
    if (time(a) !== time(b)) return time(a) > time(b) ? a : b;
    return text(a) >= text(b) ? a : b;
  }
  // 合并任意几份。顺序不影响结果，重复合并也不变
  function merge(...lists) {
    const by = new Map();
    for (const raw of lists.flat()) {
      if (!ok(raw)) continue;
      const s = withId(raw);
      by.set(s.id, by.has(s.id) ? winner(by.get(s.id), s) : s);
    }
    return [...by.values()].sort((a, b) => time(a) - time(b) || (String(a.id) < String(b.id) ? -1 : 1));
  }
  // 上传的那一份：超过 200 项时先留墓碑，再留最新的成绩。没传的仍留在本机
  function forCloud(list) {
    const all = merge(list);
    if (all.length <= MAX) return all;
    const keep = new Set([...all.filter((s) => s.deleted).reverse(), ...all.filter((s) => !s.deleted).reverse()].slice(0, MAX));
    return all.filter((s) => keep.has(s));
  }
  const same = (a, b) => { const x = merge(a || []), y = merge(b || []); return x.length === y.length && x.every((s, i) => text(s) === text(y[i])); };

  const newId = () => 's' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2, 10));
  const add = (list, s) => merge(list, [{ ...s, id: newId(), at: Date.now() }]);
  const remove = (list, id) => merge(list, [{ id, deleted: true, at: Date.now() }]);
  return { MAX, live, merge, forCloud, same, add, remove };
})();
