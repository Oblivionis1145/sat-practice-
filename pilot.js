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
    'sat-dashboard-v1', 'sat-activity-v1', 'sat-goals-v1', 'sat-wordbook-v1', 'sat-mymistakes-v1', 'sat-reasons-v1', 'sat-review-v1', 'sat-word-sources-v1', 'sat-prefs-v1',
    'sat-settings-meta-v1', 'sat-backfill-v1',
    'sat-tour-v1', 'sat-tips-v1']; // 导览和第一次提示看没看过，也是每个人自己的
  // other_unsure 是以前的选项，旧数据里还有；time_pressure 需要 setup.sql 第 11 部分
  const REASONS = ['english_comprehension', 'knowledge_gap', 'reasoning_mistake', 'other_unsure', 'time_pressure'];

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
  // 返回 true 表示换好了（或者本来就是这个人）。存不下（浏览器存储满了）时返回 false：
  // 这时不换、也不删上一个人的数据，调用的地方必须拦住，不能让下一个人看到或写进上一个人的记录
  function adoptOwner(uid) {
    if (!uid) return true;
    // 以前没人登录过的电脑：原有的本地记录归访客，不归第一个登录的学生，也不会上传，免得混进试点数据
    const owner = localStorage.getItem(OWNER_KEY) || (uid === GUEST ? null : GUEST);
    if (owner === uid) return true;
    if (owner) {
      const stash = {};
      for (const k of PERSONAL_KEYS) { const v = localStorage.getItem(k); if (v != null) stash[k] = v; }
      try { localStorage.setItem(STASH_PREFIX + owner, JSON.stringify(stash)); } catch { return false; } // 存不下就不换，免得丢数据
      PERSONAL_KEYS.forEach((k) => localStorage.removeItem(k));
    }
    const mine = readJSON(STASH_PREFIX + uid, null);
    if (mine) {
      for (const [k, v] of Object.entries(mine)) { try { localStorage.setItem(k, v); } catch { /* 忽略 */ } }
      localStorage.removeItem(STASH_PREFIX + uid);
    }
    localStorage.setItem(OWNER_KEY, uid);
    return true;
  }
  // 换不了主人时：盖住页面，说明原因。不显示任何学习数据
  function blockForStorage() {
    const show = () => {
      document.getElementById('pilot-wait')?.remove();
      const box = document.createElement('div');
      box.className = 'pilot-block';
      box.setAttribute('role', 'alert');
      box.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:24px;background:var(--bg,#fff);color:inherit;font:16px/1.5 system-ui,sans-serif;text-align:center';
      box.innerHTML = '<div style="max-width:30em"><h2 style="margin:0 0 .5em">This browser is out of storage space</h2><p>Another account\'s study records are saved in this browser, and there is not enough space to set them aside safely. To keep each student\'s records separate, nothing is shown until space is freed.</p><p>Free space by clearing other websites\' data, or use a different browser. Nothing has been deleted.</p></div>';
      document.body.appendChild(box);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show, { once: true }); else show();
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
  let swapFailed = false;
  if (!onLoginPage && !adoptOwner(early ? early.id : GUEST)) {
    swapFailed = true;
    // 不让页面脚本读到别人的数据：先把个人数据的读取挡住（页面会被盖住，不渲染）
    const st = document.createElement('style'); st.id = 'pilot-wait'; st.textContent = 'body>*:not(.pilot-block){visibility:hidden}';
    document.head.appendChild(st);
    blockForStorage();
  }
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
    if (swapFailed) return; // 页面已经盖住，什么都不做（也不上传、不拉取，免得写进别人的本地数据）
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
      if (early) { if (adoptOwner(GUEST)) location.reload(); else blockForStorage(); return; } // 存着的登录已经失效：换回访客数据重新打开
      reveal(); addBadge(); return readyResolve(state);
    }
    state.user = user;
    try {
      const r = await resolveRole(user);
      if (!r.role) { await sb.auth.signOut().catch(() => {}); if (!adoptOwner(GUEST)) return blockForStorage(); return goLogin(r.reason); }
      state.role = r.role; state.pilotId = r.pilotId;
    } catch {
      // 连不上数据库：先按登录信息里的代号算，联网后再上传
      state.pilotId = pilotIdOf(user); state.role = state.pilotId ? 'pilot' : null;
    }
    if (!adoptOwner(user.id)) return blockForStorage();
    reveal();
    addBadge();
    readyResolve(state);
    if (syncsRecords()) { backfill(); flush(); pull().catch(() => {}); }
    if (state.role) syncSettings().catch(() => {});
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
    // 待上传：作答、错因、模考成绩、单词本（语言使用记录在后台上传，不算进去）
    const n = mineIn(QUEUE_KEY).length + mineIn(REPORT_KEY).length + mineIn(MOCK_KEY).length + mineIn(VOCAB_KEY).length;
    const bad = mineIn(REJECTED_KEY).length;
    const parts = [];
    if (n) parts.push(`${n} to upload`);
    if (bad) parts.push(`${bad} not accepted`);
    if (state.storageFull) parts.push('storage full');
    if (state.blocked === 'inactive') parts.push('uploads paused');
    el.textContent = parts.length ? '· ' + parts.join(' · ') : '';
    el.classList.toggle('bad', !!(bad || state.storageFull || state.blocked));
    el.title = [
      n ? 'These records are saved on this device and will upload when you are online.' : '',
      bad ? 'Some records were refused by the server. They are kept on this device for your teacher to check.' : '',
      state.storageFull ? 'This browser is out of storage space. New answers may not be saved. Free some space.' : '',
      state.blocked === 'inactive' ? 'This account cannot upload right now. Records stay on this device.' : '',
    ].filter(Boolean).join(' ');
  }

  async function signOut() {
    await flush().catch(() => {});
    await sb.auth.signOut().catch(() => {});
    // 退出时不删除本地数据：收起来，本人再登录时放回；换回访客自己的本地数据
    if (!adoptOwner(GUEST)) return blockForStorage();
    location.replace('login.html?msg=signedout');
  }

  // ---------- 上传队列 ----------
  // 每种记录一个队列，都只追加，靠唯一 id 防重复（数据库 on conflict do nothing）。
  // 服务器确认收到以后才从队列里删。队列不设上限（以前超过 5000 条会悄悄删掉最早的）；存不下时在顶栏提示。
  const REPORT_KEY = 'sat-sync-reports-v1';
  const LANG_KEY = 'sat-sync-lang-v1';
  const MOCK_KEY = 'sat-sync-mock-v1';
  const VOCAB_KEY = 'sat-sync-vocab-v1';
  const REJECTED_KEY = 'sat-sync-rejected-v1'; // 服务器拒收的记录（数据不合格）。带着主人 id 留在本机，不删，顶栏显示条数
  const queue = (key = QUEUE_KEY) => readJSON(key, []);
  const mineIn = (key) => { const u = state.user?.id || early?.id; return queue(key).filter((r) => r._u === u); };
  const mine = () => [QUEUE_KEY, REPORT_KEY, LANG_KEY, MOCK_KEY, VOCAB_KEY].flatMap(mineIn);
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  const clip = (v, n) => (v == null ? null : String(v).slice(0, n));

  const FIELDS = ['id', 'question_id', 'source', 'section', 'domain', 'skill', 'difficulty', 'selected_answer', 'is_correct', 'time_spent_seconds',
    'vocabulary_lookup_count', 'translation_support_used', 'simplified_question_result', 'attempt_kind', 'parallel_of', 'set_id', 'created_at'];
  const REPORT_FIELDS = ['id', 'question_id', 'attempt_id', 'reason', 'source', 'created_at'];
  const LANG_FIELDS = ['id', 'event', 'language', 'trigger', 'question_id', 'word', 'source', 'created_at'];
  const MOCK_FIELDS = ['id', 'test_file', 'test_title', 'kind', 'sections', 'items', 'question_count', 'correct_count', 'started_at', 'created_at'];
  const VOCAB_FIELDS = ['id', 'action', 'word', 'pos', 'en', 'zh', 'syn', 'cat', 'example', 'question_id', 'source', 'created_at'];
  const TABLES = [
    { key: MOCK_KEY, table: 'pilot_mock_results', fields: MOCK_FIELDS },
    { key: QUEUE_KEY, table: 'pilot_attempts', fields: FIELDS },
    { key: REPORT_KEY, table: 'pilot_error_reports', fields: REPORT_FIELDS },
    { key: VOCAB_KEY, table: 'pilot_vocab_events', fields: VOCAB_FIELDS },
    { key: LANG_KEY, table: 'pilot_language_events', fields: LANG_FIELDS },
  ];
  // 只有试点学生的学习记录上传。管理员账号不上传（Gary 2026-12-16 决定：测试学习数据用试点代号登录）
  const syncsRecords = () => state.role === 'pilot';
  const canRecord = (u) => enabled && u && (syncsRecords() || (!state.role && pilotIdOf(u)));
  // 浏览器存储满了：记下来，顶栏提示（页面脚本存不下自己的本地记录时也调用）
  function noteStorageFull(full = true) { if (state.storageFull !== full) { state.storageFull = full; showPending(); } }
  function enqueue(key, row) {
    const q = queue(key);
    q.push(row);
    if (!writeJSON(key, q)) { noteStorageFull(); console.warn('[pilot] storage full, record not queued:', row); return false; }
    noteStorageFull(false);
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
    if (!['practice', 'mock', 'review'].includes(row.source)) row.source = 'practice';
    if (!['reading_writing', 'math'].includes(row.section)) row.section = null;
    if (!['easy', 'medium', 'hard'].includes(row.difficulty)) row.difficulty = null;
    row.question_id = clip(row.question_id, 80) || 'unknown';
    row.domain = clip(row.domain, 60); row.skill = clip(row.skill, 60);
    row.selected_answer = clip(row.selected_answer, 40);
    row.is_correct = !!row.is_correct;
    row.time_spent_seconds = Number.isFinite(row.time_spent_seconds) ? Math.max(0, Math.min(86400, Math.round(row.time_spent_seconds))) : null;
    // 没量过查词次数（比如模考）就是 null，不当成 0
    const vl = Number(row.vocabulary_lookup_count);
    row.vocabulary_lookup_count = row.vocabulary_lookup_count == null || !Number.isFinite(vl) ? null : Math.max(0, Math.min(1000, Math.round(vl)));
    row.created_at = row.created_at || new Date().toISOString();
    return enqueue(QUEUE_KEY, row) ? row.id : null;
  }

  // 记一次模考成绩（不含估分）。返回成绩的 id，逐题作答的 set_id 用它
  function recordMockResult(m) {
    const u = state.user || early;
    if (!canRecord(u) || !m) return null;
    const items = (m.items || []).slice(0, 300).map((x) => ({ q: clip(x.q, 80), sec: x.sec || null, mod: x.mod || null, n: x.n ?? null }));
    const n = items.length, ok = Math.max(0, Math.min(n, Number(m.correct_count) || 0));
    if (!n) return null;
    const row = {
      id: uuid(), _u: u.id, test_file: clip(m.test_file, 80) || 'unknown', test_title: clip(m.test_title, 200) || '',
      kind: m.kind === 'diagnostic' ? 'diagnostic' : 'full', sections: m.sections && typeof m.sections === 'object' ? m.sections : {},
      items, question_count: n, correct_count: ok, started_at: m.started_at || null, created_at: m.created_at || new Date().toISOString(),
    };
    return enqueue(MOCK_KEY, row) ? row.id : null;
  }

  // 记一次单词本变化：add（加词或改释义，带完整释义）、remove（删词）、link / unlink（单词和错题的关联）
  const VOCAB_ACTIONS = ['add', 'remove', 'link', 'unlink'];
  function recordVocab({ action, word, pos, en, zh, syn, cat, example, question_id, source = 'vocab', at } = {}) {
    const u = state.user || early;
    const w = String(word || '').trim().toLowerCase().slice(0, 48);
    if (!canRecord(u) || !VOCAB_ACTIONS.includes(action) || !w) return null;
    const row = { id: uuid(), _u: u.id, action, word: w, source: clip(source, 30) || 'vocab', created_at: new Date(at || Date.now()).toISOString() };
    if (action === 'add') Object.assign(row, { pos: clip(pos || '', 20), en: clip(en || '', 500), zh: clip(zh || '', 200), syn: clip(syn || '', 200), cat: clip(cat || '', 20), example: clip(example || '', 500) });
    if (action === 'link' || action === 'unlink') row.question_id = clip(question_id, 80);
    return enqueue(VOCAB_KEY, row) ? row.id : null;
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

  // ---------- 补传：这台设备上还没进过上传队列的记录 ----------
  // 比如断网时打开页面没认出账号、浏览器存储满时没进队列。每次打开页面检查一遍：
  // 作答和模考按「有没有 uid / rid」判断（补传后写回，不会重复）；单词本和错因每台设备每个账号只补传一次
  function backfill() {
    const u = state.user;
    if (!canRecord(u)) return;
    const log = readJSON('sat-answers-v1', []);
    let n = 0;
    for (const r of log) {
      if (r.uid || !r.id) continue;
      const uid = recordAttempt({ question_id: r.id, source: 'practice', domain: r.domain, skill: r.skill, difficulty: r.diff,
        selected_answer: r.ans == null ? null : String(r.ans), is_correct: r.ok, time_spent_seconds: r.sec, vocabulary_lookup_count: r.vl ?? null,
        created_at: new Date(r.t || Date.now()).toISOString() });
      if (!uid) break; // 存不下：剩下的下次再补
      r.uid = uid; n++;
    }
    if (n) writeJSON('sat-answers-v1', log);
    const mocks = readJSON('sat-mock-attempts-v1', []);
    let m = 0;
    for (const a of mocks) {
      if (a.rid || a.pulled || !(a.detail || []).length) continue;
      const sections = {};
      for (const k of ['reading_writing', 'math']) {
        const c = a['count_' + k];
        if (c) sections[k] = { route: a['route_' + k] || null, c1: c.c1, n1: c.n1, c2: c.c2, n2: c.n2 };
      }
      const rid = recordMockResult({ test_file: a.file, test_title: a.title, kind: a.diagnostic ? 'diagnostic' : 'full', sections,
        items: a.detail.map((d) => ({ q: d.q?.id, sec: d.sec, mod: d.mod, n: d.n })), correct_count: a.detail.filter((d) => d.ok).length,
        started_at: a.startedAt ? new Date(a.startedAt).toISOString() : null, created_at: new Date(a.at || Date.now()).toISOString() });
      if (!rid) break;
      a.rid = rid; m++;
      for (const d of a.detail) {
        if (d.uid) continue;
        d.uid = recordAttempt({ question_id: d.q?.id, source: 'mock', section: d.sec, domain: d.q?.domain, skill: d.q?.skill, difficulty: d.q?.difficulty,
          selected_answer: d.ans == null ? null : String(d.ans), is_correct: d.ok, time_spent_seconds: d.time, set_id: rid,
          created_at: new Date(d.at || a.at || Date.now()).toISOString() }) || undefined;
      }
    }
    if (m) writeJSON('sat-mock-attempts-v1', mocks);
    const done = readJSON('sat-backfill-v1', {});
    if (!done.words) {
      let ok = true;
      for (const w of readJSON('sat-wordbook-v1', [])) ok = recordVocab({ action: 'add', ...w, at: w.added }) && ok;
      for (const l of readJSON('sat-word-sources-v1', [])) ok = recordVocab({ action: 'link', word: l.word, question_id: l.qid, source: l.created ? 'mistakes:created' : 'mistakes', at: l.at }) && ok;
      for (const [qid, r] of Object.entries(readJSON('sat-reasons-v1', {}))) if (r?.reason) ok = recordReason({ question_id: qid, reason: r.reason, at: r.at }) && ok;
      if (ok) writeJSON('sat-backfill-v1', { ...done, words: Date.now() }); // 有没存进队列的就下次整批再补（重复的记录按时间重放，不影响结果）
    }
  }

  let flushing = null;
  function flush() {
    if (flushing) return flushing;
    // 结果用 pilot:sync 事件告诉页面（ui.js 据此显示「已上传」或「上传失败」），只在服务器确认之后才算上传成功
    let uploaded = 0, backlog = 0, failed = false;
    flushing = (async () => {
      if (!enabled || !syncsRecords() || !navigator.onLine) return;
      for (const T of TABLES) for (let round = 0; round < 50; round++) {
        const batch = mineIn(T.key).slice(0, 200);
        if (!batch.length) break;
        const rows = batch.map((r) => { const o = {}; for (const k of T.fields) if (r[k] !== undefined) o[k] = r[k]; return o; });
        const { error } = await sb.from(T.table).upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
        let sent = new Set(batch.map((r) => r.id));
        if (error) {
          // 42501：没有写入权限（比如账号被停用）。记录留在本机，顶栏提示，不再重试这一轮
          if (error.code === '42501') { state.blocked = 'inactive'; showPending(); return; }
          // 22xxx / 23xxx：数据本身不合格。逐条重传，把不合格的挪到 sat-sync-rejected-v1（带主人 id，不删），别让它卡住后面的记录
          if (!/^2[23]/.test(error.code || '')) { console.warn('[pilot] upload failed, will retry later:', T.table, error.message); failed = true; break; }
          const bad = [];
          for (let i = 0; i < rows.length; i++) {
            const { error: e1 } = await sb.from(T.table).upsert([rows[i]], { onConflict: 'id', ignoreDuplicates: true });
            if (e1 && /^2[23]/.test(e1.code || '')) bad.push({ ...rows[i], _u: batch[i]._u, _table: T.table, _error: e1.message, _at: new Date().toISOString() });
            else if (e1) { sent = new Set(); failed = true; break; }
          }
          if (!sent.size) break;
          if (bad.length) {
            console.warn('[pilot] rejected rows:', bad);
            // 先存好拒收记录，再从队列里删；存不下就整批留在队列里，下次再试
            if (!writeJSON(REJECTED_KEY, readJSON(REJECTED_KEY, []).concat(bad))) { noteStorageFull(); break; }
          }
        }
        state.blocked = null;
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
  addEventListener('online', () => { flush(); pushSettings().catch(() => {}); });
  setInterval(() => {
    if (mine().length) flush();
    if (readJSON(SETTINGS_META, {}).dirty) pushSettings().catch(() => {});
  }, 60000);

  // ---------- 换设备：把云端自己的记录合并回本地，看板、错题本、单词本才完整 ----------
  // 分页读出自己的全部记录（按时间顺序）。读失败返回 null
  async function fetchAll(table, cols) {
    const got = [];
    for (let from = 0; from < 100000; from += 1000) {
      const { data, error } = await sb.from(table).select(cols).eq('user_id', state.user.id).order('created_at').order('id').range(from, from + 999);
      if (error) return null;
      got.push(...data);
      if (data.length < 1000) break;
    }
    return got;
  }
  // 两次拉取至少隔 30 秒。打开页面、切回这个标签页时都会拉一次，另一台设备刚做的题很快就能看到
  const PULL_GAP = 30 * 1000;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !syncsRecords()) return;
    flush(); pull().catch(() => {});
    syncSettings().catch(() => {});
  });
  const notMockOnly = (id) => !/^(demo-|q-)/.test(id || ''); // 和 mock.js 一样：模考专用题不进错题本
  async function pull(force) {
    if (!state.user) return;
    const PULLED = 'sat-pulled-v1:' + state.user.id;
    const last = Number(sessionStorage.getItem(PULLED) || 0);
    if (!force && Date.now() - last < PULL_GAP) return;
    const [atts, results] = await Promise.all([
      fetchAll('pilot_attempts', 'id,question_id,source,section,domain,skill,difficulty,selected_answer,is_correct,time_spent_seconds,vocabulary_lookup_count,set_id,created_at'),
      fetchAll('pilot_mock_results', 'id,test_file,test_title,kind,sections,items,started_at,created_at'),
    ]);
    if (!atts) return;
    sessionStorage.setItem(PULLED, String(Date.now()));
    await pullReasons().catch(() => {});
    await pullVocab().catch(() => {});

    // 1. 练习和错题重做 → sat-answers-v1
    const log = readJSON('sat-answers-v1', []);
    const have = new Set(log.map((r) => r.uid).filter(Boolean));
    const add = atts.filter((r) => r.source !== 'mock' && !have.has(r.id)).map((r) => {
      const o = { uid: r.id, id: r.question_id, domain: r.domain, skill: r.skill, diff: r.difficulty, ans: r.selected_answer, ok: r.is_correct, t: Date.parse(r.created_at), sec: r.time_spent_seconds };
      if (r.vocabulary_lookup_count != null) o.vl = r.vocabulary_lookup_count;
      return o;
    });
    const merged = add.length ? log.concat(add).sort((a, b) => (a.t || 0) - (b.t || 0)) : log;
    if (add.length && !writeJSON('sat-answers-v1', merged)) noteStorageFull();

    // 2. 模考 → sat-mock-attempts-v1。只合并逐题作答已经全部到齐的成绩（没到齐的下次再拉，不拿缺的题当答错）
    const attempts = readJSON('sat-mock-attempts-v1', []);
    const haveR = new Set(attempts.map((a) => a.rid).filter(Boolean));
    const bySet = {};
    for (const r of atts) if (r.source === 'mock' && r.set_id) (bySet[r.set_id] ||= new Map()).set(r.question_id, r);
    const newA = [];
    for (const m of results || []) {
      if (haveR.has(m.id)) continue;
      const rows = bySet[m.id] || new Map();
      if (!(m.items || []).every((it) => rows.has(it.q))) continue;
      const detail = m.items.map((it) => {
        const r = rows.get(it.q);
        return { sec: it.sec, mod: it.mod, n: it.n, q: { id: it.q, section: it.sec, domain: r.domain, skill: r.skill, difficulty: r.difficulty },
          ans: r.selected_answer ?? null, ok: !!r.is_correct, time: r.time_spent_seconds ?? null, at: Date.parse(r.created_at), uid: r.id };
      });
      const a = { rid: m.id, title: m.test_title, file: m.test_file, at: Date.parse(m.created_at), startedAt: m.started_at ? Date.parse(m.started_at) : null,
        pulled: true, slim: true, scores: {}, total: null, detail };
      if (m.kind === 'diagnostic') a.diagnostic = true;
      for (const [k, v] of Object.entries(m.sections || {})) {
        a.scores[k] = null; // 估分不上传；这里只表示「这次考了这一科」
        a['count_' + k] = { c1: v.c1 ?? 0, n1: v.n1 ?? 0, c2: v.c2 ?? 0, n2: v.n2 ?? 0 };
        if (v.route) a['route_' + k] = v.route;
      }
      newA.push(a);
    }
    const allAttempts = newA.length ? attempts.concat(newA).sort((a, b) => a.at - b.at) : attempts;
    if (newA.length && !writeJSON('sat-mock-attempts-v1', allAttempts)) noteStorageFull();

    // 3. 错题本和做题页用的「每道题做过几次、最后一次对不对」：按合并后的全部记录（练习 + 模考）重新算
    const ids = new Set([...add.map((r) => r.id), ...newA.flatMap((a) => a.detail.map((d) => d.q.id))].filter(notMockOnly));
    if (ids.size) {
      const recs = {};
      // 空白作答（模考里没答的题）不算做过、也不算做错：和 stats.js 的口径一样，不写进 sat-progress-v1
      const blank = (r) => Object.prototype.hasOwnProperty.call(r, 'ans') && (r.ans == null || String(r.ans).trim() === '');
      for (const r of merged) if (ids.has(r.id) && !blank(r)) (recs[r.id] ||= []).push({ ok: r.ok, t: r.t || 0 });
      for (const a of allAttempts) for (const d of a.detail || []) if (ids.has(d.q?.id) && !blank(d)) (recs[d.q.id] ||= []).push({ ok: d.ok, t: d.at || a.at || 0 });
      const progress = readJSON('sat-progress-v1', {});
      for (const id of ids) {
        const rs = (recs[id] || []).sort((a, b) => a.t - b.t);
        if (!rs.length) continue;
        progress[id] = { tries: Math.max(progress[id]?.tries || 0, rs.length), lastCorrect: !!rs[rs.length - 1].ok };
      }
      writeJSON('sat-progress-v1', progress);
    }
    if (add.length || newA.length) dispatchEvent(new CustomEvent('sat:synced'));
  }

  // 错因：每道题取云端最新的一行，比本地新就覆盖本地的 sat-reasons-v1（{ 题目id: { reason, at } }）
  async function pullReasons() {
    const rows = await fetchAll('pilot_error_reports', 'question_id,reason,created_at');
    if (!rows) return;
    const latest = {};
    for (const r of rows) latest[r.question_id] = r;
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

  // 单词本：按时间重放云端记录，每个词（和每个「词 ↔ 题」关联）以最后一条为准。
  // 本地比云端新的不覆盖：还在上传队列里的词跳过；本地加词时间晚于云端那条记录的也跳过
  async function pullVocab() {
    const ev = await fetchAll('pilot_vocab_events', 'action,word,pos,en,zh,syn,cat,example,question_id,source,created_at');
    if (!ev || !ev.length) return;
    const pending = new Set(mineIn(VOCAB_KEY).map((r) => r.word));
    const words = new Map(), links = new Map();
    for (const e of ev) {
      if (e.action === 'add' || e.action === 'remove') words.set(e.word, e);
      else links.set(e.word + '\n' + e.question_id, e);
    }
    const book = readJSON('sat-wordbook-v1', []);
    const byWord = new Map(book.map((w) => [w.word, w]));
    let changed = false;
    for (const [w, e] of words) {
      if (pending.has(w)) continue;
      const t = Date.parse(e.created_at), cur = byWord.get(w);
      if (e.action === 'add') {
        if (!cur) { byWord.set(w, { word: w, pos: e.pos || '', en: e.en || '', zh: e.zh || '', syn: e.syn || '', cat: e.cat || '', example: e.example || '', added: t }); changed = true; }
        else if ((cur.added || 0) <= t) {
          // 每条 add 记录都带这个词的完整释义（words.js），所以空的也照搬：另一台设备清空的字段这里也清空
          for (const k of ['pos', 'en', 'zh', 'syn', 'cat', 'example']) {
            if (e[k] == null && (k === 'syn' || k === 'cat')) continue; // 加这两列（2026-12）之前的记录没有同义词、分类：保留本机的
            if ((cur[k] || '') !== (e[k] || '')) { cur[k] = e[k] || ''; changed = true; }
          }
        }
      } else if (cur && (cur.added || 0) <= t) { byWord.delete(w); changed = true; }
    }
    if (changed) writeJSON('sat-wordbook-v1', [...byWord.values()].sort((a, b) => (b.added || 0) - (a.added || 0)));
    const src = readJSON('sat-word-sources-v1', []);
    let lchanged = false;
    for (const e of links.values()) {
      if (pending.has(e.word)) continue;
      const t = Date.parse(e.created_at);
      const i = src.findIndex((l) => l.word === e.word && l.qid === e.question_id);
      if (e.action === 'link' && i < 0) { src.push({ word: e.word, qid: e.question_id, at: t, created: e.source === 'mistakes:created' }); lchanged = true; }
      if (e.action === 'unlink' && i >= 0 && (src[i].at || 0) <= t) { src.splice(i, 1); lchanged = true; }
    }
    if (lchanged) writeJSON('sat-word-sources-v1', src);
    if (changed || lchanged) dispatchEvent(new CustomEvent('sat:synced'));
  }

  // ---------- 学习设置（考试日期、目标分、学习目标、自己填的成绩）跨设备同步 ----------
  // 本地数据在 sat-dashboard-v1 和 sat-goals-v1；sat-settings-meta-v1 记本地最后修改时间和「待上传」。
  // 和学习偏好（prefs.js）一样：两边以修改时间较新的为准。
  const SETTINGS_META = 'sat-settings-meta-v1';
  const settingsUser = () => (enabled && state.user && state.role ? state.user : null);
  function touchSettings() {
    writeJSON(SETTINGS_META, { updatedAt: Date.now(), dirty: true });
    clearTimeout(touchSettings.h);
    touchSettings.h = setTimeout(() => pushSettings().catch(() => {}), 800);
  }
  function settingsRow() {
    const d = readJSON('sat-dashboard-v1', {}) || {};
    const g = readJSON('sat-goals-v1', null);
    const tg = Number(d.target);
    return {
      exam_date: /^\d{4}-\d{2}-\d{2}$/.test(d.examDate || '') ? d.examDate : null,
      target_score: Number.isInteger(tg) && tg >= 400 && tg <= 1600 && tg % 10 === 0 ? tg : null,
      goals: g && typeof g === 'object' && !Array.isArray(g) ? g : null,
      scores: (Array.isArray(d.scores) ? d.scores : []).slice(-200),
      hide_onboard: !!d.hideOnboard,
    };
  }
  async function pushSettings() {
    const u = settingsUser();
    if (!u) return false;
    const meta = readJSON(SETTINGS_META, {});
    if (!meta.dirty) return true;
    const row = { user_id: u.id, ...settingsRow(), updated_at: new Date(meta.updatedAt || Date.now()).toISOString() };
    const { error } = await sb.from('user_study_settings').upsert(row, { onConflict: 'user_id' });
    if (error) { console.warn('[pilot] settings upload failed, will retry later:', error.message); return false; }
    const now = readJSON(SETTINGS_META, {});
    if (now.updatedAt === meta.updatedAt) writeJSON(SETTINGS_META, { updatedAt: meta.updatedAt, dirty: false });
    return true;
  }
  async function syncSettings() {
    const u = settingsUser();
    if (!u) return 'guest';
    const { data: row, error } = await sb.from('user_study_settings').select('exam_date,target_score,goals,scores,hide_onboard,updated_at').eq('user_id', u.id).maybeSingle();
    if (error) return 'offline';
    const meta = readJSON(SETTINGS_META, {});
    if (row) {
      const rt = Date.parse(row.updated_at);
      if (meta.dirty && (meta.updatedAt || 0) > rt) { await pushSettings(); return 'pushed'; }
      if (!meta.dirty && meta.updatedAt === rt) return 'same';
      const d = readJSON('sat-dashboard-v1', {}) || {};
      if (row.exam_date) d.examDate = row.exam_date; else delete d.examDate;
      if (row.target_score) d.target = row.target_score; else delete d.target;
      d.scores = Array.isArray(row.scores) ? row.scores : [];
      if (row.hide_onboard) d.hideOnboard = true; else delete d.hideOnboard;
      writeJSON('sat-dashboard-v1', d);
      if (row.goals) writeJSON('sat-goals-v1', row.goals); else localStorage.removeItem('sat-goals-v1');
      writeJSON(SETTINGS_META, { updatedAt: rt, dirty: false });
      dispatchEvent(new CustomEvent('sat:synced'));
      return 'pulled';
    }
    // 云端还没有：这个账号以前只存在本机的设置带上去
    const r = settingsRow();
    if (r.exam_date || r.target_score || r.goals || r.scores.length || r.hide_onboard) {
      if (!meta.dirty) writeJSON(SETTINGS_META, { updatedAt: Date.now(), dirty: true });
      await pushSettings();
      return 'migrated';
    }
    return 'none';
  }

  // 登录页登录成功后调用：确认身份、换好本地数据主人、拉回云端记录，再跳转
  async function completeLogin(user) {
    const r = await resolveRole(user);
    if (!r.role) { await sb.auth.signOut().catch(() => {}); return r; }
    Object.assign(state, { user, role: r.role, pilotId: r.pilotId });
    if (!adoptOwner(user.id)) { await sb.auth.signOut().catch(() => {}); Object.assign(state, { user: null, role: null, pilotId: null }); return { role: null, reason: 'storage' }; }
    // 学习偏好：云端有就用云端的；没有就把这台设备上访客选好的带上去（prefs.js）
    await window.Prefs?.sync().catch(() => {});
    if (syncsRecords()) { backfill(); await flush().catch(() => {}); await pull(true).catch(() => {}); }
    await syncSettings().catch(() => {});
    return r;
  }

  boot();
  return { GUEST, completeLogin, ready, state, recordAttempt, recordReason, recordLanguageEvent, recordMockResult, recordVocab, touchSettings, syncSettings,
    noteStorageFull, REASONS, flush, pull, signOut, adoptOwner, client: sb, enabled, uuid, pilotIdOf };
})();
