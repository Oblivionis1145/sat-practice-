// 试点账号（Phase 0 验证）：登录检查、换人时收起 / 放回本地数据、作答记录上传到 Supabase。
// 顶栏的代号、待上传条数和联网提示在 account-status.js：这里状态变了只发 pilot:status 事件，不画界面
// （例外：存储满、不能安全换人时的整页遮罩在这里，因为要赶在页面脚本之前盖住）。
// 放在每个学生页面的 <head> 里，顺序：vendor/supabase.js → supabase-config.js → attempts.js → pilot.js。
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
  const { KEYS, PERSONAL_KEYS, stashKey, read: readJSON, write: writeJSON } = Store;
  const QUEUE_KEY = KEYS.syncQueue;
  const OWNER_KEY = KEYS.owner;
  // other_unsure 是以前的选项，旧数据里还有；time_pressure 需要 setup.sql 第 11 部分
  const REASONS = ['english_comprehension', 'knowledge_gap', 'reasoning_mistake', 'other_unsure', 'time_pressure'];

  const sb = enabled ? window.supabase.createClient(cfg.url, cfg.key) : null;
  const storageKey = enabled ? `sb-${new URL(cfg.url).hostname.split('.')[0]}-auth-token` : '';

  // 浏览器里存着的登录信息（不用联网就能读到，页面脚本运行前就要知道是谁）
  function storedUser() {
    const s = readJSON(storageKey, null);
    return s?.user || s?.currentSession?.user || null;
  }
  const pilotIdOf = (u) => (u?.user_metadata?.pilot_id ? String(u.user_metadata.pilot_id) : null);

  // ---------- 换人登录时收起 / 放回本地数据 ----------
  // 访客也算一个「主人」（GUEST）：试点学生登录时把访客的本地数据收起来，退出时放回去。
  // 返回 true 表示换好了（或者本来就是这个人）。存不下（浏览器存储满了）时返回 false：
  // 这时恢复原样、两个人的数据都不删，调用的地方必须拦住，不能让下一个人看到或写进上一个人的记录
  const SWAP_KEY = KEYS.swap;
  const dropPersonal = () => PERSONAL_KEYS.forEach((k) => localStorage.removeItem(k));
  // 把收起来的一份放回去。有一项存不下或这份数据读不出来就返回 false；收起来的那份在这里不删
  function unpack(uid) {
    const packed = localStorage.getItem(stashKey(uid));
    if (packed == null) return true;
    try {
      const data = JSON.parse(packed);
      if (!data || typeof data !== 'object') return false;
      for (const k of PERSONAL_KEYS) if (typeof data[k] === 'string') localStorage.setItem(k, data[k]);
      return true;
    } catch { return false; }
  }
  // 换人的后半段：上一个人（from）的数据已经完整收好。页面中途关掉时，下次打开从这里重来，结果一样
  function finishSwap({ from, to }) {
    dropPersonal();
    if (unpack(to)) {
      localStorage.setItem(OWNER_KEY, to);
      localStorage.removeItem(SWAP_KEY);
      localStorage.removeItem(stashKey(to)); // 全部放回以后才删
      return true;
    }
    // 放不回去：退回上一个人。to 的那份还完整地收着
    dropPersonal();
    if (unpack(from)) { localStorage.removeItem(SWAP_KEY); localStorage.removeItem(stashKey(from)); }
    return false;
  }
  function adoptOwner(uid) {
    if (!uid) return true;
    try {
      const half = readJSON(SWAP_KEY, null);
      if (half?.from && half?.to && !finishSwap(half) && localStorage.getItem(SWAP_KEY)) return false;
      // 以前没人登录过的电脑：原有的本地记录归访客，不归第一个登录的学生，也不会上传，免得混进试点数据
      const owner = localStorage.getItem(OWNER_KEY) || GUEST;
      if (owner !== uid) {
        const stash = {};
        for (const k of PERSONAL_KEYS) { const v = localStorage.getItem(k); if (v != null) stash[k] = v; }
        localStorage.setItem(stashKey(owner), JSON.stringify(stash)); // 存不下就抛错，什么都还没动
        try { localStorage.setItem(SWAP_KEY, JSON.stringify({ from: owner, to: uid })); } catch { localStorage.removeItem(stashKey(owner)); return false; }
        if (!finishSwap({ from: owner, to: uid })) return false;
      } else if (localStorage.getItem(OWNER_KEY) == null) localStorage.setItem(OWNER_KEY, uid);
    } catch { return false; }
    Store.bindOwner(uid);
    return true;
  }
  // 盖住整个页面，不显示任何学习数据
  function cover(title, lines, button) {
    const show = () => {
      if (document.querySelector('.pilot-block')) return;
      document.getElementById('pilot-wait')?.remove();
      const box = document.createElement('div');
      box.className = 'pilot-block';
      box.setAttribute('role', 'alertdialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-labelledby', 'pilot-block-t');
      box.setAttribute('data-no-i18n', '');
      box.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:24px;background:var(--bg,#fff);color:inherit;font:16px/1.5 system-ui,sans-serif;text-align:center';
      box.innerHTML = `<div style="max-width:30em"><h2 id="pilot-block-t" style="margin:0 0 .5em">${title}</h2>${lines.map((x) => `<p>${x}</p>`).join('')}${button ? `<button type="button" class="btn primary">${button}</button>` : ''}</div>`;
      document.body.appendChild(box);
      for (const el of document.body.children) if (el !== box) el.inert = true; // 键盘也到不了后面的页面
      const b = box.querySelector('button');
      if (b) { b.addEventListener('click', () => location.reload()); b.focus(); }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show, { once: true }); else show();
  }
  // 换不了主人时：说明原因
  const blockForStorage = () => cover('This browser is out of storage space', [
    'Another account\'s study records are saved in this browser, and there is not enough space to switch accounts safely. Nothing has been deleted.',
    'Use a different browser for this account, or sign back in with the previous account.',
    '这个浏览器的存储空间不够，不能安全地切换账号。两个账号的记录都还在，没有删除。请换一个浏览器，或登录回原来的账号。']);
  // 别的标签页换了账号：这个旧页面停下来，不再读写和上传（store.js 也会拦住读写）
  let detached = false;
  function checkOwner() {
    if (!Store.ownerChanged()) return true;
    if (!detached) {
      detached = true;
      cover('The account changed in another tab', ['This page belongs to the previous account, so it has stopped saving. Answers already submitted are kept with that account.',
        '另一个标签页换了账号，这个页面已停止记录。之前提交的作答仍保存在原来的账号里。'], 'Reload · 重新打开');
    }
    return false;
  }
  addEventListener('storage', (e) => { if (e.key === KEYS.owner || e.key === null) checkOwner(); });
  addEventListener('pageshow', checkOwner);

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
    Store.bindOwner(early ? early.id : GUEST); // 本地数据还是上一个人的：登记成现在这个人，store.js 就会挡住读写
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
      reveal(); return readyResolve(state);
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
    if (!checkOwner()) return; // 确认身份的时候，别的标签页换了账号
    if (!adoptOwner(user.id)) return blockForStorage();
    // 页面脚本已经按另一个人读过数据了：重新打开，不让两个人的数据混在一页
    if (user.id !== (early?.id || GUEST) && storedUser()?.id === user.id) return location.reload();
    reveal();
    readyResolve(state);
    if (syncsRecords()) { backfill(); flush(); pull().catch(() => {}); }
    if (state.role) syncSettings().catch(() => {});
  }

  // ---------- 上传状态 ----------
  // 给顶栏用：几条待上传、几条被拒收、存储满没满、账号能不能上传（语言使用记录在后台上传，不算进待上传）
  const status = () => ({
    pending: [QUEUE_KEY, REPORT_KEY, REVIEW_KEY, MOCK_KEY, VOCAB_KEY].reduce((n, k) => n + mineIn(k).length, 0),
    rejected: mineIn(REJECTED_KEY).length,
    storageFull: !!state.storageFull,
    blocked: state.blocked || null,
  });
  const statusChanged = () => dispatchEvent(new CustomEvent('pilot:status'));

  async function signOut() {
    if (!checkOwner()) return;
    await flush().catch(() => {});
    await sb.auth.signOut().catch(() => {});
    // 退出时不删除本地数据：收起来，本人再登录时放回；换回访客自己的本地数据
    if (!adoptOwner(GUEST)) return blockForStorage();
    location.replace('login.html?msg=signedout');
  }

  // ---------- 上传队列 ----------
  // 每种记录一个队列，都只追加，靠唯一 id 防重复（数据库 on conflict do nothing）。
  // 服务器确认收到以后才从队列里删。队列不设上限（以前超过 5000 条会悄悄删掉最早的）；存不下时在顶栏提示。
  const REPORT_KEY = KEYS.syncReports;
  const REVIEW_KEY = KEYS.syncReviews;
  const LANG_KEY = KEYS.syncLang;
  const MOCK_KEY = KEYS.syncMock;
  const VOCAB_KEY = KEYS.syncVocab;
  const REJECTED_KEY = KEYS.syncRejected; // 服务器拒收的记录（数据不合格）。带着主人 id 留在本机，不删，顶栏显示条数
  const queue = (key = QUEUE_KEY) => readJSON(key, []);
  const mineIn = (key) => { const u = state.user?.id || early?.id; return queue(key).filter((r) => r._u === u); };
  const mine = () => [QUEUE_KEY, REPORT_KEY, REVIEW_KEY, LANG_KEY, MOCK_KEY, VOCAB_KEY].flatMap(mineIn);
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  const clip = (v, n) => (v == null ? null : String(v).slice(0, n));

  const FIELDS = ['id', 'question_id', 'source', 'section', 'domain', 'skill', 'difficulty', 'selected_answer', 'is_correct', 'time_spent_seconds',
    'vocabulary_lookup_count', 'translation_support_used', 'simplified_question_result', 'attempt_kind', 'parallel_of', 'set_id', 'created_at'];
  const REPORT_FIELDS = ['id', 'question_id', 'attempt_id', 'reason', 'source', 'created_at'];
  const REVIEW_FIELDS = ['id', 'question_id', 'action', 'status', 'due_at', 'undoes', 'created_at'];
  const LANG_FIELDS = ['id', 'event', 'language', 'trigger', 'question_id', 'word', 'source', 'created_at'];
  const MOCK_FIELDS = ['id', 'test_file', 'test_title', 'kind', 'sections', 'items', 'question_count', 'correct_count', 'started_at', 'created_at'];
  const VOCAB_FIELDS = ['id', 'action', 'word', 'pos', 'en', 'zh', 'syn', 'cat', 'example', 'question_id', 'source', 'created_at'];
  const TABLES = [
    { key: MOCK_KEY, table: 'pilot_mock_results', fields: MOCK_FIELDS },
    { key: QUEUE_KEY, table: 'pilot_attempts', fields: FIELDS },
    { key: REPORT_KEY, table: 'pilot_error_reports', fields: REPORT_FIELDS },
    { key: REVIEW_KEY, table: 'pilot_review_events', fields: REVIEW_FIELDS },
    { key: VOCAB_KEY, table: 'pilot_vocab_events', fields: VOCAB_FIELDS },
    { key: LANG_KEY, table: 'pilot_language_events', fields: LANG_FIELDS },
  ];
  // 只有试点学生的学习记录上传。管理员账号不上传（Gary 2026-12-16 决定：测试学习数据用试点代号登录）
  const syncsRecords = () => state.role === 'pilot';
  const canRecord = (u) => enabled && u && checkOwner() && (syncsRecords() || (!state.role && pilotIdOf(u)));
  // 浏览器存储满了：记下来，顶栏提示（页面脚本存不下自己的本地记录时也调用）
  function noteStorageFull(full = true) { if (state.storageFull !== full) { state.storageFull = full; statusChanged(); } }
  function enqueue(key, row) {
    const q = queue(key);
    q.push(row);
    if (!writeJSON(key, q)) { noteStorageFull(); console.warn('[pilot] storage full, record not queued:', row); return false; }
    noteStorageFull(false);
    statusChanged();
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
  // 记一条复盘事件（错题本调用），只追加：started 开始、finished 完成（status、due）、undone 撤销（undoes = 被撤销那条的 id）、verified 验证掌握。
  // 返回这条事件的 id：finished 的 id 要存进 sat-review-v1 的 eid，撤销和换设备合并时靠它对上
  function recordReview({ question_id, action, status, due, undoes, at } = {}) {
    const u = state.user || early;
    if (!canRecord(u) || !question_id) return null;
    const row = { id: uuid(), _u: u.id, question_id: clip(question_id, 80), action, created_at: new Date(at || Date.now()).toISOString() };
    if (action === 'finished') { row.status = status === 'needs' ? 'needs' : 'reviewed'; if (due) row.due_at = new Date(due).toISOString(); }
    else if (action === 'undone') { if (!undoes) return null; row.undoes = undoes; }
    else if (action !== 'started' && action !== 'verified') return null;
    return enqueue(REVIEW_KEY, row) ? row.id : null;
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
    const log = readJSON(KEYS.answers, []);
    for (let i = log.length - 1; i >= 0; i--) if (log[i].id === qid && !log[i].ok && log[i].uid) return log[i].uid;
    const mocks = readJSON(KEYS.mockAttempts, []);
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
    const log = readJSON(KEYS.answers, []);
    let n = 0;
    for (const r of log) {
      if (r.uid || !r.id) continue;
      const uid = recordAttempt({ question_id: r.id, source: 'practice', domain: r.domain, skill: r.skill, difficulty: r.diff,
        selected_answer: r.ans == null ? null : String(r.ans), is_correct: r.ok, time_spent_seconds: r.sec, vocabulary_lookup_count: r.vl ?? null,
        created_at: new Date(r.t || Date.now()).toISOString() });
      if (!uid) break; // 存不下：剩下的下次再补
      r.uid = uid; n++;
    }
    if (n) writeJSON(KEYS.answers, log);
    const mocks = readJSON(KEYS.mockAttempts, []);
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
    if (m) writeJSON(KEYS.mockAttempts, mocks);
    // 复盘状态：没有 eid 的是还没进过上传队列的（同步功能上线前复盘的、断网没认出账号的）
    const reviews = readJSON(KEYS.review, {});
    let v = 0;
    for (const [qid, r] of Object.entries(reviews)) {
      if (!r?.at || r.eid) continue;
      const eid = recordReview({ question_id: qid, action: 'finished', status: r.status, due: r.due, at: r.at });
      if (!eid) break;
      r.eid = eid; v++;
    }
    if (v) writeJSON(KEYS.review, reviews);
    const done = readJSON(KEYS.backfill, {});
    if (!done.words) {
      let ok = true;
      for (const w of readJSON(KEYS.wordbook, [])) ok = recordVocab({ action: 'add', ...w, at: w.added }) && ok;
      for (const l of readJSON(KEYS.wordSources, [])) ok = recordVocab({ action: 'link', word: l.word, question_id: l.qid, source: l.created ? 'mistakes:created' : 'mistakes', at: l.at }) && ok;
      for (const [qid, r] of Object.entries(readJSON(KEYS.reasons, {}))) if (r?.reason) ok = recordReason({ question_id: qid, reason: r.reason, at: r.at }) && ok;
      if (ok) writeJSON(KEYS.backfill, { ...done, words: Date.now() }); // 有没存进队列的就下次整批再补（重复的记录按时间重放，不影响结果）
    }
  }

  let flushing = null;
  function flush() {
    if (flushing) return flushing;
    // 结果用 pilot:sync 事件告诉页面（ui.js 据此显示「已上传」或「上传失败」），只在服务器确认之后才算上传成功
    let uploaded = 0, backlog = 0, failed = false;
    flushing = (async () => {
      if (!enabled || !syncsRecords() || !navigator.onLine) return;
      const uid = state.user.id;
      for (const T of TABLES) for (let round = 0; round < 50; round++) {
        if (!checkOwner()) return;
        const batch = mineIn(T.key).slice(0, 200);
        if (!batch.length) break;
        // 写明记录是谁的：登录信息几个标签页共用，万一已经换成别人，数据库会拒收，不会记到别人名下
        const rows = batch.map((r) => { const o = { user_id: r._u }; for (const k of T.fields) if (r[k] !== undefined) o[k] = r[k]; return o; });
        const { error } = await sb.from(T.table).upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
        let sent = new Set(batch.map((r) => r.id));
        if (error) {
          // 42501：没有写入权限（比如账号被停用）。记录留在本机，顶栏提示，不再重试这一轮
          if (error.code === '42501') {
            const now = await sb.auth.getSession().then((x) => x.data.session?.user?.id, () => null);
            if (now !== uid) { failed = true; return; } // 登录的已经是别人（或已退出）：不是账号停用，记录留着等本人登录
            state.blocked = 'inactive'; statusChanged(); return;
          }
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
        statusChanged();
      }
    })().catch(() => { failed = true; }).finally(() => {
      flushing = null;
      dispatchEvent(new CustomEvent('pilot:sync', { detail: { uploaded, backlog, failed, pending: mine().length } }));
    });
    return flushing;
  }
  addEventListener('online', () => { flush(); syncSettings().catch(() => {}); });
  setInterval(() => {
    if (mine().length) flush();
    if (settingsRetry || readJSON(SETTINGS_META, {}).dirty) syncSettings().catch(() => {});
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
    if (document.visibilityState !== 'visible' || !checkOwner() || !syncsRecords()) return;
    flush(); pull().catch(() => {});
    syncSettings().catch(() => {});
  });
  async function pull(force) {
    if (!state.user || !checkOwner()) return;
    const PULLED = 'sat-pulled-v1:' + state.user.id;
    const last = Number(sessionStorage.getItem(PULLED) || 0);
    if (!force && Date.now() - last < PULL_GAP) return;
    const [atts, results] = await Promise.all([
      fetchAll('pilot_attempts', 'id,question_id,source,section,domain,skill,difficulty,selected_answer,is_correct,time_spent_seconds,vocabulary_lookup_count,set_id,created_at'),
      fetchAll('pilot_mock_results', 'id,test_file,test_title,kind,sections,items,started_at,created_at'),
    ]);
    if (!atts || !checkOwner()) return;
    sessionStorage.setItem(PULLED, String(Date.now()));
    await pullReasons().catch(() => {});
    await pullReviews().catch(() => {});
    await pullVocab().catch(() => {});

    // 1. 练习和错题重做 → sat-answers-v1
    const log = readJSON(KEYS.answers, []);
    const have = new Set(log.map((r) => r.uid).filter(Boolean));
    const add = atts.filter((r) => r.source !== 'mock' && !have.has(r.id)).map((r) => {
      const o = { uid: r.id, id: r.question_id, domain: r.domain, skill: r.skill, diff: r.difficulty, ans: r.selected_answer, ok: r.is_correct, t: Date.parse(r.created_at), sec: r.time_spent_seconds };
      if (r.vocabulary_lookup_count != null) o.vl = r.vocabulary_lookup_count;
      return o;
    });
    const merged = add.length ? log.concat(add).sort((a, b) => (a.t || 0) - (b.t || 0)) : log;
    if (add.length && !writeJSON(KEYS.answers, merged)) noteStorageFull();

    // 2. 模考 → sat-mock-attempts-v1。只合并逐题作答已经全部到齐的成绩（没到齐的下次再拉，不拿缺的题当答错）
    const attempts = readJSON(KEYS.mockAttempts, []);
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
    if (newA.length && !writeJSON(KEYS.mockAttempts, allAttempts)) noteStorageFull();

    // 3. 错题本和做题页用的「每道题做过几次、最后一次对不对」：按合并后的全部记录（练习 + 模考）重新算
    const ids = new Set([...add.map((r) => r.id), ...newA.flatMap((a) => a.detail.map((d) => d.q.id))].filter((id) => !Attempts.isMockOnly(id)));
    if (ids.size) {
      const recs = {};
      // 空白作答（模考里没答的题）不算做过、也不算做错：口径在 attempts.js，不写进 sat-progress-v1
      const blank = (r) => Attempts.blankRec(r, 'ans');
      for (const r of merged) if (ids.has(r.id) && !blank(r)) (recs[r.id] ||= []).push({ ok: r.ok, t: r.t || 0 });
      for (const a of allAttempts) for (const d of a.detail || []) if (ids.has(d.q?.id) && !blank(d)) (recs[d.q.id] ||= []).push({ ok: d.ok, t: d.at || a.at || 0 });
      const progress = readJSON(KEYS.progress, {});
      for (const id of ids) {
        const rs = (recs[id] || []).sort((a, b) => a.t - b.t);
        if (!rs.length) continue;
        progress[id] = { tries: Math.max(progress[id]?.tries || 0, rs.length), lastCorrect: !!rs[rs.length - 1].ok };
      }
      writeJSON(KEYS.progress, progress);
    }
    if (add.length || newA.length) dispatchEvent(new CustomEvent('sat:synced'));
  }

  // 错因：每道题取云端最新的一行，比本地新就覆盖本地的 sat-reasons-v1（{ 题目id: { reason, at } }）
  async function pullReasons() {
    const rows = await fetchAll('pilot_error_reports', 'question_id,reason,created_at');
    if (!rows) return;
    const latest = {};
    for (const r of rows) latest[r.question_id] = r;
    const local = readJSON(KEYS.reasons, {});
    let changed = false;
    for (const [qid, r] of Object.entries(latest)) {
      const at = Date.parse(r.created_at);
      if (local[qid] && (local[qid].at || 0) >= at) continue;
      if (r.reason) local[qid] = { reason: r.reason, at }; else delete local[qid];
      changed = true;
    }
    if (changed) writeJSON(KEYS.reasons, local);
  }

  // 复盘状态：每道题以没被撤销的 finished 里最新的一条为准，写回 sat-review-v1。
  // 本机还没传上去的事件也一起算，免得刚点的「撤销」被云端的旧状态盖回来
  async function pullReviews() {
    const waiting = mineIn(REVIEW_KEY);
    const rows = await fetchAll('pilot_review_events', 'id,question_id,action,status,due_at,undoes,created_at');
    if (!rows) return;
    const all = [...new Map([...rows, ...waiting, ...mineIn(REVIEW_KEY)].map((r) => [r.id, r])).values()];
    const undone = new Set(all.filter((r) => r.action === 'undone').map((r) => r.undoes));
    const last = {}, verified = {}, logs = {};
    for (const r of all) {
      const at = Date.parse(r.created_at), q = r.question_id;
      if (r.action === 'verified') verified[q] = Math.max(verified[q] || 0, at);
      if (r.action === 'finished' && !undone.has(r.id)) (logs[q] ||= []).push({ at, status: r.status });
      if (r.action === 'finished' && !undone.has(r.id) && !(last[q]?.at > at)) last[q] = { status: r.status, at, ...(r.due_at ? { due: Date.parse(r.due_at) } : {}), eid: r.id };
    }
    const local = readJSON(KEYS.review, {});
    const before = JSON.stringify(local);
    for (const [q, cur] of Object.entries(local)) if (cur?.eid && undone.has(cur.eid)) delete local[q]; // 在另一台设备上撤销了
    for (const [q, r] of Object.entries(last)) {
      const cur = local[q];
      if (!cur || (cur.eid !== r.eid && (cur.at || 0) <= r.at)) local[q] = r;
    }
    // 全部复盘的时间（plan.js 按它重放）。还没上传的那条只在本机，也留着
    for (const [q, l] of Object.entries(logs)) {
      const cur = local[q]; if (!cur) continue;
      const own = cur.eid ? [] : (cur.log || [{ at: cur.at, status: cur.status }]);
      cur.log = [...new Map([...l, ...own].map((x) => [x.at, x])).values()].sort((a, b) => a.at - b.at);
    }
    for (const [q, at] of Object.entries(verified)) if (local[q] && !(local[q].verified >= at)) local[q].verified = at;
    if (JSON.stringify(local) === before) return;
    if (!writeJSON(KEYS.review, local)) { noteStorageFull(); return; }
    dispatchEvent(new CustomEvent('sat:synced'));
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
    const book = readJSON(KEYS.wordbook, []);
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
    if (changed) writeJSON(KEYS.wordbook, [...byWord.values()].sort((a, b) => (b.added || 0) - (a.added || 0)));
    const src = readJSON(KEYS.wordSources, []);
    let lchanged = false;
    for (const e of links.values()) {
      if (pending.has(e.word)) continue;
      const t = Date.parse(e.created_at);
      const i = src.findIndex((l) => l.word === e.word && l.qid === e.question_id);
      if (e.action === 'link' && i < 0) { src.push({ word: e.word, qid: e.question_id, at: t, created: e.source === 'mistakes:created' }); lchanged = true; }
      if (e.action === 'unlink' && i >= 0 && (src[i].at || 0) <= t) { src.splice(i, 1); lchanged = true; }
    }
    if (lchanged) writeJSON(KEYS.wordSources, src);
    if (changed || lchanged) dispatchEvent(new CustomEvent('sat:synced'));
  }

  // ---------- 学习设置（考试日期、目标分、学习目标、自己填的成绩）跨设备同步 ----------
  // 本地数据在 sat-dashboard-v1 和 sat-goals-v1；sat-settings-meta-v1 记本地最后修改时间和「待上传」。
  // 考试日期、目标分、学习目标：两边以修改时间较新的为准（和 prefs.js 一样）。成绩：按编号合并，两边加的都留，删过的不复活。
  const SETTINGS_META = KEYS.settingsMeta;
  const settingsUser = () => (enabled && state.user && state.role && checkOwner() ? state.user : null);
  // 成绩单独合并（scores.js）：改成绩不算改了其他设置，不会把这台设备上较旧的考试日期、目标分盖到云端
  function touchSettings(detail) {
    if (!detail?.scoresOnly) writeJSON(SETTINGS_META, { updatedAt: Date.now(), dirty: true });
    clearTimeout(touchSettings.h);
    touchSettings.h = setTimeout(() => syncSettings().catch(() => {}), 800);
  }
  function settingsRow() {
    const d = readJSON(KEYS.dashboard, {}) || {};
    const g = readJSON(KEYS.goals, null);
    const tg = Number(d.target);
    return {
      exam_date: /^\d{4}-\d{2}-\d{2}$/.test(d.examDate || '') ? d.examDate : null,
      target_score: Number.isInteger(tg) && tg >= 400 && tg <= 1600 && tg % 10 === 0 ? tg : null,
      goals: g && typeof g === 'object' && !Array.isArray(g) ? g : null,
      scores: Scores.forCloud(d.scores || []),
      hide_onboard: !!d.hideOnboard,
    };
  }
  // 一次只跑一个，排队等前一个做完
  let settingsChain = Promise.resolve(), settingsRetry = false;
  function syncSettings() {
    const run = settingsChain.then(syncSettingsOnce).then((r) => { settingsRetry = r === 'offline'; return r; }, (e) => { settingsRetry = true; throw e; });
    settingsChain = run.catch(() => {});
    return run;
  }
  // 先读云端，成绩按编号合并，再写回。写的时候带上「读到的修改时间」：中间被另一台设备改过就写不进去，重读重来，不会盖掉对方
  async function syncSettingsOnce() {
    const fail = (error) => { console.warn('[pilot] settings sync failed, will retry later:', error.message); return 'offline'; };
    for (let round = 0; round < 5; round++) {
      const u = settingsUser();
      if (!u) return 'guest';
      const { data: row, error } = await sb.from('user_study_settings').select('exam_date,target_score,goals,scores,hide_onboard,updated_at').eq('user_id', u.id).maybeSingle();
      if (error) return fail(error);
      if (!settingsUser()) return 'guest';
      const meta = readJSON(SETTINGS_META, {});
      const mine = settingsRow();
      const saved = (at) => { const now = readJSON(SETTINGS_META, {}); if ((now.updatedAt || 0) === (meta.updatedAt || 0)) writeJSON(SETTINGS_META, { updatedAt: Date.parse(at), dirty: false }); };
      if (!row) {
        // 云端还没有：这个账号以前只存在本机的设置带上去
        if (!(mine.exam_date || mine.target_score || mine.goals || mine.scores.length || mine.hide_onboard)) return 'none';
        const at = new Date(meta.updatedAt || Date.now()).toISOString();
        const { error: e } = await sb.from('user_study_settings').insert({ user_id: u.id, ...mine, updated_at: at });
        if (e?.code === '23505') continue; // 另一台设备刚建好
        if (e) return fail(e);
        if (settingsUser()) saved(at);
        return 'migrated';
      }
      const rt = Date.parse(row.updated_at);
      const mineNewer = !!meta.dirty && (meta.updatedAt || 0) > rt;
      const cloud = Array.isArray(row.scores) ? row.scores : [];
      const scores = Scores.forCloud(Scores.merge(cloud, mine.scores));
      let at = row.updated_at;
      const pushing = mineNewer || !Scores.same(cloud, scores);
      if (pushing) {
        const patch = mineNewer ? { ...mine, scores, updated_at: new Date(meta.updatedAt).toISOString() } : { scores, updated_at: new Date(rt + 1).toISOString() };
        const { data: done, error: e } = await sb.from('user_study_settings').update(patch).eq('user_id', u.id).eq('updated_at', row.updated_at).select('updated_at').maybeSingle();
        if (e) return fail(e);
        if (!done) continue; // 读和写之间被另一台设备改过
        at = done.updated_at;
        if (!settingsUser()) return 'guest';
      }
      // 写回本机。等网络时学生可能又加了一条，所以再读一遍本机的合并
      const d = readJSON(KEYS.dashboard, {}) || {};
      const merged = Scores.merge(d.scores || [], cloud);
      let changed = !Scores.same(d.scores, merged);
      d.scores = merged;
      const edited = (readJSON(SETTINGS_META, {}).updatedAt || 0) !== (meta.updatedAt || 0); // 等网络时又改了设置：留给下一次
      if (!mineNewer && !edited && meta.updatedAt !== rt) {
        if (row.exam_date) d.examDate = row.exam_date; else delete d.examDate;
        if (row.target_score) d.target = row.target_score; else delete d.target;
        if (row.hide_onboard) d.hideOnboard = true; else delete d.hideOnboard;
        if (row.goals) writeJSON(KEYS.goals, row.goals); else Store.remove(KEYS.goals);
        changed = true;
      }
      if (changed && !writeJSON(KEYS.dashboard, d)) { noteStorageFull(); return 'offline'; }
      saved(at);
      if (changed) dispatchEvent(new CustomEvent('sat:synced'));
      return pushing ? 'pushed' : changed ? 'pulled' : 'same';
    }
    return 'offline'; // 一直有别的设备在写：下次打开或切回页面时再来
  }

  // ---------- 听本地数据的变化 ----------
  // 数据层（goals.js、words.js）不知道账号的存在，只发事件；登录的试点学生在这里记进上传队列
  addEventListener('sat:settings-changed', (e) => touchSettings(e.detail));
  addEventListener('sat:wordbook', (e) => recordVocab(e.detail));

  // 登录时要先做完的事（prefs.js 用它先同步学习偏好）
  const loginHooks = [];
  const onLogin = (fn) => loginHooks.push(fn);

  // 登录页登录成功后调用：确认身份、换好本地数据主人、拉回云端记录，再跳转
  async function completeLogin(user) {
    const r = await resolveRole(user);
    if (!r.role) { await sb.auth.signOut().catch(() => {}); return r; }
    Object.assign(state, { user, role: r.role, pilotId: r.pilotId });
    if (!adoptOwner(user.id)) { await sb.auth.signOut().catch(() => {}); Object.assign(state, { user: null, role: null, pilotId: null }); return { role: null, reason: 'storage' }; }
    // 学习偏好：云端有就用云端的；没有就把这台设备上访客选好的带上去（prefs.js）
    for (const fn of loginHooks) await fn().catch(() => {});
    if (syncsRecords()) { backfill(); await flush().catch(() => {}); await pull(true).catch(() => {}); }
    await syncSettings().catch(() => {});
    return r;
  }

  boot();
  return { GUEST, completeLogin, onLogin, onLoginPage, status, ready, state, recordAttempt, recordReason, recordReview, recordLanguageEvent, recordMockResult, recordVocab, touchSettings, syncSettings,
    noteStorageFull, REASONS, flush, pull, signOut, adoptOwner, client: sb, enabled, uuid, pilotIdOf };
})();
