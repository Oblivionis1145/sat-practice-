// 管理员后台：登录、模考列表、整套模考编辑（含 PDF / Word / 截图导入和 Claude 识别）
// 数据存在 Supabase 的 mock_tests 表，权限由数据库的 RLS 控制（见 supabase/setup.sql）
(() => {
  const { $, esc } = Kit;
  const { KEYS } = Store;
  const DRAFT_KEY = KEYS.adminDraft;
  const PREVIEW_KEY = KEYS.mockPreview;

  // 每科只有两个模块。第 2 模块存成 m2_harder（学生做完第 1 模块后都进这个，按「难」的第 2 模块算分）
  const MODULE_NAMES = { m1: '第 1 模块', m2_harder: '第 2 模块' };
  const MOD_KEYS = ['m1', 'm2_harder'];
  // 正式 SAT：阅读和写作每模块 27 题 32 分钟；数学每模块 22 题 35 分钟
  const OFFICIAL = { reading_writing: { n: 27, time: 1920 }, math: { n: 22, time: 2100 } };
  const { SECTION_NAMES, BY_SECTION: DOMAINS } = Catalog;
  const DIFFS = { easy: '简单', medium: '中等', hard: '难' };

  const views = ['v-login', 'v-noadmin', 'v-list', 'v-edit', 'v-words', 'v-pilots'];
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
    if (location.hash === '#words') showWords(); else if (location.hash === '#pilots') showPilots(); else showList();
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
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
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
        const bank = {}; (await Content.questions()).forEach((q) => (bank[q.id] = q));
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
      sections: ['reading_writing', 'math'].map((s) => ({ section: s, modules: { m1: blankModule(s), m2_harder: blankModule(s) } })),
    };
  }
  function normalize(d) {
    const t = blankTest(d.id);
    Object.assign(t, { title: d.title || t.title, summary: d.summary || '', break_seconds: d.break_seconds ?? 600, allow_early_submit: d.allow_early_submit !== false, source: d.source === 'licensed' ? 'licensed' : 'original' });
    for (const s of d.sections || []) {
      const tgt = t.sections.find((x) => x.section === s.section); if (!tgt) continue;
      // 以前的模考有简单、难两个第 2 模块：用难的；难的是空的就用简单的
      const mods = { ...s.modules, m2_harder: s.modules?.m2_harder?.questions?.length ? s.modules.m2_harder : s.modules?.m2_easier || s.modules?.m2_harder };
      for (const k of MOD_KEYS) if (mods[k]) tgt.modules[k] = { time: mods[k].time || OFFICIAL[s.section].time, questions: (mods[k].questions || []).map((q) => fixQ(q, s.section)) };
    }
    return t;
  }
  const newId = () => 'q-' + Math.random().toString(36).slice(2, 10);
  // 审核过以后又改了内容，就不再算审核过。approved_sig 是批准那一刻内容的指纹
  const SIG = ['section', 'domain', 'skill', 'difficulty', 'type', 'passage', 'question', 'choices', 'answer', 'acceptable_answers', 'figure', 'figure_alt', 'explanation', 'explanation_en', 'choice_explanations', 'choice_explanations_en'];
  function sigOf(q) {
    const s = JSON.stringify(SIG.map((k) => q[k] || null));
    let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return (h >>> 0).toString(16) + '-' + s.length;
  }
  const approved = (q) => q.status === 'reviewed' && !!q.approved_at && q.approved_sig === sigOf(q);
  function setApproved(q, on) {
    if (on) Object.assign(q, { status: 'reviewed', approved_at: new Date().toISOString(), approved_sig: sigOf(q) });
    else { q.status = 'draft'; delete q.approved_at; delete q.approved_sig; }
  }
  // 每次改动以后都查一遍，改过的退回草稿
  function dropStaleApprovals() {
    for (const s of T.sections) for (const m of Object.values(s.modules)) for (const q of m.questions) if (q.status === 'reviewed' && !approved(q)) setApproved(q, false);
    document.querySelectorAll('#qlist [data-approve]').forEach((x) => { const q = mod().questions[x.closest('.qcard').dataset.i]; if (q) x.checked = q.status === 'reviewed'; });
  }
  function fixQ(q, section) {
    const o = fixFields(q, section);
    if (approved({ ...o, status: q.status, approved_at: q.approved_at, approved_sig: q.approved_sig })) Object.assign(o, { status: 'reviewed', approved_at: q.approved_at, approved_sig: q.approved_sig });
    return o;
  }
  function fixFields(q, section) {
    const type = q.type === 'student_produced_response' ? 'student_produced_response' : 'multiple_choice';
    const choices = type === 'multiple_choice' ? ['A', 'B', 'C', 'D'].map((L) => ({ label: L, text: q.choices?.find((c) => c.label === L)?.text || '' })) : undefined;
    return {
      id: q.id || newId(), section, domain: q.domain || '', skill: q.skill || '', difficulty: q.difficulty || 'medium', type,
      passage: q.passage || '', question: q.question || '', ...(choices ? { choices } : {}),
      answer: q.answer || '', ...(type === 'student_produced_response' ? { acceptable_answers: q.acceptable_answers || (q.answer ? [q.answer] : []) } : {}),
      explanation: q.explanation || '', source: q.source === 'licensed' ? 'licensed' : 'original',  status: 'draft', // 审核过的在 fixQ 里加回来：只认管理员勾的「我已人工审核」
      // 可选字段：配图、英文解析、每个错误选项为什么错（Claude 导入会填）
      ...(q.figure ? { figure: q.figure, figure_alt: q.figure_alt || '' } : {}),
      ...(q.explanation_en ? { explanation_en: q.explanation_en } : {}),
      ...(type === 'multiple_choice' && q.choice_explanations && Object.keys(q.choice_explanations).length ? { choice_explanations: q.choice_explanations } : {}),
      ...(type === 'multiple_choice' && q.choice_explanations_en && Object.keys(q.choice_explanations_en).length ? { choice_explanations_en: q.choice_explanations_en } : {}),
      ...(q._ai ? { _ai: q._ai } : {}), ...(q._auto ? { _auto: q._auto } : {}),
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
    pollBatches();
  }
  const readDraft = () => Store.read(DRAFT_KEY, null);
  $('restore').addEventListener('click', () => { const d = readDraft(); T = normalize(d.T); dirty = true; $('restore-note').hidden = true; renderAll(); setStatus('已恢复，记得保存'); pollBatches(); });
  $('drop-draft').addEventListener('click', () => { Store.remove(DRAFT_KEY); $('restore-note').hidden = true; });
  function touch() {
    dirty = true;
    dropStaleApprovals();
    Store.write(DRAFT_KEY, { rowId, T, at: Date.now() });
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
        <select data-f="skill"><option value="">技能…</option>${SAT_SKILLS.filter((k) => k.domain === q.domain).map((k) => `<option value="${k.code}"${q.skill === k.code ? ' selected' : ''}>${k.name}</option>`).join('')}</select>
        <select data-f="difficulty">${Object.entries(DIFFS).map(([k, v]) => `<option value="${k}"${q.difficulty === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
        ${q._auto ? `<span class="auto-tag conf-${q._auto.conf}" title="${esc(q._auto.why || '')}">${q._auto.by === 'claude' ? 'Claude' : '自动'}识别 · 把握${CONF[q._auto.conf] || '低'}</span><button type="button" class="linkish small" data-act="auto-ok">确认</button>` : ''}
        <label class="small"><input type="checkbox" data-approve${q.status === 'reviewed' ? ' checked' : ''}> 我已人工审核这道题</label>
        <span class="spacer"></span>
        <button type="button" class="icon" data-act="up" title="上移" aria-label="上移">↑</button>
        <button type="button" class="icon" data-act="down" title="下移" aria-label="下移">↓</button>
        <button type="button" class="icon danger" data-act="del" title="删除" aria-label="删除">✕</button>
      </div>
      <label>${section === 'math' ? '题干前的材料（可留空）' : '文章'}<textarea data-f="passage" rows="${section === 'math' ? 2 : 5}">${esc(q.passage)}</textarea></label>
      ${q.figure ? `<div class="qfig-edit"><img src="${esc(q.figure)}" alt="${esc(q.figure_alt || '配图')}"><div class="fig-acts"><span class="muted small">配图（学生看到的图）</span><label class="small">换一张图 <input type="file" accept="image/png,image/jpeg,image/webp" data-f="figure-file"></label><button type="button" class="linkish small" data-act="fig-del">删除配图</button></div></div>`
        : `<label class="small muted">配图（可选，表格、图表、几何图）<input type="file" accept="image/png,image/jpeg,image/webp" data-f="figure-file"></label>`}
      <label>问题<textarea data-f="question" rows="2">${esc(q.question)}</textarea></label>
      ${mc ? `<div class="choices-edit">${q.choices.map((c, ci) => `<label class="ch"><span class="L">${c.label}</span><input type="text" data-c="${ci}" value="${esc(c.text)}"><input type="radio" name="ans-${i}" value="${c.label}"${q.answer === c.label ? ' checked' : ''} title="正确答案" aria-label="${c.label} 是正确答案"></label>`).join('')}<p class="muted small">右边的圆点选正确答案。</p></div>`
      : `<label>正确答案（多个写法用逗号分开，比如 <code>3/4, .75, 0.75</code>）<input type="text" data-f="acceptable" value="${esc((q.acceptable_answers || []).join(', '))}"></label>`}
      <label>中文解析（学生交卷后看到）<textarea data-f="explanation" rows="${q.explanation ? 3 : 2}">${esc(q.explanation)}</textarea></label>
      <label>英文解析（可留空；学生可以在设置里选看哪种）<textarea data-f="explanation_en" rows="${q.explanation_en ? 3 : 2}">${esc(q.explanation_en || '')}</textarea></label>
      ${mc ? ceEdit(q) : ''}
      ${q._ai ? aiBox(q) : ''}
    </li>`;
  }
  // 每个错误选项为什么错（中文 / 英文）
  function ceEdit(q) {
    const zh = q.choice_explanations || {}, en = q.choice_explanations_en || {};
    const n = new Set([...Object.keys(zh), ...Object.keys(en)]).size;
    return `<details class="ce-edit"><summary>每个错误选项为什么错${n ? `（已写 ${n} 个）` : '（可留空）'}</summary>
      ${['A', 'B', 'C', 'D'].map((L) => `<div class="ce-row"><b>${L}</b><input type="text" data-ce="${L}" data-lang="zh" placeholder="${L === q.answer ? '正确答案，不用写' : '中文'}" value="${esc(zh[L] || '')}"${L === q.answer ? ' disabled' : ''}><input type="text" data-ce="${L}" data-lang="en" placeholder="${L === q.answer ? 'Correct answer' : 'English'}" value="${esc(en[L] || '')}"${L === q.answer ? ' disabled' : ''}></div>`).join('')}
    </details>`;
  }
  const CONF = { high: '高', medium: '中', low: '低' };
  const FIELD_NAMES = { passage: '文章', question: '问题', choice_A: '选项 A', choice_B: '选项 B', choice_C: '选项 C', choice_D: '选项 D', explanation: '解析' };
  const skillName = (code) => SAT_SKILLS.find((k) => k.code === code)?.name || code;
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
      // Claude 导入时：原文没给答案，已经填了 Claude 算的
      ai_filled: `<li class="warn">原文没有给答案，已经填上 Claude 算的 <b>${esc(ac.correct_answer)}</b>，请核对。${esc(ac.reason)}</li>`,
      // Claude 导入时：和原文的答案不一样（先保留原文的答案）
      src_disagrees: `<li class="bad">原文的答案是 <b>${esc(ac.source_answer)}</b>，Claude 算出来是 <b>${esc(ac.correct_answer)}</b>。${esc(ac.reason)} 现在填的是原文的答案；解析是按 Claude 的答案写的，请核对。 ${ac.correct_answer && (q.type !== 'multiple_choice' || /^[A-D]$/.test(ac.correct_answer)) ? '<button type="button" class="linkish" data-act="ai-answer">改成 Claude 的答案</button>' : ''}</li>`,
    }[ac.status] || '';
    const sug = a.suggest ? `<li>Claude 建议的分类：${esc(domainName(a.suggest.domain))} · ${esc(skillName(a.suggest.skill))} · ${esc(DIFFS[a.suggest.difficulty] || '')}（和现在的不一样）<button type="button" class="linkish" data-act="ai-suggest">采用</button></li>` : '';
    const fixes = (a.fixes || []).map((f, fi) => {
      const ok = getField(q, f.field).includes(f.find);
      return `<li>${esc(FIELD_NAMES[f.field] || f.field)}：<del>${esc(f.find)}</del> → <ins>${esc(f.replace)}</ins>${f.reason ? `（${esc(f.reason)}）` : ''} ${ok ? `<button type="button" class="linkish" data-act="ai-fix" data-fix="${fi}">采用</button>` : '<span class="muted">已改过</span>'}</li>`;
    }).join('');
    const corr = (a.corrections || []).length ? `<li>识别时改了：${a.corrections.map(esc).join('；')}</li>` : '';
    const imported = a.by === 'import';
    return `<div class="ai-box"><div class="ai-head"><b>${imported ? 'Claude 识别' : 'Claude 校对'}</b><button type="button" class="linkish small" data-act="ai-close">收起</button></div>
      <ul>${ansLine}${sug}${fixes || (imported ? '' : '<li class="muted">没发现识别错字。</li>')}${corr}${(a.notesList || (a.notes ? [a.notes] : [])).map((n) => `<li>${esc(n)}</li>`).join('')}${a.srcExpl ? `<li><details><summary>原文的解析</summary><p class="imp-text">${esc(a.srcExpl)}</p></details></li>` : ''}</ul></div>`;
  }
  // 自动识别：只改空的或者还没确认的题，管理员确认过的不动
  function autoClassify(qs, section) {
    let n = 0;
    for (const q of qs) {
      if (q.domain && !q._auto) continue;
      const r = SATClassify.classify(q, section);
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
    if (el.dataset.approve != null) { setApproved(q, el.checked); touch(); return; }
    if (el.dataset.f === 'figure-file') return; // 在 change 里处理
    if (el.dataset.ce) {
      const k = el.dataset.lang === 'en' ? 'choice_explanations_en' : 'choice_explanations';
      q[k] = { ...(q[k] || {}) };
      if (el.value.trim()) q[k][el.dataset.ce] = el.value; else delete q[k][el.dataset.ce];
      if (!Object.keys(q[k]).length) delete q[k];
    } else if (el.dataset.c != null) q.choices[el.dataset.c].text = el.value;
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
    if (act === 'fig-del') { delete q.figure; delete q.figure_alt; renderModule(); touch(); return; }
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
  // 上传或替换配图：缩到最宽 1000 像素，存成图片数据放在题目里
  $('qlist').addEventListener('change', async (e) => {
    const el = e.target; if (el.dataset.f !== 'figure-file' || !el.files[0]) return;
    const q = mod().questions[el.closest('.qcard').dataset.i];
    try {
      const img = await loadImage(el.files[0]);
      q.figure = toDataUrl(drawScaled(img, 1000, 1e9), el.files[0].type === 'image/png' ? 'image/png' : 'image/jpeg');
      q.figure_alt = q.figure_alt || '';
      renderModule(); touch();
    } catch { el.value = ''; setStatus('这张图片读不了'); }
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

  // ---------- 检查 ----------
  function check() {
    const errors = [], warns = [];
    let unreviewed = 0;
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
        if (q.status !== 'reviewed') unreviewed++;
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
    if (unreviewed) warns.unshift(`还有 ${unreviewed} 道题没有勾「我已人工审核」。可以发布，但学生要等全部审核完才能开始做。`);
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
    dropStaleApprovals();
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
    Store.remove(DRAFT_KEY);
    setStatus(`已保存 ${new Date().toLocaleTimeString()}`);
    renderAll();
    return true;
  }
  $('save').addEventListener('click', () => save());
  $('publish').addEventListener('click', () => save(!published));
  $('back').addEventListener('click', () => {
    if (dirty && $('back').dataset.armed !== '1') { $('back').dataset.armed = '1'; setStatus('有修改还没保存，再点一次「返回列表」就放弃修改。'); setTimeout(() => ($('back').dataset.armed = ''), 5000); return; }
    $('back').dataset.armed = ''; dirty = false; Store.remove(DRAFT_KEY);
    showList();
  });
  $('preview').addEventListener('click', () => {
    const d = cleanData();
    if (!d.sections.every((s) => MOD_KEYS.every((k) => s.modules[k].questions.length))) { setStatus('每个模块至少要有 1 道题才能试做。'); return; }
    if (!Store.write(PREVIEW_KEY, d)) { setStatus('浏览器存储空间满了，没法试做。'); return; }
    window.open('mock.html#preview', '_blank');
  });
  $('export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(cleanData(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = (T.id || 'mock-test') + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  // ---------- 导入题目（PDF、Word、截图） ----------
  // imp.pages：每页一项 { label, text, canvas?（原图，用来截配图）, pdfPage?, ocr? }
  let imp = { pages: [], names: '' };
  $('pdf-file').addEventListener('change', (e) => { if (e.target.files.length) readFiles([...e.target.files]); });
  const drop = $('pdf-drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files.length) readFiles([...e.dataTransfer.files]); });
  $('pdf-close').addEventListener('click', () => { if (impBusy) return; $('pdf-box').hidden = true; $('pdf-file').value = ''; $('pdf-status').textContent = ''; imp = { pages: [], names: '' }; });

  // Claude 看图的上限（Opus 5.5 等新模型：长边 2576 像素、4784 个视觉 token）。我们自己缩到 3200 个 token 以内，
  // 这样 Claude 不会再缩放，它给的配图坐标就是我们这张图上的像素位置。
  const VIS_TOKENS = 3200, VIS_EDGE = 2576;
  function fitSize(w, h) {
    const ok = (a, b) => Math.ceil(a / 28) * 28 <= VIS_EDGE && Math.ceil(b / 28) * 28 <= VIS_EDGE && Math.ceil(a / 28) * Math.ceil(b / 28) <= VIS_TOKENS;
    if (ok(w, h)) return [w, h];
    let lo = 0.01, hi = 1;
    for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (ok(Math.floor(w * m), Math.floor(h * m))) lo = m; else hi = m; }
    return [Math.max(1, Math.floor(w * lo)), Math.max(1, Math.floor(h * lo))];
  }
  function loadImage(blob) {
    return new Promise((ok, fail) => {
      const url = URL.createObjectURL(blob), img = new Image();
      img.onload = () => { ok(img); setTimeout(() => URL.revokeObjectURL(url), 0); };
      img.onerror = () => { URL.revokeObjectURL(url); fail(new Error('图片读不了')); };
      img.src = url;
    });
  }
  function drawScaled(src, maxW, maxH) {
    const w0 = src.naturalWidth || src.width, h0 = src.naturalHeight || src.height;
    const k = Math.min(1, maxW / w0, maxH / h0);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }
  const toDataUrl = (canvas, type = 'image/jpeg') => canvas.toDataURL(type, 0.88);
  const b64 = (dataUrl) => dataUrl.slice(dataUrl.indexOf(',') + 1);
  function imageToCanvas(img) { const [w, h] = fitSize(img.naturalWidth, img.naturalHeight); return drawScaled(img, w, h); }

  const kindOf = (f) => (/\.pdf$/i.test(f.name) || f.type === 'application/pdf' ? 'pdf'
    : /\.docx$/i.test(f.name) ? 'docx' : /^image\/(png|jpe?g|webp)$/.test(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name) ? 'image' : '');

  async function readFiles(files) {
    if (impBusy) return;
    const st = $('pdf-status');
    const bad = files.filter((f) => !kindOf(f));
    if (bad.length) { st.textContent = `${bad.map((f) => f.name).join('、')} 不是 PDF、Word（.docx）或图片。旧的 .doc 请先另存为 .docx。`; return; }
    const pages = [];
    try {
      for (const f of files) {
        st.textContent = `正在读取 ${f.name}…`;
        const kind = kindOf(f);
        if (kind === 'pdf') await readPdfPages(f, pages);
        else if (kind === 'docx') await readDocxPages(f, pages);
        else pages.push({ label: f.name, text: '', canvas: imageToCanvas(await loadImage(f)) });
      }
    } catch (err) { st.textContent = '这个文件读不了：' + err.message; return; }
    if (!pages.length) { st.textContent = '文件里没有找到文字或图片。'; return; }
    imp = { pages, names: files.map((f) => f.name).join('、') };
    $('pdf-text').value = pages.map((p) => p.text).filter(Boolean).join('\n\n');
    renderPreviews();
    $('pdf-box').hidden = false;
    $('imp-prog').hidden = true;
    const imgs = pages.filter((p) => p.canvas).length;
    $('imp-cost').textContent = `一共 ${pages.length} 页${imgs ? `（${imgs} 页是图片）` : ''}。`;
    st.textContent = `读取完成：${imp.names}。确认是「${SECTION_NAMES[sec().section]} ${MODULE_NAMES[cur.m]}」的题，再点下面的按钮。`;
  }

  async function readPdfPages(file, out) {
    if (!window.pdfjsLib) throw new Error('PDF 组件没加载，请刷新页面');
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), cMapUrl: 'vendor/cmaps/', cMapPacked: true }).promise;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      const text = tc.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim();
      const v1 = page.getViewport({ scale: 1 });
      const [w] = fitSize(v1.width * 3, v1.height * 3);
      const viewport = page.getViewport({ scale: w / v1.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
      const g = canvas.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: g, viewport }).promise;
      out.push({ label: `${file.name} 第 ${i} 页`, text: text.replace(/\s/g, '').length < 20 ? '' : text, canvas });
      $('pdf-status').textContent = `正在读取 ${file.name} 第 ${i} / ${pdf.numPages} 页…`;
    }
  }

  // Word：每张图片单独一页（截图文档通常一张图一道题），连续的文字每 3000 字左右一页
  async function readDocxPages(file, out) {
    if (!window.DocxRead) throw new Error('Word 组件没加载，请刷新页面');
    const items = await DocxRead.read(file);
    let n = 0, buf = '';
    const label = () => `${file.name} 第 ${++n} 段`;
    const flush = () => { if (buf.trim()) out.push({ label: label(), text: buf.trim() }); buf = ''; };
    for (const it of items) {
      if (it.type === 'text') {
        for (const para of it.text.split('\n')) { if (buf.length + para.length > 3000) flush(); buf += para + '\n'; }
      } else {
        let img; try { img = await loadImage(it.blob); } catch { continue; }
        if (img.naturalWidth < 40 || img.naturalHeight < 40) continue; // 小图标
        flush();
        out.push({ label: label(), text: '', canvas: imageToCanvas(img) });
      }
    }
    flush();
  }

  function renderPreviews() {
    const box = $('pdf-preview'); box.innerHTML = '';
    for (const p of imp.pages) {
      const fig = document.createElement('figure'), cap = document.createElement('figcaption');
      cap.textContent = p.label;
      if (p.canvas) { const im = new Image(); im.src = p.canvas.toDataURL('image/jpeg', 0.7); im.alt = p.label; im.style.maxWidth = '100%'; fig.append(im); }
      else { const pre = document.createElement('p'); pre.className = 'imp-text'; pre.textContent = p.text.slice(0, 600) + (p.text.length > 600 ? '…' : ''); fig.append(pre); }
      fig.append(cap); box.appendChild(fig);
    }
  }

  function loadScript(src) {
    return new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
  }
  // 免费拆分用：没有文字的图片页先做文字识别（Tesseract，需要联网）
  async function ocrImagePages() {
    const todo = imp.pages.filter((p) => p.canvas && !p.text && !p.ocr);
    if (!todo.length) return;
    if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
    const worker = await Tesseract.createWorker('eng');
    try {
      for (const [k, p] of todo.entries()) {
        $('pdf-status').textContent = `正在识别图片里的文字（${k + 1} / ${todo.length}）…第一次要下载识别模型。`;
        p.ocr = (await worker.recognize(p.canvas)).data.text.trim();
      }
    } finally { await worker.terminate(); }
    $('pdf-text').value = imp.pages.map((p) => p.text || p.ocr || '').filter(Boolean).join('\n\n');
  }

  // ---------- Claude 识别（Supabase 云函数 import-questions） ----------
  let impBusy = false, impStop = false;
  const IMP_ERRORS = { ...AI_ERRORS, refused: 'Claude 拒绝处理这一页。', too_long: '这一页内容太多，Claude 的回答被截断了。' };
  async function callImport(body) {
    const { data, error } = await sb.functions.invoke('import-questions', { body });
    if (!error) return data;
    let code = '', detail = '';
    try { const j = await error.context.json(); code = j.error; detail = j.message; } catch {}
    const status = error.context?.status;
    const msg = IMP_ERRORS[code] || (status === 404 ? '还没部署 import-questions 云函数（步骤见 README「Claude 识别题目」）。' : `出错了：${detail || error.message}`);
    const fatal = ['not_admin', 'no_key', 'bad_key'].includes(code) || status === 404;
    throw Object.assign(new Error(msg), { fatal, code });
  }
  // 同时最多跑 n 个请求
  async function pool(items, n, fn) {
    let next = 0;
    const run = async () => { while (next < items.length && !impStop) { const i = next++; await fn(items[i], i); } };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
  }
  const pageImage = (p) => (p.canvas ? { data: b64(toDataUrl(p.canvas)), media_type: 'image/jpeg' } : undefined);
  function cropFigure(canvas, box) {
    if (!canvas || !box) return null;
    const pad = 8;
    const x0 = Math.max(0, Math.floor(Math.min(box.x0, box.x1) - pad)), y0 = Math.max(0, Math.floor(Math.min(box.y0, box.y1) - pad));
    const x1 = Math.min(canvas.width, Math.ceil(Math.max(box.x0, box.x1) + pad)), y1 = Math.min(canvas.height, Math.ceil(Math.max(box.y0, box.y1) + pad));
    if (x1 - x0 < 24 || y1 - y0 < 24) return null;
    const c = document.createElement('canvas'); c.width = x1 - x0; c.height = y1 - y0;
    c.getContext('2d').drawImage(canvas, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
    return toDataUrl(drawScaled(c, 1000, 1e9));
  }
  const normAns = (a) => String(a || '').trim().replace(/^\(?([A-Da-d])\)?\.?$/, (m, L) => L.toUpperCase());

  // 费用粗估（美元）：识别每页约 0.2 美分（Haiku）；做题写中文解析每道约 1.8 美分（Sonnet），英文解析多约 0.6 美分；批量模式减半
  function showEstimate() {
    const per = (0.018 + ($('imp-en').checked ? 0.006 : 0)) * ($('imp-batch').checked ? 0.5 : 1);
    const cents = (v) => (v * 100).toFixed(1).replace(/\.0$/, '');
    $('imp-est').textContent = `粗估：每道题约 ${cents(per)} 美分，一整套 98 题约 $${(per * 98 + 0.002 * 60).toFixed(1)}。跑完会显示实际花费。`;
  }
  $('imp-en').addEventListener('change', showEstimate);
  $('imp-batch').addEventListener('change', showEstimate);
  showEstimate();
  $('imp-stop').addEventListener('click', () => { impStop = true; $('imp-stop').disabled = true; $('pdf-status').textContent = '正在停止，等手上这几个请求做完…'; });
  $('imp-ai').addEventListener('click', async () => {
    if (impBusy || !imp.pages.length) return;
    const section = sec().section, target = mod();
    const st = $('pdf-status'), prog = $('imp-prog');
    impBusy = true; impStop = false;
    $('imp-ai').disabled = true; $('imp-stop').hidden = false; $('imp-stop').disabled = false; $('pdf-close').disabled = true;
    let spent = 0, model = '', errMsg = '', fatal = false;
    const spend = (d) => { model = d.model || model; spent += cost(d.model, d.usage || {}) || 0; };
    const pages = imp.pages;
    const found = Array.from({ length: pages.length }, () => []);
    const total = pages.length;
    let pagesDone = 0, failedPages = [];
    prog.hidden = false; prog.max = total * 2; prog.value = 0;
    try {
      // 第 1 步：逐页拆题（同时 3 页）
      st.textContent = `第 1 步：Claude 正在逐页找题目（0 / ${total} 页）…`;
      await pool(pages, 3, async (p, i) => {
        if (fatal) return;
        const nx = pages[i + 1];
        const next = nx ? (nx.text ? { text: nx.text.slice(0, 6000) } : { image: pageImage(nx) }) : null;
        try {
          const d = await callImport({ mode: 'extract', section, page: { text: p.text, image: pageImage(p) }, next });
          spend(d);
          found[i] = (d.questions || []).map((x) => ({ ...x, _page: i }));
        } catch (err) { if (err.fatal) { fatal = true; errMsg = err.message; impStop = true; } else { failedPages.push(p.label); errMsg = err.message; } }
        pagesDone++; prog.value = pagesDone;
        st.textContent = `第 1 步：Claude 正在逐页找题目（${pagesDone} / ${total} 页）…`;
      });
      // 去重：跨页的题可能在两页都被识别（同题号、同问题开头）
      const seen = new Set(), list = [];
      for (const x of found.flat()) {
        const key = `${x.number}|${String(x.question).slice(0, 60).toLowerCase()}`;
        if ((x.number || x.question) && seen.has(key)) continue;
        seen.add(key);
        if (!String(x.question || x.passage).trim()) continue;
        list.push(x);
      }
      if (!list.length) {
        st.textContent = fatal ? errMsg : `没有识别出题目。${failedPages.length ? `${failedPages.length} 页出错：${errMsg}` : '请确认文件里是 SAT 题目。'}`;
        return;
      }
      // 变成后台的题目格式，加到本模块
      const qs = list.map((x) => {
        const mc = x.type === 'multiple_choice' && (x.choices || []).length >= 2;
        const src = normAns(x.source_answer);
        const q = fixQ({
          type: mc ? 'multiple_choice' : 'student_produced_response',
          passage: x.passage, question: x.question,
          choices: mc ? ['A', 'B', 'C', 'D'].map((L, k) => ({ label: L, text: x.choices[k] || '' })) : undefined,
          answer: mc ? (/^[A-D]$/.test(src) ? src : '') : src,
          acceptable_answers: !mc && src ? [src] : [],
          figure: cropFigure(pages[x._page].canvas, x.figure) || undefined,
          figure_alt: x.figure_alt,
        }, section);
        q._ai = { by: 'import', source_answer: src, corrections: x.corrections || [], notesList: x.notes ? [x.notes] : [], srcExpl: x.source_explanation || '', answer_check: {} };
        return q;
      });
      const firstNew = target.questions.length;
      target.questions.push(...qs);
      renderModule(); touch();

      // 第 2 步：每 3 道题一组，做题、分类、写解析
      const english = $('imp-en').checked, useBatch = $('imp-batch').checked;
      const groups = [];
      for (let k = 0; k < qs.length; k += 3) groups.push(qs.slice(k, k + 3));
      let batchNote = '';
      if (!fatal && !impStop && useBatch) {
        // 批量模式：提交后不用等，结果到了自动填进来（见下面 pollBatches）
        st.textContent = `第 2 步：识别出 ${qs.length} 道题，正在提交给 Claude 批量处理…`;
        try {
          const n = await submitBatches(groups, section, english);
          batchNote = `做题和写解析已经提交批量处理（${n} 批），通常几分钟，偶尔要 1 小时以上。结果到了会自动填进来，可以先做别的，但别关这个页面（关了的话，下次打开这套模考会接着取）。`;
        } catch (err) { errMsg = err.message; if (err.fatal) fatal = true; for (const q of qs) q._ai.notesList.push('没提交成功：' + err.message); }
      } else if (!fatal && !impStop) {
        let solved = 0;
        prog.max = total + groups.length; prog.value = total;
        st.textContent = `第 2 步：识别出 ${qs.length} 道题，Claude 正在做题和写解析（0 / ${qs.length}），每组大约 1 分钟…`;
        await pool(groups, 3, async (group) => {
          if (fatal) return;
          try {
            const d = await callImport({ mode: 'solve', section, english, questions: group.map(solvePayload) });
            spend(d);
            for (const r of d.results || []) applySolve(group.find((q) => q.id === r.id), r);
          } catch (err) { if (err.fatal) { fatal = true; impStop = true; } errMsg = err.message; for (const q of group) q._ai.notesList.push('Claude 没做完这道题：' + err.message); }
          solved += group.length; prog.value++;
          st.textContent = `第 2 步：Claude 正在做题和写解析（${solved} / ${qs.length}）…`;
          if (target === mod()) renderModule();
          touch();
        });
      }
      if (target === mod()) renderModule();
      touch();

      const bad = qs.filter((q) => q._ai.answer_check?.status === 'src_disagrees').length;
      const filled = qs.filter((q) => q._ai.answer_check?.status === 'ai_filled').length;
      const figs = qs.filter((q) => q.figure).length;
      st.textContent = `加了 ${qs.length} 道题到「${SECTION_NAMES[section]} ${MODULE_NAMES[cur.m]}」` +
        `${figs ? `，${figs} 道截了配图` : ''}。` +
        `${bad ? `${bad} 道 Claude 的答案和原文不一样（标红）。` : ''}${filled ? `${filled} 道原文没给答案，填的是 Claude 算的。` : ''}` +
        `${failedPages.length ? `${failedPages.length} 页没识别成功（${failedPages.join('、')}）：${errMsg} ` : ''}` +
        `${impStop && !fatal ? '已停止，后面的题没有做。' : ''}${fatal ? errMsg + ' ' : ''}` +
        `${spent ? `这次大约花了 $${spent.toFixed(spent < 0.1 ? 3 : 2)}（${model}）。` : ''}${batchNote || '请逐题核对后保存。'}`;
      $('qlist').children[firstNew]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      st.textContent = '出错了：' + err.message;
    } finally {
      impBusy = false; impStop = false;
      $('imp-ai').disabled = false; $('imp-stop').hidden = true; $('pdf-close').disabled = false;
      prog.hidden = true;
    }
  });

  const solvePayload = (q) => ({
    id: q.id, type: q.type, passage: q.passage, question: q.question, choices: q.choices,
    source_answer: q._ai?.source_answer || '', source_explanation: q._ai?.srcExpl || '',
    figure: q.figure ? { data: b64(q.figure), media_type: q.figure.startsWith('data:image/png') ? 'image/png' : 'image/jpeg' } : undefined,
  });

  // ---------- 批量模式（Message Batches，便宜一半，要等） ----------
  // 提交过、还没取回的批次存在本机，关掉页面再打开同一套模考会接着取
  const BATCH_KEY = KEYS.adminBatches;
  const readPending = () => Store.read(BATCH_KEY, []) || [];
  const writePending = (list) => Store.write(BATCH_KEY, list);
  const findQ = (id) => { for (const s of T?.sections || []) for (const k of MOD_KEYS) { const q = s.modules[k].questions.find((x) => x.id === id); if (q) return q; } return null; };
  async function submitBatches(groups, section, english) {
    // 一次请求别太大（配图是图片数据）：每次最多 40 组、大约 4 MB
    const chunks = [[]]; let size = 0;
    groups.forEach((g, i) => {
      const payload = { custom_id: `g${i}`, questions: g.map(solvePayload) };
      const bytes = JSON.stringify(payload).length;
      const last = chunks[chunks.length - 1];
      if (last.length && (last.length >= 40 || size + bytes > 4e6)) { chunks.push([]); size = 0; }
      chunks[chunks.length - 1].push(payload); size += bytes;
    });
    for (const c of chunks) {
      const d = await callImport({ mode: 'solve_submit', section, english, groups: c });
      writePending([...readPending(), { batch_id: d.batch_id, test: T.id, at: Date.now(), qids: c.flatMap((g) => g.questions.map((q) => q.id)) }]);
    }
    pollBatches();
    return chunks.length;
  }
  let pollTimer = null, polling = false, batchSpent = 0;
  async function pollBatches() {
    clearTimeout(pollTimer);
    if (polling || $('v-edit').hidden || !T) return;
    const mine = readPending().filter((b) => b.test === T.id);
    $('batch-cancel').hidden = !mine.length;
    if (!mine.length) return;
    polling = true;
    let waiting = 0, done = 0, msg = '';
    for (const b of mine) {
      let d;
      try { d = await callImport({ mode: 'solve_poll', batch_id: b.batch_id }); }
      catch (err) {
        if (err.fatal || /not_found/.test(err.code || '')) { writePending(readPending().filter((x) => x.batch_id !== b.batch_id)); msg = err.message; }
        else waiting++;
        continue;
      }
      if (d.status !== 'ended') { waiting++; continue; }
      for (const g of d.groups || []) {
        batchSpent += (cost(g.model, g.usage || {}) || 0) / 2; // 批量价格是一半
        if (g.error) { msg = g.error === 'refused' ? 'Claude 拒绝做其中几道题。' : `有一组没做完（${g.error}），这几道需要自己补答案和解析。`; continue; }
        for (const r of g.results || []) {
          const q = findQ(r.id); if (!q) continue;
          q._ai ||= { by: 'import', corrections: [], source_answer: q.type === 'multiple_choice' ? q.answer : (q.acceptable_answers || [])[0] || '' };
          q._ai.notesList ||= [];
          applySolve(q, r); done++;
        }
      }
      writePending(readPending().filter((x) => x.batch_id !== b.batch_id));
    }
    polling = false;
    if (done) { renderModule(); touch(); }
    $('ai-status').textContent = waiting
      ? `Claude 正在批量做题（还有 ${waiting} 批没好），每 20 秒自动查一次，结果会自动填进来。${done ? `已经填好 ${done} 道。` : ''}${msg}`
      : `Claude 批量做完了${done ? `，填好了 ${done} 道题的答案和解析` : ''}。${batchSpent ? `做题和解析大约花了 $${batchSpent.toFixed(batchSpent < 0.1 ? 3 : 2)}。` : ''}${msg}请逐题核对后保存。`;
    $('batch-cancel').hidden = !waiting;
    if (waiting) pollTimer = setTimeout(pollBatches, window.SAT_BATCH_POLL_MS || 20000);
  }
  async function cancelBatches() {
    const mine = readPending().filter((b) => b.test === T?.id);
    clearTimeout(pollTimer);
    for (const b of mine) { try { await callImport({ mode: 'solve_cancel', batch_id: b.batch_id }); } catch {} }
    writePending(readPending().filter((b) => b.test !== T?.id));
    $('batch-cancel').hidden = true;
    $('ai-status').textContent = '已取消批量做题。没做完的题需要自己补答案和解析。';
  }
  $('batch-cancel').addEventListener('click', cancelBatches);

  function applySolve(q, r) {
    if (!q || !r) return;
    const mc = q.type === 'multiple_choice';
    const answers = (r.answers || []).map((a) => String(a).trim()).filter(Boolean);
    const mine = mc ? normAns(answers[0]) : answers[0] || '';
    const src = q._ai.source_answer;
    let status = 'unsure';
    if (r.answer_status === 'unsure' || !mine) status = 'unsure';
    else if (!src) {
      status = 'ai_filled';
      if (mc && /^[A-D]$/.test(mine)) q.answer = mine;
      if (!mc) { q.acceptable_answers = answers; q.answer = answers[0]; }
    } else if (r.answer_status === 'disagrees' && (mc ? mine !== src : !answers.includes(src))) status = 'src_disagrees';
    else {
      status = 'agrees';
      if (!mc) { q.acceptable_answers = [...new Set([src, ...answers])]; q.answer = src; } // 原文的写法放第一个，再加上其他等价写法
    }
    q._ai.answer_check = { status, correct_answer: mc ? mine : answers.join(', '), source_answer: src, reason: r.answer_reason || '' };
    Object.assign(q, { domain: r.domain, skill: r.skill, difficulty: r.difficulty });
    q._auto = { by: 'claude', conf: r.confidence, why: 'Claude 做题后分类' };
    if (r.explanation_zh) q.explanation = r.explanation_zh;
    if (r.explanation_en) q.explanation_en = r.explanation_en;
    if (mc) {
      const ce = (arr) => { const o = {}; for (const x of arr || []) if (x.text && x.choice !== q.answer) o[x.choice] = x.text; return Object.keys(o).length ? o : undefined; };
      q.choice_explanations = ce(r.choice_explanations_zh); q.choice_explanations_en = ce(r.choice_explanations_en);
      if (!q.choice_explanations) delete q.choice_explanations;
      if (!q.choice_explanations_en) delete q.choice_explanations_en;
    }
    if (r.notes) q._ai.notesList.push(r.notes);
  }

  $('pdf-parse').addEventListener('click', async () => {
    if (impBusy) return;
    try { await ocrImagePages(); } catch { $('pdf-status').textContent = '图片的文字识别失败（需要联网），可以手动把题目打进文本框。'; }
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

  // ---------- 高频词（vocab_words 表：所有人能读，只有管理员能改） ----------
  const WORD_RE = /^[a-z][a-z' -]{0,47}$/;
  const LIMITS = { pos: 20, zh: 200, en: 500, example: 500 };
  const SHOW_MAX = 300;
  let vw = [];            // 数据库里的全部高频词
  let vwMap = new Map();
  let editing = null;     // 正在编辑的词
  const normWord = (w) => String(w || '').trim().toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, ' ');
  const clip = (e) => { const o = { word: e.word }; for (const k of Object.keys(LIMITS)) o[k] = String(e[k] || '').trim().slice(0, LIMITS[k]); return o; };
  const wStatus = (t) => ($('w-status').textContent = t);
  const NO_TABLE = '数据库里还没有高频词的表：请在 Supabase → SQL Editor 把 supabase/setup.sql 整个再运行一次（重复运行没关系），再刷新本页。';
  const tableMissing = (err) => /PGRST205|42P01/.test(err?.code || '') || /vocab_words/.test(err?.message || '');

  async function fetchVocab() {
    const out = [];
    for (let from = 0; from < 50000; from += 1000) {
      const { data, error } = await sb.from('vocab_words').select('word,pos,en,zh,example,updated_at').order('word').range(from, from + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  }
  async function upsertWords(list) {
    const now = new Date().toISOString();
    for (let i = 0; i < list.length; i += 500) {
      const { error } = await sb.from('vocab_words').upsert(list.slice(i, i + 500).map((e) => ({ ...clip(e), updated_at: now })), { onConflict: 'word' });
      if (error) throw error;
    }
  }

  async function showWords() {
    show('v-words');
    if (location.hash !== '#words') history.replaceState(null, '', '#words');
    await reloadWords();
  }
  async function reloadWords() {
    $('w-body').innerHTML = '<tr><td colspan="5" class="muted">正在读取…</td></tr>';
    try {
      vw = await fetchVocab();
    } catch (err) {
      vw = [];
      $('w-body').innerHTML = `<tr><td colspan="5" class="bad">${esc(tableMissing(err) ? NO_TABLE : '读取失败：' + err.message)}</td></tr>`;
      $('w-count').textContent = '';
      return;
    }
    vwMap = new Map(vw.map((w) => [w.word, w]));
    renderWords();
    renderSeed();
  }
  async function renderSeed() {
    const box = $('w-seed');
    if (vw.length) { box.hidden = true; return; }
    const local = await Content.words().then((d) => d.words || []).catch(() => []);
    box.hidden = false;
    box.innerHTML = local.length
      ? `数据库里还没有高频词，学生现在看到的是网站自带的 ${local.length} 个词。<button type="button" class="linkish" id="w-seed-btn">把这 ${local.length} 个词放进数据库</button>，以后就在这里增删改。`
      : '数据库里还没有高频词。用上面的表单添加，或者用「批量导入」。';
    const b = $('w-seed-btn');
    if (b) b.onclick = async () => {
      b.disabled = true; wStatus('正在导入…');
      try { await upsertWords([...new Map(local.filter((w) => WORD_RE.test(normWord(w.word))).map((w) => [normWord(w.word), { ...w, word: normWord(w.word) }])).values()]); wStatus(`已导入 ${local.length} 个词。`); }
      catch (err) { wStatus('导入失败：' + (tableMissing(err) ? NO_TABLE : err.message)); b.disabled = false; return; }
      reloadWords();
    };
  }
  function renderWords() {
    const q = $('w-filter').value.trim().toLowerCase();
    const hits = q ? vw.filter((w) => w.word.includes(q) || (w.zh || '').includes(q) || (w.en || '').toLowerCase().includes(q)) : vw;
    $('w-count').textContent = q ? `找到 ${hits.length} 个（共 ${vw.length} 个）` : `共 ${vw.length} 个词`;
    $('w-body').innerHTML = hits.length ? hits.slice(0, SHOW_MAX).map((w) => `<tr>
        <td><b>${esc(w.word)}</b></td>
        <td class="muted">${esc(w.pos)}</td>
        <td>${esc(w.zh)}</td>
        <td>${esc(w.en)}${w.example ? `<div class="muted small"><i>${esc(w.example)}</i></div>` : ''}</td>
        <td><div class="row-actions nowrap">
          <button type="button" class="btn small" data-wedit="${esc(w.word)}">编辑</button>
          <button type="button" class="btn small danger" data-wdel="${esc(w.word)}">删除</button>
        </div></td></tr>`).join('')
      : `<tr><td colspan="5" class="muted">${vw.length ? '没有找到。' : '还没有高频词。'}</td></tr>`;
    $('w-more').textContent = hits.length > SHOW_MAX ? `只显示前 ${SHOW_MAX} 个，用上面的搜索框找其他的词。` : '';
  }
  $('go-words').addEventListener('click', showWords);
  $('w-back').addEventListener('click', showList);
  $('w-filter').addEventListener('input', renderWords);

  // 添加和编辑
  const FIELDS = ['word', 'pos', 'zh', 'en', 'example'];
  function fillForm(w) {
    editing = w ? w.word : null;
    FIELDS.forEach((k) => ($('wf-' + k).value = w ? w[k] || '' : ''));
    $('wf-word').readOnly = !!w;
    $('wf-title').textContent = w ? `编辑「${w.word}」` : '添加单词';
    $('wf-status').textContent = w ? '要改拼写的话，删掉这个词再重新添加。' : '';
  }
  $('wf-clear').addEventListener('click', () => fillForm(null));
  $('w-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const st = $('wf-status');
    const entry = { word: normWord($('wf-word').value) };
    ['pos', 'zh', 'en', 'example'].forEach((k) => (entry[k] = $('wf-' + k).value.trim()));
    if (!WORD_RE.test(entry.word)) { st.textContent = '单词只能用小写英文字母、空格、连字符和撇号，最长 48 个字符。'; $('wf-word').focus(); return; }
    if (!entry.zh && !entry.en) { st.textContent = '中文意思和英文释义至少填一个。'; $('wf-zh').focus(); return; }
    if (!editing && vwMap.has(entry.word)) {
      // 已经有这个词：切换成编辑它，空着的地方保留原来的内容，不直接覆盖
      const old = vwMap.get(entry.word);
      fillForm({ ...old, ...Object.fromEntries(Object.entries(entry).filter(([, v]) => v)) });
      st.textContent = `「${entry.word}」已经在高频词里了，已切换成编辑它：空着的地方填回了原来的内容。检查后再点「保存」。`;
      return;
    }
    $('wf-save').disabled = true; st.textContent = '正在保存…';
    try { await upsertWords([entry]); }
    catch (err) { st.textContent = '保存失败：' + (tableMissing(err) ? NO_TABLE : err.message); $('wf-save').disabled = false; return; }
    $('wf-save').disabled = false;
    const wasEdit = !!editing;
    fillForm(null);
    st.textContent = wasEdit ? `已保存「${entry.word}」。` : `已添加「${entry.word}」。`;
    await reloadWords();
    $('wf-word').focus();
  });
  $('w-body').addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.wedit) {
      fillForm(vwMap.get(b.dataset.wedit));
      $('w-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('wf-zh').focus({ preventScroll: true });
    }
    if (b.dataset.wdel) {
      const w = b.dataset.wdel;
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = '再点一次确认'; setTimeout(() => { b.dataset.armed = ''; b.textContent = '删除'; }, 4000); return; }
      const { error } = await sb.from('vocab_words').delete().eq('word', w);
      wStatus(error ? '删除失败：' + error.message : `已删除「${w}」。`);
      if (!error && editing === w) fillForm(null);
      reloadWords();
    }
  });

  // 导出（格式和网站自带的 words.json 一样，可以拿去替换它当备用）
  $('w-export').addEventListener('click', () => {
    const data = { version: 1, words: vw.map(({ word, pos, en, zh, example }) => ({ word, pos, en, zh, example })) };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    a.download = 'words.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    wStatus(`已导出 ${vw.length} 个词。`);
  });

  // 批量导入：PDF / 粘贴的文字 → 识别 → 核对 → 保存
  let picks = [];
  $('wb-file').addEventListener('change', (e) => { if (e.target.files[0]) readWordPdf(e.target.files[0]); e.target.value = ''; });
  const wdrop = $('wb-drop');
  wdrop.addEventListener('dragover', (e) => { e.preventDefault(); wdrop.classList.add('over'); });
  wdrop.addEventListener('dragleave', () => wdrop.classList.remove('over'));
  wdrop.addEventListener('drop', (e) => { e.preventDefault(); wdrop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) readWordPdf(f); });
  async function readWordPdf(file) {
    const st = $('wb-status');
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { st.textContent = '请选择 PDF 文件。'; return; }
    try {
      const r = await PdfText.read(file, (m) => (st.textContent = m), { langs: 'eng+chi_sim' });
      $('wb-text').value = r.text;
      st.textContent = `读出了 ${r.pages} 页文字` + (r.ocrFailed ? '（扫描页的文字识别失败了，检查网络后再试，或者直接粘贴文字）' : r.scanned.length ? `（第 ${r.scanned.join(', ')} 页是扫描图片，做了文字识别，请仔细核对）` : '') + '。核对后点「识别单词」。';
    } catch (err) { st.textContent = 'PDF 读取失败：' + err.message; }
  }
  $('wb-parse').addEventListener('click', async () => {
    const st = $('wb-status');
    const text = $('wb-text').value;
    if (!text.trim()) { st.textContent = '先选择 PDF，或者把单词表粘贴到框里。'; return; }
    const { mode, words } = await WordKit.extract(text, { maxText: 300, hfList: vw });
    picks = words.map((w) => {
      const old = vwMap.get(w.word);
      return { ...clip(w), old, on: mode === 'list' ? !old || !!(w.zh || w.en) : false };
    });
    // 文章里挑的词：新词排前面（已有的词一般不用再加）
    if (mode === 'text') picks.sort((a, b) => !!a.old - !!b.old);
    st.textContent = words.length
      ? (mode === 'list' ? `按单词表识别出 ${words.length} 个词。` : `这像是一篇文章，挑出了 ${words.length} 个比较难的词（出现多的排前面），勾选要加的，再补上意思。`)
      : '没有识别出单词。单词表请写成每行「单词 词性 意思」。';
    renderPicks();
  });
  const pickState = (p) => {
    if (!p.old) return '新词';
    const over = $('wb-overwrite').checked;
    const changes = ['pos', 'zh', 'en', 'example'].some((k) => p[k] && p[k] !== p.old[k] && (over || !p.old[k]));
    return changes ? (over ? '已有，会覆盖' : '已有，会补空白') : '已有，没有新内容';
  };
  function renderPicks() {
    $('wb-review').hidden = !picks.length;
    $('wb-body').innerHTML = picks.map((p, i) => `<tr>
        <td><input type="checkbox" data-i="${i}" ${p.on ? 'checked' : ''} aria-label="选择 ${esc(p.word)}"></td>
        <td><input type="text" class="cell word" data-i="${i}" data-k="word" value="${esc(p.word)}" maxlength="48" spellcheck="false" aria-label="单词"></td>
        <td><input type="text" class="cell" data-i="${i}" data-k="pos" value="${esc(p.pos)}" maxlength="20"></td>
        <td><input type="text" class="cell" data-i="${i}" data-k="zh" value="${esc(p.zh)}" maxlength="200" placeholder="${p.old?.zh ? esc(p.old.zh) : ''}"></td>
        <td><input type="text" class="cell" data-i="${i}" data-k="en" value="${esc(p.en)}" maxlength="500" placeholder="${p.old?.en ? esc(p.old.en) : ''}"></td>
        <td class="small ${p.old ? 'muted' : ''}" data-state="${i}">${pickState(p)}</td></tr>`).join('');
    countPicks();
  }
  const countPicks = () => { const n = picks.filter((p) => p.on).length; $('wb-count').textContent = `选了 ${n} / ${picks.length} 个`; $('wb-save').disabled = !n; };
  $('wb-body').addEventListener('input', (e) => {
    const i = e.target.dataset.i; if (i === undefined) return;
    const p = picks[i];
    if (e.target.type === 'checkbox') { p.on = e.target.checked; return countPicks(); }
    const k = e.target.dataset.k;
    if (k === 'word') { p.word = normWord(e.target.value); p.old = vwMap.get(p.word); }
    else p[k] = e.target.value.trim();
    if (!p.on && e.target.value.trim()) { p.on = true; $('wb-body').querySelector(`input[type=checkbox][data-i="${i}"]`).checked = true; countPicks(); }
    $('wb-body').querySelector(`[data-state="${i}"]`).textContent = pickState(p);
  });
  $('wb-overwrite').addEventListener('change', () => picks.forEach((p, i) => { const c = $('wb-body').querySelector(`[data-state="${i}"]`); if (c) c.textContent = pickState(p); }));
  const setAll = (fn) => { picks.forEach((p) => (p.on = fn(p))); renderPicks(); };
  $('wb-all').addEventListener('click', () => setAll(() => true));
  $('wb-none').addEventListener('click', () => setAll(() => false));
  $('wb-new').addEventListener('click', () => setAll((p) => !p.old));
  $('wb-save').addEventListener('click', async () => {
    const st = $('wb-status');
    const over = $('wb-overwrite').checked;
    const chosen = picks.filter((p) => p.on);
    const list = [], noMeaning = [];
    let added = 0, updated = 0;
    const badWords = chosen.filter((p) => !WORD_RE.test(p.word));
    if (badWords.length) { st.textContent = `这些单词的写法不对（只能用小写英文字母、空格、连字符和撇号）：${badWords.slice(0, 8).map((p) => p.word || '（空）').join(', ')}。`; return; }
    if (new Set(chosen.map((p) => p.word)).size < chosen.length) { st.textContent = '选中的词里有重复的，改一下或者取消勾选其中一个。'; return; }
    for (const p of chosen) {
      if (!p.old) {
        if (!p.zh && !p.en) { noMeaning.push(p.word); continue; }
        list.push(p); added++;
        continue;
      }
      const merged = { word: p.word };
      for (const k of ['pos', 'zh', 'en', 'example']) merged[k] = (over ? p[k] || p.old[k] : p.old[k] || p[k]) || '';
      if (['pos', 'zh', 'en', 'example'].some((k) => merged[k] !== (p.old[k] || ''))) { list.push(merged); updated++; }
    }
    if (noMeaning.length && !list.length) { st.textContent = `选中的新词还没有意思：${noMeaning.slice(0, 8).join(', ')}${noMeaning.length > 8 ? ' 等' : ''}。先在表里填上中文或英文释义。`; return; }
    if (!list.length) { st.textContent = '选中的都是已有的词，也没有新内容，不用保存。'; return; }
    $('wb-save').disabled = true; st.textContent = `正在保存 ${list.length} 个词…`;
    try { await upsertWords(list); }
    catch (err) { st.textContent = '保存失败：' + (tableMissing(err) ? NO_TABLE : err.message); $('wb-save').disabled = false; return; }
    st.textContent = `已保存：新增 ${added} 个，更新 ${updated} 个。` + (noMeaning.length ? `跳过 ${noMeaning.length} 个没有意思的新词（${noMeaning.slice(0, 5).join(', ')}${noMeaning.length > 5 ? ' 等' : ''}）。` : '');
    await reloadWords();
    // 保存过的和选中但没有新内容的从核对表里去掉，剩下没意思的词方便补完再存
    const done = new Set([...list.map((e) => e.word), ...chosen.filter((p) => p.old).map((p) => p.word)]);
    picks = picks.filter((p) => !done.has(p.word)).map((p) => ({ ...p, old: vwMap.get(p.word) }));
    renderPicks();
  });

  // ---------- 试点学生 ----------
  // 新建、停用、恢复、重置密码走云函数 pilot-admin（要用服务端密钥，不能放在网页里）；读数据直接查表（RLS 只让管理员看全部）
  const PILOT_COLS = ['id', 'pilot_id', 'question_id', 'source', 'section', 'domain', 'skill', 'difficulty', 'selected_answer', 'is_correct',
    'time_spent_seconds', 'vocabulary_lookup_count', 'translation_support_used', 'reported_error_reason', 'simplified_question_result',
    'attempt_kind', 'parallel_of', 'set_id', 'created_at', 'received_at'];
  const NO_PILOT_TABLE = '数据库里还没有试点账号的表：请在 Supabase → SQL Editor 把 supabase/setup.sql 整个再运行一次（重复运行没关系），再刷新本页。';
  let pilots = [];
  const pilotName = (uid) => pilots.find((p) => p.user_id === uid)?.pilot_id || '?';
  async function pilotCall(body) {
    const { data, error } = await sb.functions.invoke('pilot-admin', { body });
    if (!error) return data;
    let msg = error.message;
    try { const j = await error.context.json(); msg = j.message || j.error || msg; } catch {}
    if (error.context?.status === 404 || /Failed to send|not found/i.test(error.message)) msg = '云函数 pilot-admin 还没部署（见 README「试点账号」）。' + (msg ? `（${msg}）` : '');
    throw new Error(msg);
  }
  // 读全部作答（每次最多 1000 行，分页读）
  async function allAttempts(cols, table = 'pilot_attempts') {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from(table).select(cols).order('created_at', { ascending: true }).range(from, from + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) return out;
    }
  }
  const genPass = () => {
    const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => abc[b % abc.length]).join('');
  };
  const fmtTime = (s) => (s ? new Date(s).toLocaleString() : '—');
  async function showPilots() {
    show('v-pilots');
    if (location.hash !== '#pilots') history.replaceState(null, '', '#pilots');
    $('p-status').textContent = '正在读取…';
    const { data, error } = await sb.from('pilot_students').select('user_id,pilot_id,active,note,created_at').order('pilot_id');
    if (error) {
      const missing = /relation|does not exist|schema cache/i.test(error.message);
      $('p-body').innerHTML = `<tr><td colspan="7" class="bad">${esc(missing ? NO_PILOT_TABLE : '读取失败：' + error.message)}</td></tr>`;
      $('p-recent').innerHTML = '';
      $('p-status').textContent = '';
      return;
    }
    pilots = data;
    if (!$('pf-id').value) {
      const used = new Set(pilots.map((p) => p.pilot_id));
      let n = 1; while (used.has('P' + String(n).padStart(2, '0'))) n++;
      $('pf-id').value = 'P' + String(n).padStart(2, '0');
    }
    if (!$('pf-pass').value) $('pf-pass').value = genPass();
    let atts = [];
    try { atts = await allAttempts('user_id,is_correct,selected_answer,created_at'); }
    catch (err) { $('p-status').textContent = '读取作答失败：' + err.message; }
    const stat = {};
    for (const a of atts) {
      const s = (stat[a.user_id] ||= { n: 0, ok: 0, last: null });
      // 模考里没作答的题（selected_answer 为空）不算作答，也不算错（和学生端 stats.js 的口径一样）
      if (a.selected_answer == null || String(a.selected_answer).trim() === '') continue;
      s.n++; if (a.is_correct) s.ok++; s.last = a.created_at;
    }
    $('p-body').innerHTML = pilots.length ? pilots.map((p) => {
      const s = stat[p.user_id];
      return `<tr>
        <td><b>${esc(p.pilot_id)}</b></td>
        <td>${p.active ? '<span class="tag ok">在用</span>' : '<span class="tag">已停用</span>'}</td>
        <td>${s ? s.n : 0}</td>
        <td>${s?.n ? Math.round((100 * s.ok) / s.n) + '%' : '—'}</td>
        <td class="muted small">${fmtTime(s?.last)}</td>
        <td class="muted small">${esc(p.note)}</td>
        <td class="row-actions">
          <button type="button" class="btn small" data-pact="${p.active ? 'deactivate' : 'reactivate'}" data-pid="${esc(p.pilot_id)}">${p.active ? '停用' : '恢复'}</button>
          <button type="button" class="btn small" data-pact="reset_password" data-pid="${esc(p.pilot_id)}">重置密码</button>
        </td></tr>`;
    }).join('') : '<tr><td colspan="7" class="muted">还没有试点学生。在上面新建第一个账号。</td></tr>';
    const keep = $('p-filter').value;
    $('p-filter').innerHTML = '<option value="">全部学生</option>' + pilots.map((p) => `<option value="${esc(p.user_id)}">${esc(p.pilot_id)}</option>`).join('');
    $('p-filter').value = keep;
    $('p-status').textContent = `共 ${pilots.length} 个账号，${atts.length} 条作答`;
    showRecent();
  }
  async function showRecent() {
    let q = sb.from('pilot_attempts').select('user_id,question_id,source,selected_answer,is_correct,time_spent_seconds,vocabulary_lookup_count,created_at')
      .order('created_at', { ascending: false }).limit(50);
    if ($('p-filter').value) q = q.eq('user_id', $('p-filter').value);
    const { data, error } = await q;
    if (error) { $('p-recent').innerHTML = `<tr><td colspan="8" class="bad">读取失败：${esc(error.message)}</td></tr>`; return; }
    $('p-recent').innerHTML = data.length ? data.map((a) => `<tr>
      <td class="muted small">${fmtTime(a.created_at)}</td><td>${esc(pilotName(a.user_id))}</td><td>${esc(a.question_id)}</td>
      <td>${{ mock: '模考', review: '重做错题' }[a.source] || '练习'}</td><td>${esc(a.selected_answer ?? '—')}</td>
      <td>${a.is_correct ? '<span class="tag ok">对</span>' : a.selected_answer == null || String(a.selected_answer).trim() === '' ? '<span class="tag">未作答</span>' : '<span class="tag">错</span>'}</td>
      <td>${a.time_spent_seconds != null ? a.time_spent_seconds + ' 秒' : '—'}</td><td>${a.vocabulary_lookup_count ?? '—'}</td></tr>`).join('')
      : '<tr><td colspan="8" class="muted">还没有作答记录。</td></tr>';
  }
  $('go-pilots').addEventListener('click', showPilots);
  $('p-back').addEventListener('click', showList);
  $('p-refresh').addEventListener('click', showPilots);
  $('p-filter').addEventListener('change', showRecent);
  $('pf-gen').addEventListener('click', () => { $('pf-pass').value = genPass(); });
  $('p-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('pf-id').value.trim().toUpperCase(), pass = $('pf-pass').value, note = $('pf-note').value.trim();
    if (!/^P[0-9]{2,3}$/.test(id)) { $('pf-msg').textContent = '代号要像 P01 这样：P 加两到三位数字。'; return; }
    if (pass.length < 8) { $('pf-msg').textContent = '密码至少 8 位。'; return; }
    $('pf-msg').textContent = `正在新建 ${id}…`;
    try {
      await pilotCall({ action: 'create', pilot_id: id, password: pass, note });
      $('pf-msg').textContent = `已新建。请把登录信息交给学生（只显示这一次）：代号 ${id}，密码 ${pass}`;
      $('pf-id').value = ''; $('pf-pass').value = ''; $('pf-note').value = '';
      showPilots();
    } catch (err) { $('pf-msg').textContent = '新建失败：' + err.message; }
  });
  $('p-body').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pact]'); if (!b) return;
    const action = b.dataset.pact, id = b.dataset.pid;
    let password;
    if (action === 'reset_password') {
      password = prompt(`给 ${id} 设一个新密码（至少 8 位）：`, genPass());
      if (password == null) return;
      if (password.length < 8) { $('p-status').textContent = '密码至少 8 位。'; return; }
    } else if (action === 'deactivate' && !confirm(`停用 ${id}？停用后不能登录，也不能再上传作答。已有的数据会保留，以后可以恢复。`)) return;
    b.disabled = true;
    try {
      await pilotCall({ action, pilot_id: id, password });
      if (action !== 'reset_password') await showPilots(); // 先刷新列表，再显示结果，免得被「共 N 个账号」盖掉
      $('p-status').textContent = action === 'reset_password' ? `${id} 的新密码：${password}` : `${id} 已${action === 'deactivate' ? '停用' : '恢复'}`;
    } catch (err) { $('p-status').textContent = '操作失败：' + err.message; }
    finally { b.disabled = false; }
  });
  const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  function downloadCsv(name, cols, rows) {
    const lines = [cols.join(',')].concat(rows.map((r) => cols.map((c) => csvCell(r[c])).join(',')));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }); // 带 BOM，Excel 打开中文不乱码
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${name}-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function ensurePilots() { if (!pilots.length) { const { data } = await sb.from('pilot_students').select('user_id,pilot_id'); pilots = data || []; } }
  const REPORT_COLS = ['id', 'pilot_id', 'question_id', 'attempt_id', 'reason', 'source', 'created_at', 'received_at'];
  // 作答表：reported_error_reason 一列按错因记录补上（对上 attempt_id 的最新一条；学生自报，不是诊断）
  $('p-export').addEventListener('click', async () => {
    $('p-status').textContent = '正在导出…';
    try {
      await ensurePilots();
      const rows = await allAttempts(PILOT_COLS.filter((c) => !['pilot_id', 'reported_error_reason'].includes(c)).concat('user_id').join(','));
      let reports = [];
      try { reports = await allAttempts('attempt_id,reason,created_at', 'pilot_error_reports'); } catch { /* 还没有错因表时照样导出作答 */ }
      const byAttempt = {};
      for (const r of reports) if (r.attempt_id) byAttempt[r.attempt_id] = r.reason; // 按时间顺序，后面的覆盖前面的
      downloadCsv('pilot-attempts', PILOT_COLS, rows.map((r) => ({ ...r, pilot_id: pilotName(r.user_id), reported_error_reason: byAttempt[r.id] ?? null })));
      $('p-status').textContent = `已导出 ${rows.length} 条作答（不含学生账号的内部编号）`;
    } catch (err) { $('p-status').textContent = '导出失败：' + err.message; }
  });
  // 错因记录：每次选、改选、取消都是一行，可以看学生改过几次
  $('p-export-reasons').addEventListener('click', async () => {
    $('p-status').textContent = '正在导出…';
    try {
      await ensurePilots();
      const rows = await allAttempts(REPORT_COLS.filter((c) => c !== 'pilot_id').concat('user_id').join(','), 'pilot_error_reports');
      downloadCsv('pilot-error-reports', REPORT_COLS, rows.map((r) => ({ ...r, pilot_id: pilotName(r.user_id) })));
      $('p-status').textContent = `已导出 ${rows.length} 条错因记录`;
    } catch (err) { $('p-status').textContent = '导出失败：' + (/relation|does not exist|schema cache/i.test(err.message) ? NO_PILOT_TABLE : err.message); }
  });

  sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') boot(); });
  boot();
})();
