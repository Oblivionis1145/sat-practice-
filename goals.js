// 学习记录和学习目标的公共代码。所有数据存在浏览器 localStorage。
// 记录：Goals.log('questions')  每天的数据按日期存，比如 { "2026-12-07": { questions: 12, reviews: 3 } }
// 目标：Goals.config() 返回 { daily: [...], weekly: [...] }
window.Goals = (() => {
  const LOG_KEY = 'sat-activity-v1';
  const CFG_KEY = 'sat-goals-v1';

  // 自动统计的项目。mocks（模考）需要手动记录，因为模考在 Bluebook 里做
  const METRICS = {
    questions: { name: '做题', unit: '题', auto: true, hint: '在做题页提交答案时自动记录' , link: 'practice.html', go: '去做题' },
    reviews: { name: '复习错题', unit: '题', auto: true, hint: '重做错题本里的题时自动记录' , link: 'practice.html#wrong', go: '去错题本' },
    words: { name: '新单词', unit: '个', auto: true, hint: '把单词加入单词本时自动记录' , link: 'vocab.html', go: '去背单词' },
    minutes: { name: '学习时间', unit: '分钟', auto: true, hint: '做题和模考时自动计时（离开页面时暂停）', link: 'practice.html', go: '去做题' },
    mocks: { name: '模考', unit: '次', auto: false, hint: '在 Bluebook 做完一次完整模考后点 +1' , link: 'https://bluebook.collegeboard.org/', go: '打开 Bluebook' },
  };

  const DEFAULT_CONFIG = {
    daily: [
      { id: 'questions', target: 10 },
      { id: 'reviews', target: 5 },
      { id: 'words', target: 10 },
      { id: 'minutes', target: 30 },
    ],
    weekly: [
      { id: 'mocks', target: 1 },
      { id: 'reviews', target: 30 },
    ],
  };

  // ---------- 日期（用本地时间，不用 toISOString，否则会差一天） ----------
  function dayKey(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  // 本周（周一到周日）的所有日期
  function weekKeys(d = new Date()) {
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => dayKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)));
  }

  // ---------- 读写 ----------
  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 不能存储时忽略 */ }
  }

  // 记录一次学习行为。metric 是 questions / reviews / words / minutes / mocks 或自定义目标的 id
  function log(metric, n = 1) {
    const all = read(LOG_KEY, {});
    const k = dayKey();
    all[k] = all[k] || {};
    all[k][metric] = Math.max(0, (all[k][metric] || 0) + n);
    write(LOG_KEY, all);
  }

  // 某个项目在一组日期里的总数
  function sum(metric, keys) {
    const all = read(LOG_KEY, {});
    const total = keys.reduce((s, k) => s + ((all[k] && all[k][metric]) || 0), 0);
    return metric === 'minutes' ? Math.floor(total) : total; // 学习时间按秒累计，显示整分钟
  }
  const today = (metric) => sum(metric, [dayKey()]);
  const thisWeek = (metric) => sum(metric, weekKeys());

  // ---------- 目标设置 ----------
  function config() {
    const c = read(CFG_KEY, null);
    return c && c.daily && c.weekly ? c : JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  }
  // 试点学生登录时，学习目标跟着学习设置一起同步到云端（pilot.js）
  const touch = () => { try { window.Pilot?.touchSettings?.(); } catch { /* 忽略 */ } };
  function saveConfig(c) { write(CFG_KEY, c); touch(); }
  function resetConfig() { write(CFG_KEY, DEFAULT_CONFIG); touch(); }

  // 目标的显示名称和单位：内置项目用 METRICS，自定义目标用自己的 name/unit
  function info(goal) {
    const m = METRICS[goal.id];
    return m ? { ...m, custom: false } : { name: goal.name, unit: goal.unit || '', auto: false, hint: '手动记录', custom: true };
  }

  // 某一天的每日目标是否全部完成（用来算连续打卡天数）
  function dayDone(k) {
    const goals = config().daily;
    return goals.length > 0 && goals.every((g) => sum(g.id, [k]) >= g.target);
  }
  function streak() {
    const d = new Date();
    let n = 0;
    if (!dayDone(dayKey(d))) d.setDate(d.getDate() - 1); // 今天还没完成不算断
    while (dayDone(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  return { METRICS, log, sum, today, thisWeek, dayKey, weekKeys, config, saveConfig, resetConfig, info, dayDone, streak };
})();
