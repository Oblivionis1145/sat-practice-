// 浏览器 localStorage 的唯一入口：所有键名登记在这里，别的文件只用 Store.KEYS.xxx，不自己写键名。
// 放在每个页面最前面加载（theme.js 之前）。
//
// 新加一个键：是某个学生自己的数据，就加进 PERSONAL（同一台电脑换人登录时会收起、放回，两个学生互相看不到）；
// 是这台设备的设置或上传队列，就加进 DEVICE。已有的键名不能改，改了学生的旧数据就读不到了。
window.Store = (() => {
  const PERSONAL = {
    answers: 'sat-answers-v1',               // 练习的每次作答
    progress: 'sat-progress-v1',             // 每道题做过几次、最后一次对不对
    flags: 'sat-flags-v1',                   // 标记复查
    notes: 'sat-notes-v1',                   // 高亮和笔记
    mockAttempts: 'sat-mock-attempts-v1',    // 模考和诊断的成绩、逐题作答
    mockState: 'sat-mock-state-v1',          // 没做完的模考进度
    dashboard: 'sat-dashboard-v1',           // 考试日期、目标分、自己填的成绩
    activity: 'sat-activity-v1',             // 每天的学习次数和时间
    goals: 'sat-goals-v1',                   // 学习目标
    wordbook: 'sat-wordbook-v1',             // 我的单词本
    myMistakes: 'sat-mymistakes-v1',         // 自己上传的题
    reasons: 'sat-reasons-v1',               // 自报的错因
    review: 'sat-review-v1',                 // 复盘状态（试点学生同步到 pilot_review_events）
    wordSources: 'sat-word-sources-v1',      // 单词和错题的关联
    prefs: 'sat-prefs-v1',                   // 学习语言偏好
    settingsMeta: 'sat-settings-meta-v1',    // 学习设置的修改时间、待上传标记
    backfill: 'sat-backfill-v1',             // 哪些旧记录已经补传
    tour: 'sat-tour-v1',                     // 导览看没看过
    tips: 'sat-tips-v1',                     // 小提示看没看过
  };
  const DEVICE = {
    theme: 'sat-theme',                      // 深浅色
    lang: 'sat-lang',                        // 界面语言（旧的，prefs 没有时才看）
    owner: 'sat-owner-v1',                   // 现在的本地数据属于谁
    swap: 'sat-swap-v1',                     // 换人换到一半的记号 { from, to }，中途关掉页面时靠它接着换完
    syncQueue: 'sat-sync-queue-v1',          // 待上传：作答
    syncReports: 'sat-sync-reports-v1',      // 待上传：错因
    syncReviews: 'sat-sync-reviews-v1',      // 待上传：复盘状态
    syncLang: 'sat-sync-lang-v1',            // 待上传：语言使用记录
    syncMock: 'sat-sync-mock-v1',            // 待上传：模考成绩
    syncVocab: 'sat-sync-vocab-v1',          // 待上传：单词本变化
    syncRejected: 'sat-sync-rejected-v1',    // 服务器拒收的记录
    wordbookMode: 'sat-wordbook-mode',       // 单词页：自测模式
    wordbookTab: 'sat-wordbook-tab',         // 单词页：当前标签
    wordbookList: 'sat-wordbook-list',       // 单词页：当前 list
    adminDraft: 'sat-admin-draft-v1',        // 后台没保存的草稿
    adminBatches: 'sat-admin-batches-v1',    // 后台等结果的批次
    mockPreview: 'sat-mock-preview-v1',      // 后台试做的模考
  };
  const KEYS = { ...PERSONAL, ...DEVICE };
  const PERSONAL_KEYS = Object.values(PERSONAL);
  const stashKey = (owner) => 'sat-stash-v1:' + owner; // 换人登录时，收起来的那个人的数据

  // 这个页面是替谁打开的（pilot.js 换好主人后登记）。别的标签页换了账号以后，这个旧页面不能再读写学生数据，
  // 不然上一个人的作答会写进下一个人的记录，或者看到别人的数据
  let pageOwner = null;
  const personal = new Set(PERSONAL_KEYS);
  const bindOwner = (id) => { pageOwner = id; };
  function ownerChanged() {
    if (pageOwner == null) return false;
    try { const now = localStorage.getItem(KEYS.owner); return now != null && now !== pageOwner; } catch { return false; }
  }
  const locked = (key) => personal.has(key) && ownerChanged();

  // 读 JSON：没有、坏了、或浏览器不让读时返回 fallback
  function read(key, fallback) { try { return JSON.parse(raw(key)) ?? fallback; } catch { return fallback; } }
  // 写 JSON：返回有没有存成功（存储满了、或这个页面的账号已经换掉时是 false）。学习记录要看返回值，不能存丢了还说成功
  function write(key, value) { return setRaw(key, JSON.stringify(value)); }
  // 不是 JSON 的简单字符串
  function raw(key) { try { return locked(key) ? null : localStorage.getItem(key); } catch { return null; } }
  function setRaw(key, value) {
    if (locked(key)) return false;
    try {
      // 浏览器数据被清空过：补上主人，免得接下来的记录算到访客头上
      if (pageOwner != null && personal.has(key) && localStorage.getItem(KEYS.owner) == null) localStorage.setItem(KEYS.owner, pageOwner);
      localStorage.setItem(key, value);
      return true;
    } catch { return false; }
  }
  function remove(key) { if (locked(key)) return; try { localStorage.removeItem(key); } catch { /* 忽略 */ } }

  return { KEYS, PERSONAL_KEYS, stashKey, bindOwner, ownerChanged, read, write, raw, setRaw, remove };
})();
