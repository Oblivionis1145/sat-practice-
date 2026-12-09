// 管理员后台：登录、模考列表、整套模考编辑（含 PDF 导入）
// 数据存在 Supabase 的 mock_tests 表，权限由数据库的 RLS 控制（见 supabase/setup.sql）
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DRAFT_KEY = 'sat-admin-draft-v1';
  const PREVIEW_KEY = 'sat-mock-preview-v1';

  const SECTION_NAMES = { reading_writing: '阅读和写作', math: '数学' };
  const MODULE_NAMES = { m1: '第 1 模块', m2_easier: '第 2 模块（简单）', m2_harder: '第 2 模块（难）' };
  const MOD_KEYS = ['m1', 'm2_easier', 'm2_harder'];
  // 正式 SAT：阅读和写作每模块 27 题 32 分钟；数学每模块 22 题 35 分钟
  const OFFICIAL = { reading_writing: { n: 27, time: 1920 }, math: { n: 22, time: 2100 } };
  const DOMAINS = {
    reading_writing: { information_and_ideas: '信息与观点', craft_and_structure: '写作手法与结构', expression_of_ideas: '观点表达', standard_english_conventions: '标准英语规范' },
    math: { algebra: '代数', advanced_math: '高级数学', problem_solving_data_analysis: '问题解决与数据分析', geometry_trigonometry: '几何与三角' },
  };
  const DIFFS = { easy: '简单', medium: '中等', hard: '难' };

  const views = ['v-login', 'v-noadmin', 'v-list', 'v-edit'];
  const show = (v) => views.forEach((x) => ($(x).hidden = x !== v));

  const cfg = window.SAT_SUPABASE || {};
  if (!cfg.url || !cfg.key || !window.supabase) { $('cfg-missing').hidden = false; return; }
  const sb = window.supabase.createClient(cfg.url, cfg.key);
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

  // ---------- 登录 ----------
  let user = null;
  async function boot() {
    const { data } = await sb.auth.getSession();
    user = data.session?.user || null;
    if (!user) { $('who').hidden = $('logout').hidden = true; return show('v-login'); }
    $('who').textContent = user.email; $('who').hidden = $('logout').hidden = false;
    const { data: ok, error } = await sb.rpc('is_admin');
    if (error) {
      show('v-noadmin');
      $('na-email').textContent = user.email;
      $('na-sql').textContent = '数据库还没设置好：请先在 SQL Editor 运行 supabase/setup.sql。\n\n' + error.message;
      return;
    }
    if (!ok) {
      show('v-noadmin');
      $('na-email').textContent = user.email;
      $('na-sql').textContent = `insert into public.admins (user_id) values ('${user.id}') on conflict do nothing;`;
      return;
    }
    showList();
  }
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('l-status').textContent = '正在登录…';
    const { error } = await sb.auth.signInWithPassword({ email: $('l-email').value.trim(), password: $('l-pass').value });
    if (error) { $('l-status').textContent = '登录失败：' + (error.message === 'Invalid login credentials' ? '邮箱或密码不对' : error.message); return; }
    $('l-pass').value = ''; $('l-status').textContent = '';
    boot();
  });
  $('logout').addEventListener('click', async () => { await sb.auth.signOut(); boot(); });

  // ---------- 列表 ----------
  let rows = [];
  const countQs = (data) => (data?.sections || []).reduce((n, s) => n + (s.modules?.m1?.questions?.length || 0) + (s.modules?.m2_harder?.questions?.length || s.modules?.m2_easier?.questions?.length || 0), 0);
  async function showList() {
    show('v-list');
    $('list-body').innerHTML = '<tr><td colspan="5" class="muted">正在读取…</td></tr>';
    const { data, error } = await sb.from('mock_tests').select('id,title,summary,published,updated_at,data').order('updated_at', { ascending: false });
    if (error) { $('list-body').innerHTML = `<tr><td colspan="5" class="bad">读取失败：${esc(error.message)}</td></tr>`; return; }
    rows = data;
    $('list-body').innerHTML = rows.length ? rows.map((r, i) => `<tr>
        <td><b>${esc(r.title)}</b><div class="muted small">${esc(r.id)}</div></td>
        <td>${countQs(r.data)}</td>
        <td>${r.published ? '<span class="tag ok">已发布</span>' : '<span class="tag">草稿</span>'}</td>
        <td class="muted small">${new Date(r.updated_at).toLocaleString()}</td>
        <td class="row-actions">
          <button type="button" class="btn small" data-edit="${i}">编辑</button>
          <button type="button" class="btn small" data-copy="${i}">复制</button>
          <button type="button" class="btn small danger" data-del="${i}">删除</button>
        </td></tr>`).join('')
      : '<tr><td colspan="5" class="muted">还没有模考。点「新建模考」开始，或者导入 JSON。</td></tr>';
  }
  $('list-body').addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.edit) openEditor(rows[b.dataset.edit]);
    if (b.dataset.copy) {
      const r = rows[b.dataset.copy];
      const data = structuredClone(r.data);
      data.id = uniqueId(r.id + '-copy'); data.title = r.title + ' (copy)';
      openEditor({ id: null, title: data.title, summary: r.summary, published: false, data });
    }
    if (b.dataset.del) {
      const r = rows[b.dataset.del];
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = '再点一次确认删除'; setTimeout(() => { b.dataset.armed = ''; b.textContent = '删除'; }, 4000); return; }
      const { error } = await sb.from('mock_tests').delete().eq('id', r.id);
      $('list-status').textContent = error ? '删除失败：' + error.message : `已删除「${r.title}」。`;
      showList();
    }
  });
  const uniqueId = (base) => { let id = base.slice(0, 36), n = 2; while (rows.some((r) => r.id === id)) id = `${base.slice(0, 36)}-${n++}`; return id; };
  $('new-test').addEventListener('click', () => {
    const data = blankTest(uniqueId('practice-' + (rows.length + 1)));
    openEditor({ id: null, title: data.title, summary: '', published: false, data });
  });
  $('import-json').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      let data = JSON.parse(await f.text());
      if (data.data && data.data.sections) data = data.data;
      if (!Array.isArray(data.sections)) throw new Error('没有 sections');
      // 只写了题目 id 的（引用 questions.json），换成完整题目
      if (data.sections.some((s) => Object.values(s.modules).some((m) => m.questions.some((q) => typeof q === 'string')))) {
        const bank = {}; ((await fetch('questions.json').then((r) => r.json())).questions || []).forEach((q) => (bank[q.id] = q));
        data.sections.forEach((s) => Object.values(s.modules).forEach((m) => (m.questions = m.questions.map((q) => (typeof q === 'string' ? structuredClone(bank[q]) : q)).filter(Boolean))));
      }
      data.id = uniqueId(String(data.id || f.name.replace(/\.json$/i, '')).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+/, '') || 'imported');
      delete data.demo; delete data.file;
      openEditor({ id: null, title: data.title || data.id, summary: data.summary || '', published: false, data: normalize(data) });
      setStatus('已导入，检查后点「保存」。');
    } catch (err) { $('list-status').textContent = '这个 JSON 文件读不了：' + err.message; }
  });

  // ---------- 编辑器 ----------
  let T = null;          // 正在编辑的整套题（和 tests/demo.json 格式一样）
  let rowId = null;      // 数据库里原来的 id（新建的是 null）
  let published = false;
  let cur = { s: 0, m: 'm1' };
  let dirty = false;

  function blankModule(section) { return { time: OFFICIAL[section].time, questions: [] }; }
  function blankTest(id) {
    return {
      id, title: 'Practice Test', summary: '', break_seconds: 600, allow_early_submit: true, source: 'original',
      sections: ['reading_writing', 'math'].map((s) => ({ section: s, route_threshold: 0.6, modules: { m1: blankModule(s), m2_easier: blankModule(s), m2_harder: blankModule(s) } })),
    };
  }
  function normalize(d) {
    const t = blankTest(d.id);
    Object.assign(t, { title: d.title || t.title, summary: d.summary || '', break_seconds: d.break_seconds ?? 600, allow_early_submit: d.allow_early_submit !== false, source: d.source === 'licensed' ? 'licensed' : 'original' });
    for (const s of d.sections || []) {
      const tgt = t.sections.find((x) => x.section === s.section); if (!tgt) continue;
      tgt.route_threshold = s.route_threshold ?? 0.6;
      for (const k of MOD_KEYS) if (s.modules?.[k]) tgt.modules[k] = { time: s.modules[k].time || OFFICIAL[s.section].time, questions: (s.modules[k].questions || []).map((q) => fixQ(q, s.section)) };
    }
    return t;
  }
  const newId = () => 'q-' + Math.random().toString(36).slice(2, 10);
  function fixQ(q, section) {
    const type = q.type === 'student_produced_response' ? 'student_produced_response' : 'multiple_choice';
    const choices = type === 'multiple_choice' ? ['A', 'B', 'C', 'D'].map((L) => ({ label: L, text: q.choices?.find((c) => c.label === L)?.text || '' })) : undefined;
    return {
      id: q.id || newId(), section, domain: q.domain || '', skill: q.skill || '', difficulty: q.difficulty || 'medium', type,
      passage: q.passage || '', question: q.question || '', ...(choices ? { choices } : {}),
      answer: q.answer || '', ...(type === 'student_produced_response' ? { acceptable_answers: q.acceptable_answers || (q.answer ? [q.answer] : []) } : {}),
      explanation: q.explanation || '', source: q.source === 'licensed' ? 'licensed' : 'original', status: q.status || 'reviewed',
    };
  }

  function openEditor(row) {
    rowId = row.id; published = !!row.published;
    T = normalize({ ...row.data, id: row.data.id || row.id, title: row.title || row.data.title, summary: row.summary ?? row.data.summary });
    cur = { s: 0, m: 'm1' }; dirty = false;
    show('v-edit');
    $('m-confirm').checked = !!rowId;
    const draft = readDraft();
    $('restore-note').hidden = !(draft && draft.rowId === rowId && draft.T && (!row.updated_at || draft.at > Date.parse(row.updated_at)));
    $('pdf-box').hidden = true; $('pdf-status').textContent = ''; $('pdf-import').open = false;
    setStatus(rowId ? '' : '还没保存');
    renderAll();
  }
  const readDraft = () => { try { return JSON.parse(localStorage.getItem(DRAFT_KEY)); } catch { return null; } };
  $('restore').addEventListener('click', () => { const d = readDraft(); T = normalize(d.T); dirty = true; $('restore-note').hidden = true; renderAll(); setStatus('已恢复，记得保存'); });
  $('drop-draft').addEventListener('click', () => { localStorage.removeItem(DRAFT_KEY); $('restore-note').hidden = true; });
  function touch() {
    dirty = true;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ rowId, T, at: Date.now() })); } catch {}
    setStatus('有修改还没保存');
    renderTabs(); renderIssues();
  }
  const setStatus = (s) => ($('e-status').textContent = s);
  window.addEventListener('beforeunload', (e) => { if (dirty && !$('v-edit').hidden) { e.preventDefault(); e.returnValue = ''; } });

  function renderAll() {
    $('m-id').value = T.id; $('m-title').value = T.title; $('m-summary').value = T.summary;
    $('m-break').value = Math.round(T.break_seconds / 60); $('m-early').checked = T.allow_early_submit; $('m-source').value = T.source;
    $('pub-state').innerHTML = published ? '<span class="tag ok">已发布</span>' : '<span class="tag">草稿，学生看不到</span>';
    $('publish').textContent = published ? '取消发布' : '发布';
    renderTabs(); renderModule(); renderIssues();
  }
  function renderTabs() {
    $('tabs').innerHTML = T.sections.map((s, si) => MOD_KEYS.map((k) => {
      const n = s.modules[k].questions.length;
      const on = si === cur.s && k === cur.m;
      return `<button type="button" role="tab" aria-selected="${on}" class="tab${on ? ' on' : ''}" data-s="${si}" data-m="${k}">${SECTION_NAMES[s.section]} · ${MODULE_NAMES[k]} <span class="cnt${n === OFFICIAL[s.section].n ? ' full' : ''}">${n}/${OFFICIAL[s.section].n}</span></button>`;
    }).join('')).join('');
  }
  $('tabs').addEventListener('click', (e) => {
    const b = e.target.closest('.tab'); if (!b) return;
    cur = { s: Number(b.dataset.s), m: b.dataset.m };
    renderTabs(); renderModule();
  });
  const sec = () => T.sections[cur.s];
  const mod = () => sec().modules[cur.m];

  function renderModule() {
    const s = sec(), m = mod();
    $('mod-time').value = Math.round(m.time / 60);
    $('thr-wrap').hidden = cur.m !== 'm1';
    $('mod-threshold').value = Math.round((s.route_threshold ?? 0.6) * 100);
    $('mod-count').innerHTML = `正式考试：${OFFICIAL[s.section].n} 题，${OFFICIAL[s.section].time / 60} 分钟。现在 <b>${m.questions.length}</b> 题。`;
    $('qlist').innerHTML = m.questions.map((q, i) => qCard(q, i, s.section)).join('');
  }
  function qCard(q, i, section) {
    const mc = q.type === 'multiple_choice';
    const doms = Object.entries(DOMAINS[section]).map(([k, v]) => `<option value="${k}"${q.domain === k ? ' selected' : ''}>${v}</option>`).join('');
    return `<li class="qcard" data-i="${i}">
      <div class="qhead">
        <b>第 ${i + 1} 题</b>
        <select data-f="type"><option value="multiple_choice"${mc ? ' selected' : ''}>选择题</option><option value="student_produced_response"${mc ? '' : ' selected'}>填空题</option></select>
        <select data-f="domain"><option value="">考点…</option>${doms}</select>
        <select data-f="skill"><option value="">技能…</option>${(window.SAT_SKILLS || []).filter((k) => k.domain === q.domain).map((k) => `<option value="${k.code}"${q.skill === k.code ? ' selected' : ''}>${k.name}</option>`).join('')}</select>
        <select data-f="difficulty">${Object.entries(DIFFS).map(([k, v]) => `<option value="${k}"${q.difficulty === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
        ${q._auto ? `<span class="auto-tag conf-${q._auto.conf}" title="${esc(q._auto.why || '')}">${q._auto.by === 'claude' ? 'Claude' : '自动'}识别 · 把握${CONF[q._auto.conf] || '低'}</span><button type="button" class="linkish small" data-act="auto-ok">确认</button>` : ''}
        <span class="spacer"></span>
        <button type="button" class="icon" data-act="up" title="上移" aria-label="上移">↑</button>
        <button type="button" class="icon" data-act="down" title="下移" aria-label="下移">↓</button>
        <button type="button" class="icon danger" data-act="del" title="删除" aria-label="删除">✕</button>
      </div>
      <label>${section === 'math' ? '题干前的材料（可留空）' : '文章'}<textarea data-f="passage" rows="${section === 'math' ? 2 : 5}">${esc(q.passage)}</textarea></label>
      <label>问题<textarea data-f="question" rows="2">${esc(q.question)}</textarea></label>
      ${mc ? `<div class="choices-edit">${q.choices.map((c, ci) => `<label class="ch"><span class="L">${c.label}</span><input type="text" data-c="${ci}" value="${esc(c.text)}"><input type="radio" name="ans-${i}" value="${c.label}"${q.answer === c.label ? ' checked' : ''} title="正确答案" aria-label="${c.label} 是正确答案"></label>`).join('')}<p class="muted small">右边的圆点选正确答案。</p></div>`
      : `<label>正确答案（多个写法用逗号分开，比如 <code>3/4, .75, 0.75</code>）<input type="text" data-f="acceptable" value="${esc((q.acceptable_answers || []).join(', '))}"></label>`}
      <label>解析（学生交卷后看到，中文也可以）<textarea data-f="explanation" rows="2">${esc(q.explanation)}</textarea></label>
      ${q._ai ? aiBox(q) : ''}
    </li>`;
  }
  const CONF = { high: '高', medium: '中', low: '低' };
  const FIELD_NAMES = { passage: '文章', question: '问题', choice_A: '选项 A', choice_B: '选项 B', choice_C: '选项 C', choice_D: '选项 D', explanation: '解析' };
  const skillName = (code) => (window.SAT_SKILLS || []).find((k) => k.code === code)?.name || code;
  const domainName = (code) => DOMAINS.reading_writing[code] || DOMAINS.math[code] || code;
  // 读写题目里的某个字段（选项用 choice_A 这种名字）
  const getField = (q, f) => (f.startsWith('choice_') ? q.choices?.find((c) => c.label === f.slice(7))?.text ?? '' : q[f] ?? '');
  const setField = (q, f, v) => { if (f.startsWith('choice_')) { const c = q.choices?.find((x) => x.label === f.slice(7)); if (c) c.text = v; } else q[f] = v; };
  function aiBox(q) {
    const a = q._ai, ac = a.answer_check || {};
    const ansLine = {
      agrees: `<li class="ok">答案核对：和填的答案一致（${esc(ac.correct_answer)}）。</li>`,
      disagrees: `<li class="bad">答案核对：Claude 算出来是 <b>${esc(ac.correct_answer)}</b>，和填的不一样。${esc(ac.reason)} ${ac.correct_answer && (q.type !== 'multiple_choice' || /^[A-D]$/.test(ac.correct_answer)) ? '<button type="button" class="linkish" data-act="ai-answer">改成这个答案</button>' : ''}</li>`,
      no_answer: `<li class="warn">还没填答案。Claude 算出来是 <b>${esc(ac.correct_answer || '?')}</b>。${esc(ac.reason)} ${ac.correct_answer && (q.type !== 'multiple_choice' || /^[A-D]$/.test(ac.correct_answer)) ? '<button type="button" class="linkish" data-act="ai-answer">填上这个答案</button>' : ''}</li>`,
      unsure: `<li class="warn">答案核对：Claude 没法确定。${esc(ac.reason)}</li>`,
    }[ac.status] || '';
    const sug = a.suggest ? `<li>Claude 建议的分类：${esc(domainName(a.suggest.domain))} · ${esc(skillName(a.suggest.skill))} · ${esc(DIFFS[a.suggest.difficulty] || '')}（和现在的不一样）<button type="button" class="linkish" data-act="ai-suggest">采用</button></li>` : '';
    const fixes = (a.fixes || []).map((f, fi) => {
      const ok = getField(q, f.field).includes(f.find);
      return `<li>${esc(FIELD_NAMES[f.field] || f.field)}：<del>${esc(f.find)}</del> → <ins>${esc(f.replace)}</ins>${f.reason ? `（${esc(f.reason)}）` : ''} ${ok ? `<button type="button" class="linkish" data-act="ai-fix" data-fix="${fi}">采用</button>` : '<span class="muted">已改过</span>'}</li>`;
    }).join('');
    return `<div class="ai-box"><div class="ai-head"><b>Claude 校对</b><button type="button" class="linkish small" data-act="ai-close">收起</button></div>
      <ul>${ansLine}${sug}${fixes || '<li class="muted">没发现识别错字。</li>'}${a.notes ? `<li>${esc(a.notes)}</li>` : ''}</ul></div>`;
  }
  // 自动识别：只改空的或者还没确认的题，管理员确认过的不动
  function autoClassify(qs, section) {
    let n = 0;
    for (const q of qs) {
      if (q.domain && !q._auto) continue;
      const r = window.SATClassify.classify(q, section);
      if (!r.domain) continue;
      Object.assign(q, { domain: r.domain, skill: r.skill, difficulty: r.difficulty });
      q._auto = { by: 'rules', conf: r.conf, why: `考点：${r.why}。难度（粗估）：${r.diffWhy}` };
      n++;
    }
    return n;
  }
  $('auto-classify').addEventListener('click', () => {
    const n = autoClassify(mod().questions, sec().section);
    $('ai-status').textContent = n ? `识别了 ${n} 道题，标了「自动识别」，请逐题确认。难度是粗估。` : '没有需要识别的题（确认过的题不会改）。';
    if (n) { renderModule(); touch(); }
  });
  $('auto-ok-all').addEventListener('click', () => {
    let n = 0;
    for (const q of mod().questions) if (q._auto) { delete q._auto; n++; }
    $('ai-status').textContent = n ? `确认了 ${n} 道题的分类。` : '本模块没有待确认的题。';
    if (n) { renderModule(); touch(); }
  });

  // ---------- Claude 校对（Supabase 云函数 classify-questions） ----------
  // 每百万 token 的价格（美元），用来估算这次花了多少钱
  const PRICES = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] };
  const cost = (model, u) => {
    const p = PRICES[Object.keys(PRICES).find((k) => model?.startsWith(k))]; if (!p) return null;
    return ((u.input_tokens || 0) * p[0] + (u.cache_creation_input_tokens || 0) * p[0] * 1.25 + (u.cache_read_input_tokens || 0) * p[0] * 0.1 + (u.output_tokens || 0) * p[1]) / 1e6;
  };
  const AI_ERRORS = {
    not_admin: '这个账号不是管理员。',
    no_key: '还没在 Supabase 设置 ANTHROPIC_API_KEY（步骤见 README「Claude 校对」）。',
    bad_key: 'Anthropic API key 无效或没有权限，请在 Supabase 的 Secrets 里检查。',
    rate_limited: '请求太频繁，等一分钟再试。',
    refused: 'Claude 拒绝看这几道题。',
    too_long: '题目太长，Claude 的回答被截断了。',
  };
  const slimQ = (q) => ({ id: q.id, type: q.type, passage: q.passage, question: q.question, choices: q.choices, answer: q.type === 'multiple_choice' ? q.answer : (q.acceptable_answers || []).join(', '), explanation: q.explanation });
  let aiBusy = false;
  $('ai-check').addEventListener('click', async () => {
    if (aiBusy) return;
    const s = sec(), qs = mod().questions.filter((q) => (q.question || q.passage).trim());
    if (!qs.length) { $('ai-status').textContent = '本模块还没有题目。'; return; }
    aiBusy = true; $('ai-check').disabled = true;
    let spent = 0, model = '', done = 0, msg = '';
    try {
      for (let i = 0; i < qs.length; i += 5) {
        const chunk = qs.slice(i, i + 5);
        $('ai-status').textContent = `Claude 正在看第 ${i + 1}–${i + chunk.length} 题（共 ${qs.length} 题），每批大约半分钟…`;
        const { data, error } = await sb.functions.invoke('classify-questions', { body: { section: s.section, questions: chunk.map(slimQ) } });
        if (error) {
          let code = '', detail = '';
          try { const j = await error.context.json(); code = j.error; detail = j.message; } catch {}
          const status = error.context?.status;
          msg = AI_ERRORS[code] || (status === 404 ? '还没部署 classify-questions 云函数（步骤见 README「Claude 校对」）。' : `出错了：${detail || error.message}`);
          break;
        }
        model = data.model || model;
        spent += cost(data.model, data.usage || {}) || 0;
        for (const r of data.results || []) {
          const q = qs.find((x) => x.id === r.id); if (!q) continue;
          const same = q.domain === r.domain && q.skill === r.skill && q.difficulty === r.difficulty;
          const takeOver = !q.domain || q._auto; // 空的或者没确认的，直接用 Claude 的分类
          if (takeOver) { Object.assign(q, { domain: r.domain, skill: r.skill, difficulty: r.difficulty }); q._auto = { by: 'claude', conf: r.confidence, why: r.notes || 'Claude 分类' }; }
          q._ai = { answer_check: r.answer_check, fixes: (r.fixes || []).filter((f) => f.find && f.find !== f.replace), notes: r.notes, suggest: !takeOver && !same ? { domain: r.domain, skill: r.skill, difficulty: r.difficulty } : null };
          done++;
        }
        renderModule(); touch();
      }
    } catch (err) { msg = '出错了：' + err.message; }
    aiBusy = false; $('ai-check').disabled = false;
    const bad = qs.filter((q) => q._ai?.answer_check?.status === 'disagrees').length;
    const fixes = qs.reduce((n, q) => n + (q._ai?.fixes?.length || 0), 0);
    $('ai-status').textContent = (done ? `Claude 看完了 ${done} 道题：${bad} 道答案可能不对，${fixes} 处可能是识别错字。${spent ? `这次大约花了 $${spent.toFixed(spent < 0.1 ? 3 : 2)}（${model}）。` : ''}` : '') + msg;
  });

  $('qlist').addEventListener('input', (e) => {
    const li = e.target.closest('.qcard'); if (!li) return;
    const q = mod().questions[li.dataset.i];
    const el = e.target;
    if (el.dataset.c != null) q.choices[el.dataset.c].text = el.value;
    else if (el.type === 'radio') q.answer = el.value;
    else if (el.dataset.f === 'acceptable') { q.acceptable_answers = el.value.split(',').map((x) => x.trim()).filter(Boolean); q.answer = q.acceptable_answers[0] || ''; }
    else if (el.dataset.f === 'type') {
      Object.assign(q, fixQ({ ...q, type: el.value, choices: el.value === 'multiple_choice' ? q.choices : undefined, answer: '', acceptable_answers: [] }, sec().section));
      if (el.value !== 'multiple_choice') delete q.choices; else delete q.acceptable_answers;
      renderModule();
    } else if (el.dataset.f === 'domain') { q.domain = el.value; q.skill = ''; delete q._auto; renderModule(); }
    else if (el.dataset.f) { q[el.dataset.f] = el.value; if (el.dataset.f === 'skill' || el.dataset.f === 'difficulty') { delete q._auto; renderModule(); } }
    touch();
  });
  $('qlist').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const list = mod().questions, i = Number(b.closest('.qcard').dataset.i);
    const q = list[i], act = b.dataset.act;
    if (act === 'auto-ok') { delete q._auto; renderModule(); touch(); return; }
    if (act === 'ai-close') { delete q._ai; renderModule(); touch(); return; }
    if (act === 'ai-suggest') { Object.assign(q, q._ai.suggest); q._ai.suggest = null; delete q._auto; renderModule(); touch(); return; }
    if (act === 'ai-answer') {
      const a = q._ai.answer_check.correct_answer;
      if (q.type === 'multiple_choice') q.answer = a; else { q.acceptable_answers = a.split(/\s*,\s*/).filter(Boolean); q.answer = q.acceptable_answers[0] || ''; }
      q._ai.answer_check = { ...q._ai.answer_check, status: 'agrees' };
      renderModule(); touch(); return;
    }
    if (act === 'ai-fix') {
      const f = q._ai.fixes[Number(b.dataset.fix)];
      setField(q, f.field, getField(q, f.field).replace(f.find, f.replace));
      renderModule(); touch(); return;
    }
    if (b.dataset.act === 'up' && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
    if (b.dataset.act === 'down' && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
    if (b.dataset.act === 'del') {
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = '确认?'; setTimeout(() => { b.dataset.armed = ''; b.textContent = '✕'; }, 3000); return; }
      list.splice(i, 1);
    }
    renderModule(); touch();
  });
  $('add-q').addEventListener('click', () => {
    mod().questions.push(fixQ({ type: 'multiple_choice' }, sec().section));
    renderModule(); touch();
    $('qlist').lastElementChild?.querySelector('textarea')?.focus();
  });

  // 基本信息
  $('m-id').addEventListener('input', (e) => { T.id = e.target.value.trim().toLowerCase(); touch(); });
  $('m-title').addEventListener('input', (e) => { T.title = e.target.value; touch(); });
  $('m-summary').addEventListener('input', (e) => { T.summary = e.target.value; touch(); });
  $('m-break').addEventListener('input', (e) => { T.break_seconds = Math.max(0, Number(e.target.value) || 0) * 60; touch(); });
  $('m-early').addEventListener('change', (e) => { T.allow_early_submit = e.target.checked; touch(); });
  $('m-source').addEventListener('change', (e) => { T.source = e.target.value; touch(); });
  $('m-confirm').addEventListener('change', renderIssues);
  $('mod-time').addEventListener('input', (e) => { mod().time = Math.max(1, Number(e.target.value) || 1) * 60; touch(); });
  $('mod-threshold').addEventListener('input', (e) => { sec().route_threshold = Math.min(100, Math.max(0, Number(e.target.value) || 0)) / 100; touch(); });

  // ---------- 检查 ----------
  function check() {
    const errors = [], warns = [];
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(T.id)) errors.push('网址代号只能用小写字母、数字和 -，2 到 40 个字符。');
    if (rowId !== T.id && rows.some((r) => r.id === T.id)) errors.push(`网址代号「${T.id}」已经被另一套模考用了。`);
    if (!T.title.trim()) errors.push('标题不能空。');
    if (!$('m-confirm').checked) errors.push('请勾选「我确认这套题是原创或已获授权」。');
    T.sections.forEach((s) => MOD_KEYS.forEach((k) => {
      const where = `${SECTION_NAMES[s.section]} ${MODULE_NAMES[k]}`;
      const m = s.modules[k];
      if (!m.questions.length) { errors.push(`${where}：还没有题目。`); return; }
      if (m.questions.length !== OFFICIAL[s.section].n) warns.push(`${where}：${m.questions.length} 题，正式考试是 ${OFFICIAL[s.section].n} 题。`);
      if (m.time !== OFFICIAL[s.section].time) warns.push(`${where}：${Math.round(m.time / 60)} 分钟，正式考试是 ${OFFICIAL[s.section].time / 60} 分钟。`);
      m.questions.forEach((q, i) => {
        const at = `${where} 第 ${i + 1} 题`;
        if (!q.question.trim()) errors.push(`${at}：问题是空的。`);
        if (q.type === 'multiple_choice') {
          const empty = q.choices.filter((c) => !c.text.trim()).length;
          if (empty > 1) errors.push(`${at}：有 ${empty} 个选项是空的。`);
          else if (empty === 1) warns.push(`${at}：有一个选项是空的（如果是故意的，比如「不加标点」，可以忽略）。`);
          if (!q.answer) errors.push(`${at}：还没选正确答案。`);
        } else if (!(q.acceptable_answers || []).length) errors.push(`${at}：还没填正确答案。`);
        if (q._ai?.answer_check?.status === 'disagrees') warns.push(`${at}：Claude 算出来的答案是 ${q._ai.answer_check.correct_answer}，和填的不一样。`);
        if (!q.domain) warns.push(`${at}：没选考点。`);
        else if (!q.skill) warns.push(`${at}：没选技能（学习看板的技能分析要用）。`);
      });
    }));
    const autoN = T.sections.reduce((n, s) => n + MOD_KEYS.reduce((m, k) => m + s.modules[k].questions.filter((q) => q._auto).length, 0), 0);
    if (autoN) warns.push(`${autoN} 道题的考点和难度是自动识别的，还没确认（改一下或点「确认」）。`);
    if (T.break_seconds !== 600) warns.push(`休息 ${Math.round(T.break_seconds / 60)} 分钟，正式考试是 10 分钟。`);
    return { errors, warns };
  }
  function renderIssues() {
    const { errors, warns } = check();
    $('issues').innerHTML = errors.length + warns.length
      ? errors.slice(0, 30).map((x) => `<li class="bad">${esc(x)}</li>`).join('') + (errors.length > 30 ? `<li class="bad">……还有 ${errors.length - 30} 个问题</li>` : '')
        + warns.slice(0, 20).map((x) => `<li class="warn">${esc(x)}</li>`).join('') + (warns.length > 20 ? `<li class="warn">……还有 ${warns.length - 20} 个提醒</li>` : '')
      : '<li class="ok">都没问题，可以发布。</li>';
    return { errors, warns };
  }

  // ---------- 保存 / 发布 ----------
  function cleanData() {
    const d = structuredClone(T);
    d.sections.forEach((s) => Object.values(s.modules).forEach((m) => m.questions.forEach((q) => { q.source = T.source; if (!q.skill) delete q.skill; delete q._auto; delete q._ai; })));
    return d;
  }
  async function save(pub = published) {
    const { errors } = check();
    const idErr = errors.find((x) => x.startsWith('网址代号') || x.startsWith('标题'));
    if (idErr) { setStatus(idErr); return false; }
    if (!$('m-confirm').checked) { setStatus('请先勾选「我确认这套题是原创或已获授权」。'); return false; }
    if (pub && errors.length) { setStatus(`还有 ${errors.length} 个问题，改好才能发布（看页面底部的「检查」）。`); $('issues-card').scrollIntoView({ behavior: 'smooth' }); return false; }
    setStatus('正在保存…');
    const row = { id: T.id, title: T.title.trim(), summary: T.summary.trim(), data: cleanData(), source: T.source, published: pub };
    let error;
    if (rowId && rowId !== T.id) {
      ({ error } = await sb.from('mock_tests').insert(row));
      if (!error) ({ error } = await sb.from('mock_tests').delete().eq('id', rowId));
    } else if (rowId) ({ error } = await sb.from('mock_tests').update(row).eq('id', rowId));
    else ({ error } = await sb.from('mock_tests').insert(row));
    if (error) { setStatus('保存失败：' + error.message); return false; }
    rowId = T.id; published = pub; dirty = false;
    if (!rows.some((r) => r.id === T.id)) rows.push({ id: T.id });
    localStorage.removeItem(DRAFT_KEY);
    setStatus(`已保存 ${new Date().toLocaleTimeString()}`);
    renderAll();
    return true;
  }
  $('save').addEventListener('click', () => save());
  $('publish').addEventListener('click', () => save(!published));
  $('back').addEventListener('click', () => {
    if (dirty && $('back').dataset.armed !== '1') { $('back').dataset.armed = '1'; setStatus('有修改还没保存，再点一次「返回列表」就放弃修改。'); setTimeout(() => ($('back').dataset.armed = ''), 5000); return; }
    $('back').dataset.armed = ''; dirty = false; localStorage.removeItem(DRAFT_KEY);
    showList();
  });
  $('preview').addEventListener('click', () => {
    const d = cleanData();
    if (!d.sections.every((s) => MOD_KEYS.every((k) => s.modules[k].questions.length))) { setStatus('每个模块至少要有 1 道题才能试做。'); return; }
    localStorage.setItem(PREVIEW_KEY, JSON.stringify(d));
    window.open('mock.html#preview', '_blank');
  });
  $('export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(cleanData(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = (T.id || 'mock-test') + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  // ---------- PDF 导入 ----------
  $('pdf-file').addEventListener('change', (e) => { if (e.target.files[0]) readPdf(e.target.files[0]); });
  const drop = $('pdf-drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) readPdf(f); });
  $('pdf-close').addEventListener('click', () => { $('pdf-box').hidden = true; $('pdf-file').value = ''; $('pdf-status').textContent = ''; });

  async function readPdf(file) {
    const st = $('pdf-status');
    if (!window.pdfjsLib) { st.textContent = 'PDF 组件加载失败，请刷新页面再试。'; return; }
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { st.textContent = '请选择 PDF 文件。'; return; }
    try {
      st.textContent = `正在读取 ${file.name}…`;
      const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      const pages = [], scanned = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const tc = await page.getTextContent();
        const text = tc.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim();
        if (text.replace(/\s/g, '').length < 20) scanned.push(i);
        pages.push({ page, text });
        st.textContent = `正在读取第 ${i} / ${pdf.numPages} 页…`;
      }
      if (scanned.length) {
        st.textContent = `第 ${scanned.join(', ')} 页是扫描图片，正在做文字识别，第一次要下载识别模型，请稍等…`;
        try { await ocrPages(pages, scanned); } catch { st.textContent = '扫描页的文字识别失败（需要联网），可以手动把题目打进文本框。'; }
      }
      $('pdf-text').value = pages.map((p) => p.text).join('\n\n');
      $('pdf-box').hidden = false;
      await renderPreviews(pages.map((p) => p.page));
      if (!st.textContent.includes('失败')) st.textContent = `读取完成，共 ${pdf.numPages} 页。请对照右边的原文核对文字，再按题号拆分。`;
    } catch (err) { st.textContent = '这个 PDF 读不了：' + err.message; }
  }
  function loadScript(src) {
    return new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
  }
  async function ocrPages(pages, nums) {
    if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
    const worker = await Tesseract.createWorker('eng');
    try {
      for (const n of nums) {
        const page = pages[n - 1].page;
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width; canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        pages[n - 1].text = (await worker.recognize(canvas)).data.text.trim();
        $('pdf-status').textContent = `已识别第 ${n} 页…`;
      }
    } finally { await worker.terminate(); }
  }
  async function renderPreviews(pdfPages) {
    const box = $('pdf-preview'); box.innerHTML = '';
    for (let i = 0; i < pdfPages.length; i++) {
      const viewport = pdfPages[i].getViewport({ scale: 1.4 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width; canvas.height = viewport.height;
      await pdfPages[i].render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      const fig = document.createElement('figure'), cap = document.createElement('figcaption');
      cap.textContent = `第 ${i + 1} 页`; fig.append(canvas, cap); box.appendChild(fig);
    }
  }

  $('pdf-parse').addEventListener('click', () => {
    const found = parseQuestions($('pdf-text').value, sec().section);
    if (!found.length) { $('pdf-status').textContent = '没找到题号。题号要在一行的开头，比如「1.」或单独一行的「1」。'; return; }
    const auto = autoClassify(found, sec().section);
    mod().questions.push(...found);
    renderModule(); touch();
    const noAns = found.filter((q) => !q.answer).length;
    $('pdf-status').textContent = `加了 ${found.length} 道题到「${SECTION_NAMES[sec().section]} ${MODULE_NAMES[cur.m]}」。${auto ? `${auto} 道自动识别了考点和难度（标「自动识别」）。` : ''}${noAns ? `其中 ${noAns} 道还没有答案，请在下面补上。` : ''}请逐题核对，也可以点「Claude 校对和分类」。`;
    $('qlist').children[mod().questions.length - found.length]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // 把识别出的文字按题号拆成题目
  function parseQuestions(text, section) {
    const junk = /^(mark for review|question \d+ of \d+|abc|directions|section \d.*module \d.*)$/i;
    const lines = text.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => !junk.test(l));
    const startRe = /^(?:question\s+)?(\d{1,2})(?:\s*[.)]\s*(.*)|\s*$)/i;
    const blocks = [];
    let curB = null, expect = null;
    for (const l of lines) {
      const m = l.match(startRe);
      if (m && (expect === null || Number(m[1]) === expect)) {
        curB = { lines: m[2] ? [m[2]] : [] }; blocks.push(curB); expect = Number(m[1]) + 1;
      } else if (curB) curB.lines.push(l);
    }
    return blocks.map((b) => parseBlock(b.lines, section)).filter((q) => q.question || q.passage);
  }
  function parseBlock(lines, section) {
    const choiceRe = /^\(?([A-D])[).]\s*(.*)$|^([A-D])$/;
    const body = [], choices = {}, expl = [];
    let answer = '', mode = 'body', last = null;
    for (const l of lines) {
      const a = l.match(/^(?:correct\s+)?answer\s*[:：]\s*(.+)$|^(?:正确)?答案\s*[:：]\s*(.+)$/i);
      if (a) { answer = (a[1] || a[2]).trim(); mode = 'after'; continue; }
      const e = l.match(/^(?:explanation|rationale|解析)\s*[:：]\s*(.*)$/i);
      if (e) { mode = 'expl'; if (e[1]) expl.push(e[1]); continue; }
      if (mode === 'expl') { expl.push(l); continue; }
      const c = l.match(choiceRe);
      if (c && mode !== 'after') {
        const L = c[1] || c[3];
        if (!choices[L] && (L === 'A' || last)) { choices[L] = c[2] || ''; last = L; mode = 'choices'; continue; }
      }
      if (mode === 'choices' && last) { choices[last] = (choices[last] ? choices[last] + ' ' : '') + l; continue; }
      if (mode === 'body' && l) body.push(l);
    }
    // 文章和问题分开：问题通常是最后一句以 Which/What/How 开头的话
    const strong = /^(which|what|how|why|based on|according to|the student wants|as used in|for which)/i;
    let qi = -1;
    for (let i = body.length - 1; i >= 0 && qi < 0; i--) if (strong.test(body[i])) qi = i;
    for (let i = body.length - 1; i >= 0 && qi < 0; i--) if (/\?$/.test(body[i])) qi = i;
    let passage, question;
    if (section === 'math') {
      passage = ''; question = body.join(' ');
    } else if (qi > 0) {
      passage = body.slice(0, qi).join(' '); question = body.slice(qi).join(' ');
    } else {
      passage = body.slice(0, -1).join(' '); question = body.slice(-1).join(' ');
    }
    const isMC = Object.keys(choices).length >= 2;
    const ans = answer.replace(/^\(?([A-D])\)?\.?$/i, '$1').toUpperCase();
    return fixQ({
      type: isMC ? 'multiple_choice' : 'student_produced_response',
      passage, question,
      choices: isMC ? ['A', 'B', 'C', 'D'].map((L) => ({ label: L, text: (choices[L] || '').trim() })) : undefined,
      answer: isMC ? (/^[A-D]$/.test(ans) ? ans : '') : answer,
      acceptable_answers: isMC ? undefined : answer.split(/\s*(?:,|;| or )\s*/).filter(Boolean),
      explanation: expl.join(' '),
      difficulty: 'medium',
    }, section);
  }
  window.__parseQuestions = parseQuestions; // 方便在控制台测试

  sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') boot(); });
  boot();
})();
