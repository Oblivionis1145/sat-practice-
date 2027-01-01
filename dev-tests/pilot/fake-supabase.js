// 测试用（运行：node dev-tests/pilot/fake-supabase.js，另开终端在网站目录 python3 -m http.server 8000，再 node dev-tests/pilot/e2e.js）。测试用的假 Supabase：Auth + PostgREST 的一小部分 + pilot-admin 云函数，按 setup.sql 的 RLS 规则判断
const http = require('http');
const crypto = require('crypto');
const db = {
  users: [
    { id: 'a0000000-0000-4000-8000-000000000000', email: 'admin@test.dev', password: 'adminpass', meta: {}, banned: false },
    { id: 'a0000000-0000-4000-8000-000000000001', email: 'p01@pilot.test', password: 'pass-p01', meta: { pilot_id: 'P01' }, banned: false },
    { id: 'a0000000-0000-4000-8000-000000000002', email: 'p02@pilot.test', password: 'pass-p02', meta: { pilot_id: 'P02' }, banned: false },
    { id: 'a0000000-0000-4000-8000-000000000003', email: 'p03@pilot.test', password: 'pass-p03', meta: { pilot_id: 'P03' }, banned: true },
  ],
  admins: ['a0000000-0000-4000-8000-000000000000'],
  pilots: [
    { user_id: 'a0000000-0000-4000-8000-000000000001', pilot_id: 'P01', active: true, note: '', created_at: new Date().toISOString() },
    { user_id: 'a0000000-0000-4000-8000-000000000002', pilot_id: 'P02', active: true, note: '', created_at: new Date().toISOString() },
    { user_id: 'a0000000-0000-4000-8000-000000000003', pilot_id: 'P03', active: false, note: '', created_at: new Date().toISOString() },
  ],
  attempts: [],
  reports: [],
  langEvents: [],
  prefs: [],
  mocks: [],
  vocab: [],
  reviews: [],
  settings: [],
  log: [],
};
const userOf = (req) => { const m = /Bearer tok-(.+)/.exec(req.headers.authorization || ''); return m ? db.users.find((u) => u.id === m[1]) : null; };
const isAdmin = (u) => !!u && db.admins.includes(u.id);
const activePilot = (u) => !!u && db.pilots.some((p) => p.user_id === u.id && p.active);
const pub = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, user_metadata: u.meta, app_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
const session = (u) => ({ access_token: 'tok-' + u.id, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r-' + u.id, user: pub(u) });
function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*', ...headers });
  res.end(body === undefined ? '' : JSON.stringify(body));
}
function filt(rows, q) {
  for (const [k, v] of q) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
    const m = /^eq\.(.*)$/.exec(v); if (m) rows = rows.filter((r) => String(r[k]) === m[1]);
    const mi = /^in\.\((.*)\)$/.exec(v); if (mi) { const set = new Set(mi[1].split(',').map((x) => x.replace(/^"|"$/g, ''))); rows = rows.filter((r) => set.has(String(r[k]))); }
  }
  return rows;
}
const pick = (rows, sel) => (!sel || sel === '*' ? rows : rows.map((r) => Object.fromEntries(sel.split(',').map((c) => [c, r[c] ?? null]))));
http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204);
  const url = new URL(req.url, 'http://x');
  let body = ''; for await (const c of req) body += c;
  const json = body ? JSON.parse(body) : null;
  const u = userOf(req);
  db.log.push(`${req.method} ${url.pathname}`);
  const p = url.pathname;
  if (p === '/__db') return send(res, 200, db);
  if (p === '/auth/v1/token') {
    if (url.searchParams.get('grant_type') === 'refresh_token') { const x = db.users.find((y) => 'r-' + y.id === json.refresh_token); return x && !x.banned ? send(res, 200, session(x)) : send(res, 400, { error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' }); }
    const x = db.users.find((y) => y.email === json.email && y.password === json.password);
    if (!x) return send(res, 400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    if (x.banned) return send(res, 400, { code: 400, error_code: 'user_banned', msg: 'User is banned' });
    return send(res, 200, session(x));
  }
  if (p === '/auth/v1/user') return u ? send(res, 200, pub(u)) : send(res, 401, { msg: 'no' });
  if (p === '/auth/v1/logout') return send(res, 204);
  if (p === '/rest/v1/rpc/is_admin') return send(res, 200, isAdmin(u));
  const single = /vnd\.pgrst\.object/.test(req.headers.accept || '');
  const out = (rows) => {
    if (single) return rows.length === 1 ? send(res, 200, rows[0]) : send(res, 406, { code: 'PGRST116', message: 'no rows', details: '', hint: null });
    return send(res, 200, rows);
  };
  if (p === '/rest/v1/pilot_students' && req.method === 'GET') {
    let rows = db.pilots.filter((r) => r.user_id === u?.id || isAdmin(u));
    rows = filt(rows, url.searchParams); return out(pick(rows, url.searchParams.get('select')));
  }
  // 学习偏好：每人一行，只能读写自己的（管理员能读全部），upsert 按 user_id 合并
  if (p === '/rest/v1/user_preferences') {
    const OK = { ui_language: ['en', 'zh'], explanation_language: ['en', 'zh', 'both'], vocabulary_language: ['en', 'both', 'zh'] };
    if (req.method === 'GET') {
      let rows = db.prefs.filter((r) => r.user_id === u?.id || isAdmin(u));
      rows = filt(rows, url.searchParams); return out(pick(rows, url.searchParams.get('select')));
    }
    if (req.method === 'POST') {
      const rows = Array.isArray(json) ? json : [json];
      for (const r of rows) {
        r.user_id ??= u?.id;
        if (!u || r.user_id !== u.id) return send(res, 403, { code: '42501', message: 'new row violates row-level security policy for table "user_preferences"' });
        for (const [k, v] of Object.entries(OK)) if (r[k] !== undefined && !v.includes(r[k])) return send(res, 400, { code: '23514', message: 'check constraint' });
        if (!r.updated_at || Date.parse(r.updated_at) > Date.now()) r.updated_at = new Date().toISOString();
        const old = db.prefs.find((x) => x.user_id === r.user_id);
        if (old) Object.assign(old, r); else db.prefs.push({ ui_language: 'en', explanation_language: 'en', vocabulary_language: 'en', onboarding_completed: false, ...r });
      }
      return send(res, 201);
    }
  }
  // 学习设置：和学习偏好一样，每人一行，按 user_id 合并
  if (p === '/rest/v1/user_study_settings') {
    if (req.method === 'GET') {
      let rows = db.settings.filter((r) => r.user_id === u?.id || isAdmin(u));
      rows = filt(rows, url.searchParams); return out(pick(rows, url.searchParams.get('select')));
    }
    if (req.method === 'PATCH') { // 只改读到的那一版（?updated_at=eq.…）
      const rows = filt(db.settings.filter((r) => r.user_id === u?.id), url.searchParams);
      if ((json.scores || []).length > 200) return send(res, 400, { code: '23514', message: 'check constraint' });
      for (const r of rows) { Object.assign(r, json); if (!r.updated_at || Date.parse(r.updated_at) > Date.now()) r.updated_at = new Date().toISOString(); }
      return out(pick(rows, url.searchParams.get('select')));
    }
    if (req.method === 'POST') {
      const rows = Array.isArray(json) ? json : [json];
      for (const r of rows) {
        r.user_id ??= u?.id;
        if (!u || r.user_id !== u.id) return send(res, 403, { code: '42501', message: 'new row violates row-level security policy for table "user_study_settings"' });
        if (r.target_score != null && !(r.target_score >= 400 && r.target_score <= 1600 && r.target_score % 10 === 0)) return send(res, 400, { code: '23514', message: 'check constraint' });
        if (!r.updated_at || Date.parse(r.updated_at) > Date.now()) r.updated_at = new Date().toISOString();
        const old = db.settings.find((x) => x.user_id === r.user_id);
        if (old && !/merge-duplicates/.test(req.headers.prefer || '')) return send(res, 409, { code: '23505', message: 'duplicate' });
        if (old) Object.assign(old, r); else db.settings.push({ exam_date: null, target_score: null, goals: null, scores: [], hide_onboard: false, ...r });
      }
      return send(res, 201);
    }
  }
  const T = { '/rest/v1/pilot_attempts': 'attempts', '/rest/v1/pilot_error_reports': 'reports', '/rest/v1/pilot_language_events': 'langEvents',
    '/rest/v1/pilot_mock_results': 'mocks', '/rest/v1/pilot_vocab_events': 'vocab', '/rest/v1/pilot_review_events': 'reviews' }[p];
  if (T && req.method === 'POST') {
    const rows = Array.isArray(json) ? json : [json];
    for (const r of rows) { r.user_id ??= u?.id; if (!u || r.user_id !== u.id || !activePilot(u)) return send(res, 403, { code: '42501', message: 'new row violates row-level security policy for table "pilot_attempts"' }); }
    for (const r of rows) if (r.difficulty && !['easy', 'medium', 'hard'].includes(r.difficulty)) return send(res, 400, { code: '23514', message: 'check constraint' });
    const ignore = /ignore-duplicates/.test(req.headers.prefer || '');
    for (const r of rows) {
      if (T === 'langEvents' && (!['explanation_view', 'vocab_view', 'preferences_set'].includes(r.event) || !['en', 'zh', 'both'].includes(r.language))) return send(res, 400, { code: '23514', message: 'check constraint' });
      if (T === 'attempts' && !['practice', 'mock', 'review', undefined].includes(r.source)) return send(res, 400, { code: '23514', message: 'check constraint source' });
      if (T === 'mocks' && (!Array.isArray(r.items) || !r.items.length || !(r.correct_count >= 0 && r.correct_count <= r.question_count))) return send(res, 400, { code: '23514', message: 'check constraint mock' });
      if (T === 'vocab' && (!['add', 'remove', 'link', 'unlink'].includes(r.action) || !r.word)) return send(res, 400, { code: '23514', message: 'check constraint vocab' });
      if (T === 'reviews' && (!['started', 'finished', 'undone', 'verified'].includes(r.action) || (r.action === 'finished') !== ['reviewed', 'needs'].includes(r.status) || (r.action === 'undone') !== !!r.undoes || (r.due_at && r.action !== 'finished'))) return send(res, 400, { code: '23514', message: 'check constraint review' });
      if (T === 'reports' && r.reason != null && !['english_comprehension', 'knowledge_gap', 'reasoning_mistake', 'other_unsure', 'time_pressure'].includes(r.reason)) return send(res, 400, { code: '23514', message: 'check constraint' });
      if (db[T].some((a) => a.id === r.id)) { if (ignore) continue; return send(res, 409, { code: '23505', message: 'duplicate' }); }
      db[T].push({ ...r, received_at: new Date().toISOString() });
    }
    return send(res, 201);
  }
  if (T && req.method === 'GET') {
    let rows = db[T].filter((r) => r.user_id === u?.id || isAdmin(u));
    rows = filt(rows, url.searchParams);
    const ord = url.searchParams.get('order') || '';
    rows = rows.slice().sort((a, b) => (a.created_at < b.created_at ? -1 : 1)); if (/desc/.test(ord)) rows.reverse();
    const off = Number(url.searchParams.get('offset') || 0), lim = Number(url.searchParams.get('limit') || 1e9);
    return out(pick(rows.slice(off, off + lim), url.searchParams.get('select')));
  }
  if (p === '/functions/v1/pilot-admin') {
    if (!isAdmin(u)) return send(res, 403, { error: 'not_admin', message: 'not_admin' });
    const id = String(json.pilot_id || '').toUpperCase();
    if (json.action === 'create') {
      if (db.pilots.some((x) => x.pilot_id === id)) return send(res, 409, { error: 'exists', message: `${id} already exists` });
      const nu = { id: crypto.randomUUID(), email: `${id.toLowerCase()}@pilot.test`, password: json.password, meta: { pilot_id: id }, banned: false };
      db.users.push(nu); db.pilots.push({ user_id: nu.id, pilot_id: id, active: true, note: json.note || '', created_at: new Date().toISOString() });
      return send(res, 200, { ok: true });
    }
    const row = db.pilots.find((x) => x.pilot_id === id); if (!row) return send(res, 404, { error: 'not_found', message: 'nf' });
    const usr = db.users.find((x) => x.id === row.user_id);
    if (json.action === 'deactivate' || json.action === 'reactivate') { row.active = json.action === 'reactivate'; usr.banned = !row.active; return send(res, 200, { ok: true }); }
    if (json.action === 'reset_password') { usr.password = json.password; return send(res, 200, { ok: true }); }
  }
  send(res, 404, { message: 'not found ' + p });
}).listen(54321, () => console.log('fake supabase on 54321'));
