// 试点账号（Phase 0 验证）：登录检查、顶栏显示代号和退出、作答记录上传到 Supabase。
// 放在每个学生页面的 <head> 里，顺序：vendor/supabase.js → supabase-config.js → pilot.js。
//
// - 没登录的人是访客：可以浏览和做题，记录只存在这台电脑的浏览器里，不上传；顶栏有「Sign in」入口。
// - supabase-config.js 里 requireLogin 为 true 时，不允许访客，没登录的人会被带到 login.html。
// - 学生只能用管理员建好的代号（P01）登录，网站不开放注册。
// - 每次作答先存进浏览器里的上传队列（sat-sync-queue-v1），再分批上传；每条有唯一 id，重复上传会被数据库忽略。
//   断网时留在队列里，联网、刷新或下次打开页面时自动补传。
// - 同一台电脑换人登录时，上一个人的本地学习数据（看板、错题、笔记等）先收起来，等他再登录时放回去，
//   这样两个学生不会看到彼此的记录。
window.Pilot = (() => {
  const cfg = window.SAT_SUPABASE || {};
  const enabled = !!(cfg.url && cfg.key && window.supabase);
  const onLoginPage = /(^|\/)login\.html$/.test(location.pathname);
  const QUEUE_KEY = 'sat-sync-queue-v1';
  const OWNER_KEY = 'sat-owner-v1';
  const STASH_PREFIX = 'sat-stash-v1:';
  // 属于某个学生的本地数据。换人登录时整体收起、放回
  const PERSONAL_KEYS = ['sat-answers-v1', 'sat-progress-v1', 'sat-flags-v1', 'sat-notes-v1', 'sat-mock-attempts-v1', 'sat-mock-state-v1',
    'sat-dashboard-v1', 'sat-activity-v1', 'sat-goals-v1', 'sat-wordbook-v1', 'sat-mymistakes-v1', 'sat-reasons-v1', 'sat-word-sources-v1', 'sat-prefs-v1',
    'sat-tour-v1', 'sat-tips-v1']; // 导览和第一次提示看没看过，也是每个人自己的
  const REASONS = ['english_comprehension', 'knowledge_gap', 'reasoning_mistake', 'other_unsure'];

  const sb = enabled ? window.supabase.createClient(cfg.url, cfg.key) : null;
  const storageKey = enabled ? `sb-${new URL(cfg.url).hostname.split('.')[0]}-auth-token` : '';
  const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

  // 浏览器里存着的登录信息（不用联网就能读到，页面脚本运行前就要知道是谁）
  function storedUser() {
    const s = readJSON(storageKey, null);
    return s?.user || s?.currentSession?.user || null;
  }
  const pilotIdOf = (u) => (u?.user_metadata?.pilot_id ? String(u.user_metadata.pilot_id) : null);

  // ---------- 换人登录时收起 / 放回本地数据 ----------
  // 访客也算一个「主人」（GUEST）：试点学生登录时把访客的本地数据收起来，退出时放回去。
  function adoptOwner(uid) {
    if (!uid) return;
    // 以前没人登录过的电脑：原有的本地记录归访客，不归第一个登录的学生，也不会上传，免得混进试点数据
    const owner = localStorage.getItem(OWNER_KEY) || (uid === GUEST ? null : GUEST);
    if (owner === uid) return;
    if (owner) {
      const stash = {};
      for (const k of PERSONAL_KEYS) { const v = localStorage.getItem(k); if (v != null) stash[k] = v; }
      try { localStorage.setItem(STASH_PREFIX + owner, JSON.stringify(stash)); } catch { return; } // 存不下就不换，免得丢数据
      PERSONAL_KEYS.forEach((k) => localStorage.removeItem(k));
    }
    const mine = readJSON(STASH_PREFIX + uid, null);
    if (mine) {
      for (const [k, v] of Object.entries(mine)) { try { localStorage.setItem(k, v); } catch { /* 忽略 */ } }
      localStorage.removeItem(STASH_PREFIX + uid);
    }
    localStorage.setItem(OWNER_KEY, uid);
  }

  const GUEST = 'guest';
  const state = { user: null, pilotId: null, role: null }; // role: 'pilot' | 'admin' | null（null = 访客）
  const gate = enabled && cfg.requireLogin && !onLoginPage;
  const goLogin = (msg) => {
    const next = location.pathname.split('/').pop() + location.search + location.hash;
    location.replace(`login.html?next=${encodeURIComponent(next || 'index.html')}${msg ? `&msg=${msg}` : ''}`);
  };

  // 页面脚本读本地数据之前，先按存着的登录信息换好主人
  const early = enabled ? storedUser() : null;
  if (!onLoginPage) adoptOwner(early ? early.id : GUEST);
  if (gate) {
    if (!early) goLogin();
    // 确认身份之前先不显示页面
    const st = document.createElement('style');
    st.id = 'pilot-wait';
    st.textContent = 'body{visibility:hidden}';
    document.head.appendChild(st);
  }
  const reveal = () => document.getElementById('pilot-wait')?.remove();

  // 判断这个账号是试点学生、管理员，还是不能用（停用、没有代号）
  async function resolveRole(user) {
    const { data: row, error } = await sb.from('pilot_students').select('pilot_id,active').eq('user_id', user.id).maybeSingle();
    if (error) throw error;
    if (row) return row.active ? { role: 'pilot', pilotId: row.pilot_id } : { role: null, reason: 'inactive' };
    const { data: isAdmin, error: e2 } = await sb.rpc('is_admin');
    if (e2) throw e2;
    return isAdmin ? { role: 'admin', pilotId: null } : { role: null, reason: 'noaccess' };
  }

  let readyResolve;
  const ready = new Promise((r) => (readyResolve = r));
  async function boot() {
    if (!enabled || onLoginPage) { reveal(); return readyResolve(state); }
    let user = null, offline = false;
    try {
      const { data, error } = await sb.auth.getSession();
      user = data.session?.user || null;
      if (error) offline = true;
    } catch { offline = true; }
    if (!user && early && (offline || !navigator.onLine)) user = early; // 断网时用存着的登录信息
    if (!user) {
      if (gate) return goLogin();
      if (early) { adoptOwner(GUEST); location.reload(); return; } // 存着的登录已经失效：换回访客数据重新打开
      reveal(); addBadge(); return readyResolve(state);
    }
    state.user = user;
    try {
      const r = await resolveRole(user);
      if (!r.role) { await sb.auth.signOut().catch(() => {}); adoptOwner(GUEST); return goLogin(r.reason); }
      state.role = r.role; state.pilotId = r.pilotId;
    } catch {
      // 连不上数据库：先按登录信息里的代号算，联网后再上传
      state.pilotId = pilotIdOf(user); state.role = state.pilotId ? 'pilot' : null;
    }
    adoptOwner(user.id);
    reveal();
    addBadge();
    readyResolve(state);
    if (state.role === 'pilot') { flush(); pull(); }
  }

  // ---------- 顶栏：代号、待上传条数、退出 ----------
  function addBadge() {
    // pilot.js 在 <head> 里加载，没登录时很快就走到这里：等页面主体出来再放
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', addBadge, { once: true }); return; }
    if (document.getElementById('pilot-badge')) return;
    const box = document.createElement('span');
    box.id = 'pilot-badge';
    box.className = 'pilot-badge';
    box.setAttribute('data-no-i18n', '');
    if (state.user) {
      const label = state.pilotId || (state.role === 'admin' ? 'Admin' : state.user.email);
      box.innerHTML = '<b class="pilot-id"></b> <span class="pilot-sync muted"></span> <button type="button" class="pilot-out">Sign out</button>';
      box.querySelector('.pilot-id').textContent = label;
      box.querySelector('.pilot-out').addEventListener('click', signOut);
    } else {
      // 访客：做题记录只存在这台电脑上
      const next = location.pathname.split('/').pop() + location.search + location.hash;
      box.innerHTML = '<span class="pilot-guest muted" title="Your answers are saved on this device only.">Guest</span> <a class="pilot-in" href=""></a>';
      const a = box.querySelector('.pilot-in');
      a.href = `login.html?next=${encodeURIComponent(next || 'index.html')}`;
      a.textContent = 'Pilot sign in';
    }
    const top = document.querySelector('.top .topnav') || document.querySelector('.top');
    const menu = document.getElementById('more-menu');
    if (top) top.appendChild(box);
    else if (menu) menu.appendChild(box);
    else { box.classList.add('floating'); document.body.appendChild(box); }
    showPending();
  }
  function showPending() {
    const el = document.querySelector('#pilot-badge .pilot-sync');
    if (!el) return;
    const n = mineIn(QUEUE_KEY).length + mineIn(REPORT_KEY).length; // 语言使用记录在后台上传，不算进「待上传」
    el.textContent = n ? `· ${n} to upload` : '';
    el.title = n ? 'These answers are saved on this device and will upload when you are online.' : '';
  }

  async function signOut() {
    await flush().catch(() => {});
    await sb.auth.signOut().catch(() => {});
    // 退出时不删除本地数据：收起来，本人再登录时放回；换回访客自己的本地数据
    adoptOwner(GUEST);
    location.replace('login.html?msg=signedout');
  }

  // ---------- 上传队列 ----------
  // 两个队列：作答（pilot_attempts）和错因（pilot_error_reports）。都只追加，靠唯一 id 防重复
  const REPORT_KEY = 'sat-sync-reports-v1';
  const LANG_KEY = 'sat-sync-lang-v1';
  const queue = (key = QUEUE_KEY) => readJSON(key, []);
  const mineIn = (key) => { const u = state.user?.id || early?.id; return queue(key).filter((r) => r._u === u); };
  const mine = () => mineIn(QUEUE_KEY).concat(mineIn(REPORT_KEY), mineIn(LANG_KEY));
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

  const FIELDS = ['id', 'question_id', 'source', 'section', 'domain', 'skill', 'difficulty', 'selected_answer', 'is_correct', 'time_spent_seconds',
    'vocabulary_lookup_count', 'translation_support_used', 'simplified_question_result', 'attempt_kind', 'parallel_of', 'set_id', 'created_at'];
  const REPORT_FIELDS = ['id', 'question_id', 'attempt_id', 'reason', 'source', 'created_at'];
  const LANG_FIELDS = ['id', 'event', 'language', 'trigger', 'question_id', 'word', 'source', 'created_at'];
  const TABLES = [
    { key: QUEUE_KEY, table: 'pilot_attempts', fields: FIELDS },
    { key: REPORT_KEY, table: 'pilot_error_reports', fields: REPORT_FIELDS },
    { key: LANG_KEY, table: 'pilot_language_events', fields: LANG_FIELDS },
  ];
  const canRecord = (u) => enabled && u && (state.role === 'pilot' || (!state.role && pilotIdOf(u)));
  function enqueue(key, row) {
    const q = queue(key);
    q.push(row);
    if (!writeJSON(key, q.slice(-5000))) return false;
    showPending();
    clearTimeout(enqueue.h);
    enqueue.h = setTimeout(flush, 800);
    return true;
  }

  // 记一次作答。返回这条记录的 id（没登录试点账号时返回 null，只存本地）
  function recordAttempt(a) {
    const u = state.user || early;
    if (!canRecord(u)) return null;
    const row = { id: a.id || uuid(), _u: u.id };
    for (const k of FIELDS) if (k !== 'id' && a[k] !== undefined) row[k] = a[k];
    // 和数据库的检查条件保持一致，免得一条不合格的记录卡住整个队列
    const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
    if (!['reading_writing', 'math'].includes(row.section)) row.section = null;
    if (!['easy', 'medium', 'hard'].includes(row.difficulty)) row.difficulty = null;
    row.question_id = clip(row.question_id, 80) || 'unknown';
    row.domain = clip(row.domain, 60); row.skill = clip(row.skill, 60);
    row.selected_answer = clip(row.selected_answer, 40);
    row.is_correct = !!row.is_correct;
    row.time_spent_seconds = Number.isFinite(row.time_spent_seconds) ? Math.max(0, Math.min(86400, Math.round(row.time_spent_seconds))) : null;
    row.vocabulary_lookup_count = Math.max(0, Math.min(1000, Number(row.vocabulary_lookup_count) || 0));
    row.created_at = row.created_at || new Date().toISOString();
    return enqueue(QUEUE_KEY, row) ? row.id : null;
  }

  // 记一次学生自报的错因（错题本里选、改选或取消都调用一次；reason 为 null 表示取消）。
  // 不改已上传的作答，而是在 pilot_error_reports 里加一行；同一道题以最新一行为准。
  // attempt_id 不传时，自动找这道题最近一次做错、并且已经记进上传队列的作答。
  function recordReason({ question_id, reason = null, attempt_id, source = 'mistakes', at } = {}) {
    const u = state.user || early;
    if (!canRecord(u) || !question_id) return null;
    if (reason != null && !REASONS.includes(reason)) { console.warn('[pilot] unknown reason:', reason); return null; }
    const row = {
      id: uuid(), _u: u.id, question_id: String(question_id).slice(0, 80),
      attempt_id: attempt_id || lastWrongAttempt(question_id), reason, source: String(source).slice(0, 30),
      created_at: new Date(at || Date.now()).toISOString(),
    };
    return enqueue(REPORT_KEY, row) ? row.id : null;
  }
  // 记一次语言使用（prefs.js 调用）：看解析用的语言、查词时显示的释义、设置偏好。
  // 只是辅助证据：选中文或点开中文解析不代表英语不好，不进入能力判断。
  const LANG_EVENTS = ['explanation_view', 'vocab_view', 'preferences_set'];
  function recordLanguageEvent({ event, language, trigger = 'default', question_id, word, source } = {}) {
    const u = state.user || early;
    if (!canRecord(u) || !LANG_EVENTS.includes(event) || !['en', 'zh', 'both'].includes(language)) return null;
    const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
    return enqueue(LANG_KEY, {
      id: uuid(), _u: u.id, event, language, trigger: ['default', 'toggle', 'save', 'skip'].includes(trigger) ? trigger : 'default',
      question_id: clip(question_id, 80), word: clip(word, 60), source: clip(source || 'practice', 30), created_at: new Date().toISOString(),
    }) ? true : null;
  }

  function lastWrongAttempt(qid) {
    const log = readJSON('sat-answers-v1', []);
    for (let i = log.length - 1; i >= 0; i--) if (log[i].id === qid && !log[i].ok && log[i].uid) return log[i].uid;
    const mocks = readJSON('sat-mock-attempts-v1', []);
    for (let i = mocks.length - 1; i >= 0; i--) {
      const d = (mocks[i].detail || []).find((x) => x.q?.id === qid && !x.ok && x.uid);
      if (d) return d.uid;
    }
    return null;
  }

  let flushing = null;
  function flush() {
    if (flushing) return flushing;
    // 结果用 pilot:sync 事件告诉页面（ui.js 据此显示「已上传」或「上传失败」），只在服务器确认之后才算上传成功
    let uploaded = 0, backlog = 0, failed = false;
    flushing = (async () => {
      if (!enabled || state.role !== 'pilot' || !navigator.onLine) return;
      for (const T of TABLES) for (let round = 0; round < 20; round++) {
        const batch = mineIn(T.key).slice(0, 200);
        if (!batch.length) break;
        const rows = batch.map((r) => { const o = {}; for (const k of T.fields) if (r[k] !== undefined) o[k] = r[k]; return o; });
        const { error } = await sb.from(T.table).upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
        let sent = new Set(batch.map((r) => r.id));
        if (error) {
          // 22xxx / 23xxx：数据本身不合格。逐条重传，把不合格的挪到 sat-sync-rejected-v1，别让它卡住后面的记录
          if (!/^2[23]/.test(error.code || '')) { console.warn('[pilot] upload failed, will retry later:', error.message); failed = true; break; }
          const bad = [];
          for (const r of rows) {
            const { error: e1 } = await sb.from(T.table).upsert([r], { onConflict: 'id', ignoreDuplicates: true });
            if (e1 && /^2[23]/.test(e1.code || '')) bad.push({ ...r, error: e1.message });
            else if (e1) { sent = new Set(); failed = true; break; }
          }
          if (bad.length) { console.warn('[pilot] rejected rows:', bad); writeJSON('sat-sync-rejected-v1', readJSON('sat-sync-rejected-v1', []).concat(bad).slice(-200)); }
          if (!sent.size) break;
        }
        writeJSON(T.key, queue(T.key).filter((r) => !sent.has(r.id)));
        uploaded += sent.size;
        // 存了两分钟以上才传上去的，算「离线时保存的」，传完告诉学生一声；刚做的题照常静默上传
        backlog += batch.filter((r) => sent.has(r.id) && Date.now() - Date.parse(r.created_at || 0) > 120000).length;
        showPending();
      }
    })().catch(() => { failed = true; }).finally(() => {
      flushing = null;
      dispatchEvent(new CustomEvent('pilot:sync', { detail: { uploaded, backlog, failed, pending: mine().length } }));
    });
    return flushing;
  }
  addEventListener('online', () => flush());
  setInterval(() => { if (mine().length) flush(); }, 60000);

  // ---------- 换设备：把云端自己的练习记录合并回本地，看板和错题本才完整 ----------
  async function pull(force) {
    const last = Number(sessionStorage.getItem('sat-pulled-v1') || 0);
    if (!force && Date.now() - last < 10 * 60 * 1000) return;
    const got = [];
    for (let from = 0; from < 20000; from += 1000) {
      const { data, error } = await sb.from('pilot_attempts')
        .select('id,question_id,domain,skill,difficulty,selected_answer,is_correct,time_spent_seconds,created_at')
        .eq('user_id', state.user.id).eq('source', 'practice').order('created_at').range(from, from + 999);
      if (error) return;
      got.push(...data);
      if (data.length < 1000) break;
    }
    sessionStorage.setItem('sat-pulled-v1', String(Date.now()));
    await pullReasons().catch(() => {});
    const log = readJSON('sat-answers-v1', []);
    const have = new Set(log.map((r) => r.uid).filter(Boolean));
    const add = got.filter((r) => !have.has(r.id)).map((r) => ({
      uid: r.id, id: r.question_id, domain: r.domain, skill: r.skill, diff: r.difficulty, ans: r.selected_answer,
      ok: r.is_correct, t: Date.parse(r.created_at), sec: r.time_spent_seconds,
    }));
    if (!add.length) return;
    const merged = log.concat(add).sort((a, b) => (a.t || 0) - (b.t || 0)).slice(-3000);
    writeJSON('sat-answers-v1', merged);
    // 错题本和做题页用的「每道题做过几次、最后一次对不对」也按合并后的记录更新
    const progress = readJSON('sat-progress-v1', {});
    for (const id of new Set(add.map((r) => r.id))) {
      const recs = merged.filter((r) => r.id === id);
      const last = recs[recs.length - 1];
      progress[id] = { tries: Math.max(progress[id]?.tries || 0, recs.length), lastCorrect: !!last.ok };
    }
    writeJSON('sat-progress-v1', progress);
  }

  // 错因：每道题取云端最新的一行，比本地新就覆盖本地的 sat-reasons-v1（{ 题目id: { reason, at } }）
  async function pullReasons() {
    const latest = {};
    for (let from = 0; from < 20000; from += 1000) {
      const { data, error } = await sb.from('pilot_error_reports').select('question_id,reason,created_at')
        .eq('user_id', state.user.id).order('created_at').range(from, from + 999);
      if (error) return;
      for (const r of data) latest[r.question_id] = r;
      if (data.length < 1000) break;
    }
    const local = readJSON('sat-reasons-v1', {});
    let changed = false;
    for (const [qid, r] of Object.entries(latest)) {
      const at = Date.parse(r.created_at);
      if (local[qid] && (local[qid].at || 0) >= at) continue;
      if (r.reason) local[qid] = { reason: r.reason, at }; else delete local[qid];
      changed = true;
    }
    if (changed) writeJSON('sat-reasons-v1', local);
  }

  // 登录页登录成功后调用：确认身份、换好本地数据主人、拉回云端记录，再跳转
  async function completeLogin(user) {
    const r = await resolveRole(user);
    if (!r.role) { await sb.auth.signOut().catch(() => {}); return r; }
    Object.assign(state, { user, role: r.role, pilotId: r.pilotId });
    adoptOwner(user.id);
    // 学习偏好：云端有就用云端的；没有就把这台设备上访客选好的带上去（prefs.js）
    await window.Prefs?.sync().catch(() => {});
    if (r.role === 'pilot') { await flush().catch(() => {}); await pull(true).catch(() => {}); }
    return r;
  }

  boot();
  return { GUEST, completeLogin, ready, state, recordAttempt, recordReason, recordLanguageEvent, REASONS, flush, signOut, adoptOwner, client: sb, enabled, uuid, pilotIdOf };
})();
