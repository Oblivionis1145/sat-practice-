// 学习语言偏好：网站界面语言、解析语言、单词学习语言，三项分开设置。
// 放在每个学生页面的 <head> 里，在 pilot.js 后面加载（login.html 也要加载，登录时同步偏好）。
//
// 规则（写进设计规范，不随设置改变）：
// - SAT 题目、选项、限时模考永远是英文。这里的设置只影响界面、解析和单词释义。
// - 偏好只用来个性化，不用来判断英语水平或能力。「是否点开中文解析」等使用记录只作为辅助证据。
//
// 存储：
// - 访客：存在浏览器 localStorage 的 sat-prefs-v1。
// - 试点学生（登录后）：同时存在 Supabase 的 user_preferences 表（RLS：只能读写自己那一行）。
//   换设备登录时以云端为准，不会被新设备上的本地设置覆盖；
//   第一次登录、云端还没有记录时，把这台设备上访客已经选好的偏好带上去。
// 这里只管数据和同步，不碰页面：设置表单和第一次来时的提问在 prefs-ui.js，解析和单词怎么显示在 explain.js。
window.Prefs = (() => {
  const { KEYS, read: readJSON, write: writeJSON } = Store;
  const KEY = KEYS.prefs;
  const OPTIONS = {
    ui_language: ['en', 'zh'],
    explanation_language: ['en', 'zh', 'both'],
    vocabulary_language: ['en', 'both', 'zh'],
  };
  const FIELDS = Object.keys(OPTIONS);
  const DEFAULTS = { ui_language: 'en', explanation_language: 'en', vocabulary_language: 'en', onboarding_completed: false, updated_at: null };

  // 只保留合法的值，其余用默认值
  function clean(p) {
    const out = { ...DEFAULTS };
    if (!p || typeof p !== 'object') return out;
    for (const f of FIELDS) if (OPTIONS[f].includes(p[f])) out[f] = p[f];
    out.onboarding_completed = !!p.onboarding_completed;
    out.updated_at = p.updated_at || null;
    return out;
  }
  const raw = () => readJSON(KEY, null);
  const get = () => clean(raw());
  const time = (p) => Date.parse(p?.updated_at || 0) || 0;

  const ASK = 'ask-explanation';
  const tips = () => readJSON(KEYS.tips, {}) || {};

  // 改偏好：存本地（标记「待上传」），登录的人再上传到云端
  function set(partial) {
    if (partial.explanation_language) writeJSON(KEYS.tips, { ...tips(), [ASK]: Date.now() }); // 选过解析语言，看解析时不用再问
    const next = { ...get(), ...partial, updated_at: new Date().toISOString(), _dirty: true };
    const c = clean(next);
    writeJSON(KEY, { ...c, _dirty: true });
    Store.setRaw(KEYS.lang, c.ui_language);
    const p = push();
    return { prefs: c, saved: p };
  }

  // ---------- 云端同步（只对登录的人） ----------
  const signedIn = () => !!(!Store.ownerChanged() && Pilot.enabled && Pilot.client && Pilot.state.user);
  async function push() {
    if (!signedIn()) return false;
    const r = raw();
    if (!r || !r._dirty) return true;
    const c = clean(r);
    const row = { user_id: Pilot.state.user.id, ...c, updated_at: c.updated_at || new Date().toISOString() };
    const { error } = await Pilot.client.from('user_preferences').upsert(row, { onConflict: 'user_id' });
    if (error) { console.warn('[prefs] upload failed, will retry later:', error.message); return false; }
    // 上传期间又改过的话，保留「待上传」
    const now = raw();
    if (now && now.updated_at === c.updated_at) writeJSON(KEY, c);
    return true;
  }

  // 登录后调用：云端有记录就用云端的（本地有更新的未上传修改时除外）；云端没有就把本地或访客的偏好带上去
  async function sync() {
    if (!signedIn()) return 'guest';
    const { data: row, error } = await Pilot.client.from('user_preferences')
      .select('ui_language,explanation_language,vocabulary_language,onboarding_completed,updated_at')
      .eq('user_id', Pilot.state.user.id).maybeSingle();
    if (error || !signedIn()) return 'offline';
    const local = raw();
    if (row) {
      if (local?._dirty && time(local) > time(row)) { await push(); return 'pushed'; }
      writeJSON(KEY, clean(row));
      Store.setRaw(KEYS.lang, clean(row).ui_language);
      return 'pulled';
    }
    // 云端还没有：先看这个账号在本机的偏好，再看访客在本机选好的偏好（登录时被收起来了）
    let src = local?.onboarding_completed ? local : null;
    if (!src) {
      const guest = readJSON(Store.stashKey(Pilot.GUEST), {})[KEY];
      try { const g = guest ? JSON.parse(guest) : null; if (g?.onboarding_completed) src = g; } catch { /* 忽略 */ }
    }
    if (!src) return 'none';
    writeJSON(KEY, { ...clean(src), _dirty: true });
    await push();
    return 'migrated';
  }

  // ---------- 使用记录（辅助证据，只记试点学生） ----------
  function log(e) {
    try { return Pilot.recordLanguageEvent(e) || null; } catch { return null; }
  }

  // ---------- 用到时再问 ----------
  // 第一次来只问网站语言（prefs-ui.js 的一行横条，不挡页面）；解析语言等第一次看到解析时再问（explain.js）。
  // 以前在设置里选过的人（onboarding_completed）两样都不再问。
  // ASK 在 sat-tips-v1 里：'open' = 网站语言选过了，解析语言还没问；时间 = 问过了
  const needsExplain = () => !get().onboarding_completed || tips()[ASK] === 'open';
  function chooseUi(l) {
    if (!get().onboarding_completed) writeJSON(KEYS.tips, { ...tips(), [ASK]: 'open' });
    return set({ ui_language: l, onboarding_completed: true });
  }
  // 查单词跟着解析语言走：选了中文或双语，就显示英文释义和中文意思。设置里可以分开改
  function chooseExplain(l) {
    return set({ explanation_language: l, vocabulary_language: l === 'en' ? 'en' : 'both', onboarding_completed: true });
  }

  // ---------- 接到别的模块上 ----------
  I18N.onSetLang((l) => chooseUi(l)); // 顶栏切换语言 = 改学习偏好里的 ui_language
  Pilot.onLogin(sync); // 登录时先同步偏好，再拉学习记录

  // 打开页面时和云端同步一次（最多等 4 秒）。结果：'pulled'（用了云端的）、'pushed'、'offline'、'timeout'…，没登录是 null
  const ready = (async () => {
    if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
    await Pilot.ready;
    if (!signedIn()) return null;
    return Promise.race([sync().catch(() => 'offline'), new Promise((res) => setTimeout(() => res('timeout'), 4000))]);
  })();

  return { get, set, needsExplain, chooseUi, chooseExplain, sync, push, log, FIELDS, OPTIONS, DEFAULTS, KEY, ready };
})();
