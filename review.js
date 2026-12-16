// 错题本：概览、两个来源（练习错题 / 我上传的题）、筛选列表、五步复盘。
// 规范：
//   - 错因是学生自己的判断，只用来推荐下一步，不下能力结论；不按语言偏好或查词次数猜错因。
//   - 「已复盘」不等于「已掌握」。练习错题只有在复盘后独立重做对、并且同一技能另做对一道新题，才算已掌握。
//   - SAT 原题和选项始终是英文；界面、解析、单词释义跟学习偏好走。
// 数据（都在浏览器 localStorage）：
//   sat-reasons-v1       { 题目id: { reason, at } }   学生自报的错因（试点学生同步到 pilot_error_reports）
//   sat-review-v1        { 题目id: { status: 'reviewed'|'needs', at, due? } }  复盘状态（只在这个浏览器）
//   sat-word-sources-v1  [{ word, qid, at, created, sentence? }]  「单词 ↔ 来源题目」关联和原句
//   sat-mymistakes-v1    上传的题（uploads.js）；复盘字段 status、reason、reviewedAt、due 也存在每一项里
// 错因的值和试点数据库 pilot_error_reports.reason 一致（time_pressure 需要 setup.sql 第 11 部分）。
// 自动分类：一级 英语（阅读和写作）/ 数学，二级 SAT 考点（domain）。题目自带 domain 就直接用，
// 没有的（比如学生上传的错题）用 classify.js 按题干猜，并标「自动」。
(() => {
  const $ = (id) => document.getElementById(id);
  const t = (s, v) => (window.I18N ? I18N.t(s, v) : s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  const DAY = 86400000;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  const REASONS = [
    { key: 'english_comprehension', label: '没读懂英文' },
    { key: 'knowledge_gap', label: '不会这个知识点' },
    { key: 'reasoning_mistake', label: '粗心' },
    { key: 'time_pressure', label: '时间不够' },
  ];
  const LEGACY = { other_unsure: '说不清' }; // 以前的选项：旧记录照常显示，不再提供
  const reasonLabel = (k) => t(REASONS.find((r) => r.key === k)?.label || LEGACY[k] || '');
  const SECTION = { reading_writing: '英语', math: '数学' };
  const DOMAINS = {
    reading_writing: { information_and_ideas: '信息与观点', craft_and_structure: '写作手法与结构', expression_of_ideas: '观点表达', standard_english_conventions: '标准英语规范' },
    math: { algebra: '代数', advanced_math: '高级数学', problem_solving_data_analysis: '问题解决与数据分析', geometry_trigonometry: '几何与三角' },
  };
  const DIFF = { easy: '简单', medium: '中等', hard: '困难' };
  const PACE = { reading_writing: 71, math: 95 }; // 正式考试平均每题秒数：阅读和写作 64 分钟 54 题，数学 70 分钟 44 题
  const domainName = (d) => { for (const sec of Object.values(DOMAINS)) if (sec[d]) return t(sec[d]); return ''; };
  function skillNameOf(code) {
    const sk = (window.SAT_SKILLS || []).find((x) => x.code === code);
    return sk ? t(sk.name) : '';
  }

  // 一道题属于哪一类：{ section, domain, skill, auto }
  function catOf(q) {
    let section = q.section || '', domain = q.domain || '', skill = q.skill || '', auto = false;
    if (!domain && window.SATClassify) {
      if (!section) {
        const rw = SATClassify.classify(q, 'reading_writing');
        const body = `${q.passage || ''} ${q.question || ''}`;
        if (rw.domain && rw.conf === 'high') section = 'reading_writing';
        else if (/\$|[=<>≤≥^√]|\d\s*[a-z]\b|\b(solve|equation|function|graph)\b/i.test(body)) section = 'math';
      }
      if (section) {
        const c = SATClassify.classify(q, section);
        domain = c.domain || ''; skill = c.skill || ''; auto = !!domain;
      }
    }
    if (!section && domain) section = Object.keys(DOMAINS).find((k) => DOMAINS[k][domain]) || '';
    return { section, domain, skill, auto };
  }
  const catLabel = (c) => [t(SECTION[c.section] || ''), domainName(c.domain), skillNameOf(c.skill)].filter(Boolean).join(' · ');

  // 旧的两级胶囊筛选，留给别的页面用（错题本自己改用下拉菜单）
  function catFilter(box, items, state, { untagged = null, onChange } = {}) {
    const inSec = (x, sec) => sec === 'all' ? true : sec === 'untagged' ? untagged(x) : x.cat.section === sec;
    if (!['all', 'reading_writing', 'math', 'untagged'].includes(state.sec)) state.sec = 'all';
    const lv1 = [['all', '全部'], ['reading_writing', '英语'], ['math', '数学']];
    if (untagged) lv1.push(['untagged', '未标错因']);
    const pills = (level, opts, cur) => `<div class="pill-group" role="group" data-level="${level}">${opts.map(([k, l, n]) => `<button type="button" data-k="${k}" aria-pressed="${cur === k}">${esc(t(l))}<span class="n">${n}</span></button>`).join('')}</div>`;
    let html = pills(1, lv1.map(([k, l]) => [k, l, items.filter((x) => inSec(x, k)).length]), state.sec);
    const secItems = items.filter((x) => inSec(x, state.sec));
    if (state.sec === 'reading_writing' || state.sec === 'math') {
      const doms = Object.entries(DOMAINS[state.sec]).map(([k, l]) => [k, l, secItems.filter((x) => x.cat.domain === k).length]).filter(([, , n]) => n);
      if (!doms.some(([k]) => k === state.dom)) state.dom = '';
      html += pills(2, [['', '全部', secItems.length], ...doms], state.dom);
    } else state.dom = '';
    box.innerHTML = html;
    if (!box.dataset.bound) {
      box.dataset.bound = '1';
      box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-k]'); if (!b) return;
        if (b.closest('[data-level]').dataset.level === '1') { state.sec = b.dataset.k; state.dom = ''; } else state.dom = b.dataset.k;
        onChange();
      });
    }
    return secItems.filter((x) => !state.dom || x.cat.domain === state.dom);
  }
  window.MistakeCats = { catOf, catFilter, catLabel };

  // ---------- 状态 ----------
  const STATUS = {
    unreviewed: { label: '待复盘', cls: 'un' },
    reviewed: { label: '已复盘', cls: 'rv' },
    needs: { label: '需要再练', cls: 'np' },
    mastered: { label: '已掌握', cls: 'ms' },
  };
  const STATUS_ORDER = { needs: 0, unreviewed: 1, reviewed: 2, mastered: 3 };
  const reasons = () => read('sat-reasons-v1', {});
  const reviews = () => read('sat-review-v1', {});
  const links = () => read('sat-word-sources-v1', []);
  const wordsOf = (qid) => links().filter((l) => l.qid === qid);

  const ui = { tab: 'practice', status: 'all', sec: '', skill: '', q: '', sort: 'new', open: null };
  let practice = [];            // 练习和模考里做错过的题
  let loadState = 'loading';    // loading | ok | error
  let correctLog = [];          // 所有做对的作答 { id, key: [skill, domain], t }，用来做同技能迁移检查
  const explOpened = new Set(); // 这次打开过解析的题（步骤条第 3 步）

  // ---------- 练习错题：从作答记录整理 ----------
  function buildPractice(pool) {
    const answers = read('sat-answers-v1', []);
    const mocks = read('sat-mock-attempts-v1', []);
    const progress = read('sat-progress-v1', {});
    const att = new Map();
    const add = (id, r) => { if (!id) return; if (!att.has(id)) att.set(id, []); att.get(id).push(r); };
    // 空白作答（模考里没答的题）不算做错，不进错题本：口径在 stats.js
    const blank = (r) => (window.Stats ? Stats.blankRec(r, 'ans') : false);
    const seen = new Set(); // 有作答记录的题（含空白）：这些题不再看 sat-progress-v1
    for (const a of answers) { if (a.id) seen.add(a.id); if (!blank(a)) add(a.id, { t: a.t || 0, ok: !!a.ok, ans: a.ans, sec: a.sec }); }
    for (const m of mocks) for (const d of m.detail || []) { if (d.q?.id) seen.add(d.q.id); if (!blank(d)) add(d.q?.id, { t: d.at || m.at || 0, ok: !!d.ok, ans: d.ans, sec: d.time }); }
    correctLog = [];
    for (const [id, list] of att) {
      list.sort((a, b) => a.t - b.t);
      const q = pool.get(id);
      for (const r of list) if (r.ok) correctLog.push({ id, skill: q?.skill || '', domain: q?.domain || '', t: r.t });
    }
    const ids = new Set([...att].filter(([, l]) => l.some((r) => !r.ok)).map(([id]) => id));
    // 只有 sat-progress-v1、没有作答明细的老记录
    for (const [id, p] of Object.entries(progress)) if (p && p.lastCorrect === false && !seen.has(id)) ids.add(id);
    const out = [];
    for (const id of ids) {
      const q = pool.get(id);
      if (!q) continue;
      const list = att.get(id) || [];
      const wrongs = list.filter((r) => !r.ok);
      const lastWrong = wrongs[wrongs.length - 1] || null;
      // 最近一次非空白作答对不对；没有明细的老记录看 sat-progress-v1
      const lastOk = list.length ? !!list[list.length - 1].ok : progress[id]?.lastCorrect === true;
      const cat = catOf(q);
      out.push({
        kind: 'practice', id, q, cat, lastOk,
        lastWrongAt: lastWrong?.t || 0, mine: lastWrong?.ans != null ? String(lastWrong.ans) : null, sec: lastWrong?.sec ?? null,
        title: skillNameOf(q.skill) || domainName(q.domain) || q.id,
        date: lastWrong?.t || 0, diff: q.difficulty || '',
        hay: [skillNameOf(q.skill), domainName(q.domain), q.id, q.passage, q.question, ...(q.choices || []).map((c) => c.text)].join(' ').toLowerCase(),
      });
    }
    return out;
  }
  function uploadsItems() {
    return (window.Uploads ? Uploads.load() : []).map((m) => {
      const cat = m.cat || catOf({ passage: m.text, question: m.text, section: m.section });
      return {
        kind: 'upload', id: 'u:' + m.id, raw: m, cat, title: m.title || t('未命名错题'), date: m.created || 0, diff: '',
        hay: [m.title, m.text, m.note, catLabel(cat)].join(' ').toLowerCase(),
      };
    });
  }

  // 做对过同技能（没有技能就看同考点）的另一道题，而且是在 since 之后
  function transferOk(it, since) {
    const key = it.q.skill ? 'skill' : it.q.domain ? 'domain' : '';
    if (!key) return true;
    return correctLog.some((r) => r.id !== it.id && r[key] === it.q[key] && r.t > since);
  }
  function statusOf(it) {
    if (it.kind === 'upload') {
      const m = it.raw;
      if (m.status === 'mastered') return 'mastered';
      if (m.status === 'needs' || (m.status === 'reviewed' && m.due && m.due <= Date.now())) return 'needs';
      return m.status === 'reviewed' ? 'reviewed' : 'unreviewed';
    }
    const rv = reviews()[it.id];
    const fresh = rv && rv.at >= it.lastWrongAt; // 最近一次做错之后保存过复盘
    it.redoneOk = false;
    if (it.lastOk) {
      if (transferOk(it, Math.max(it.lastWrongAt, rv?.at || 0))) return 'mastered';
      it.redoneOk = true;
    }
    if (!rv) return 'unreviewed';
    if (!fresh && !it.lastOk) return 'needs'; // 复盘之后又做错了
    if (rv.status === 'needs' || (rv.due && rv.due <= Date.now() && !it.lastOk)) return 'needs';
    return 'reviewed';
  }

  const items = () => (ui.tab === 'practice' ? practice : uploadsItems()).map((it) => ({ ...it, status: statusOf(it) }));

  // ---------- 列表 ----------
  const fmtDate = (ms) => (ms ? new Date(ms).toLocaleDateString(window.I18N?.lang?.() === 'en' ? 'en-US' : 'zh-CN', { month: 'short', day: 'numeric' }) : '');
  const tag = (s) => `<span class="mr-tag s-${STATUS[s].cls}">${esc(t(STATUS[s].label))}</span>`;

  function filtered(all, { ignoreStatus = false } = {}) {
    const q = ui.q.trim().toLowerCase();
    return all.filter((it) =>
      (!ui.sec || it.cat.section === ui.sec) &&
      (!ui.skill || (ui.skill.startsWith('d:') ? it.cat.domain === ui.skill.slice(2) : it.cat.skill === ui.skill.slice(2))) &&
      (!q || q.split(/\s+/).every((w) => it.hay.includes(w))) &&
      (ignoreStatus || ui.status === 'all' || it.status === ui.status));
  }
  function sorted(list) {
    const by = { new: (a, b) => b.date - a.date, old: (a, b) => a.date - b.date, status: (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.date - a.date };
    return list.slice().sort(by[ui.sort] || by.new);
  }

  function renderOverview(all) {
    const n = (s) => all.filter((x) => x.status === s).length;
    $('ov-unreviewed').textContent = n('unreviewed');
    $('ov-reviewed').textContent = n('reviewed');
    $('ov-needs').textContent = n('needs');
    document.querySelectorAll('.mr-stat').forEach((b) => b.setAttribute('aria-pressed', String(ui.status === b.dataset.goto)));
  }
  function renderChips(all) {
    const base = filtered(all, { ignoreStatus: true });
    const count = (s) => (s === 'all' ? base.length : base.filter((x) => x.status === s).length);
    const opts = [['all', '全部'], ['unreviewed', '待复盘'], ['reviewed', '已复盘'], ['needs', '需要再练']];
    if (count('mastered') || ui.status === 'mastered') opts.push(['mastered', '已掌握']);
    $('mr-chips').innerHTML = opts.map(([k, l]) => `<button type="button" data-status="${k}" aria-pressed="${ui.status === k}">${esc(t(l))}<span class="n">${count(k)}</span></button>`).join('')
      + (ui.tab === 'practice' && !count('mastered') && ui.status !== 'mastered' ? `<span class="mr-chip-note">${esc(t('“已掌握”要等你复盘后独立做对，才会出现。'))}</span>` : '');
  }
  function renderSkillMenu(all) {
    const inSec = all.filter((x) => !ui.sec || x.cat.section === ui.sec);
    const groups = [];
    for (const [sec, doms] of Object.entries(DOMAINS)) {
      if (ui.sec && ui.sec !== sec) continue;
      for (const [d, dl] of Object.entries(doms)) {
        const inD = inSec.filter((x) => x.cat.domain === d);
        if (!inD.length) continue;
        const skills = [...new Set(inD.map((x) => x.cat.skill).filter(Boolean))];
        groups.push(`<optgroup label="${esc(t(dl))}"><option value="d:${d}">${esc(t('{d}（全部）', { d: t(dl) }))} · ${inD.length}</option>${skills.map((s) => `<option value="s:${s}">${esc(skillNameOf(s) || s)} · ${inD.filter((x) => x.cat.skill === s).length}</option>`).join('')}</optgroup>`);
      }
    }
    const sel = $('f-skill');
    sel.innerHTML = `<option value="">${esc(t('全部考点'))}</option>` + groups.join('');
    if (![...sel.options].some((o) => o.value === ui.skill)) ui.skill = '';
    sel.value = ui.skill;
  }
  // 列表里的一行摘要：去掉公式标记和下划线标记
  const plain = (s) => String(s || '').replace(/\\[()[\]]/g, '').replace(/\\(frac|sqrt|cdot|times|le|ge|pi|text)\b/g, (m, c) => ({ frac: '', sqrt: '√', cdot: '·', times: '×', le: '≤', ge: '≥', pi: 'π', text: '' }[c])).replace(/\}\{/g, '/').replace(/[{}]|__/g, '').replace(/\s+/g, ' ').trim();
  function rowHtml(it) {
    const meta = [t(SECTION[it.cat.section] || '') || t('未分类'), DIFF[it.diff] ? t(DIFF[it.diff]) : '', fmtDate(it.date)].filter(Boolean).join(' · ');
    const snip = it.kind === 'practice' ? (it.q.passage || it.q.question || '') : (it.raw.text || '');
    const sub = it.kind === 'practice' && it.redoneOk ? `<span class="mr-row-hint">${esc(t('重做对了，再做 1 道同技能新题确认'))}</span>` : '';
    return `<li><button type="button" class="mr-row" data-id="${esc(it.id)}" aria-current="${ui.open === it.id}">
      <span class="mr-row-main"><b>${esc(it.title)}</b><small>${esc(meta)}</small><span class="mr-snip" lang="en">${esc(plain(snip).slice(0, 110))}</span>${sub}</span>
      ${tag(it.status)}</button></li>`;
  }
  function emptyHtml(all) {
    if (all.length) return `<li class="mr-empty"><p>${esc(t('这个筛选下没有题。'))}</p><button type="button" class="btn small" data-clear>${esc(t('清除筛选'))}</button></li>`;
    if (ui.tab === 'practice') return `<li class="mr-empty"><b>${esc(t('还没有错题'))}</b><p>${esc(t('做一组练习，做错的题会自动出现在这里，你可以一步步复盘，弄清楚错在哪里。'))}</p><a class="btn primary small" href="section.html">${esc(t('去练习'))}</a></li>`;
    return `<li class="mr-empty"><b>${esc(t('还没有上传过错题'))}</b><p>${esc(t('把练习册、真题或模考里做错的题拍照或选 PDF 上传。识别出的文字你核对后才会保存。'))}</p></li>`;
  }

  function render() {
    const all = items();
    $('n-practice').textContent = practice.length || '';
    $('n-uploads').textContent = (window.Uploads ? Uploads.load().length : 0) || '';
    renderOverview(all);
    renderChips(all);
    renderSkillMenu(all);
    const list = $('mr-list');
    if (ui.tab === 'practice' && loadState === 'loading') {
      list.setAttribute('aria-busy', 'true');
      list.innerHTML = Array.from({ length: 4 }, () => '<li class="mr-skel" aria-hidden="true"><i></i><i></i></li>').join('');
      return;
    }
    list.setAttribute('aria-busy', 'false');
    if (ui.tab === 'practice' && loadState === 'error') {
      list.innerHTML = `<li class="mr-empty"><b>${esc(t('题库没有加载出来'))}</b><p>${esc(t('可能是网络问题。你的作答记录还在，重新加载就好。'))}</p><button type="button" class="btn small" data-retry>${esc(t('重新加载'))}</button></li>`;
      renderPane(null);
      return;
    }
    const shown = sorted(filtered(all));
    list.innerHTML = shown.length ? shown.map(rowHtml).join('') : emptyHtml(all);
    // 宽屏：没选题时默认打开第一道，右边不留空
    if (wide() && (!ui.open || !all.some((x) => x.id === ui.open)) && shown.length) ui.open = shown[0].id;
    if (ui.open && !all.some((x) => x.id === ui.open)) ui.open = null;
    list.querySelectorAll('.mr-row').forEach((b) => b.setAttribute('aria-current', String(b.dataset.id === ui.open)));
    renderPane(all.find((x) => x.id === ui.open) || null);
  }

  // ---------- 复盘面板 ----------
  const wide = () => matchMedia('(min-width: 1024px)').matches;
  function tokens(text, qid) {
    const saved = new Set(wordsOf(qid).map((l) => l.word));
    return String(text ?? '').split(/(\$[^$]*\$)/).map((part) => {
      if (part.startsWith('$')) return esc(part);
      return esc(part).replace(/[A-Za-z][A-Za-z'’-]*[A-Za-z]/g, (w) => {
        const key = w.toLowerCase().replace(/’/g, "'");
        return `<span class="wtok${saved.has(key) ? ' saved' : ''}" data-w="${key}">${w}</span>`;
      });
    }).join('').replace(/(?<!_)__([^_\n][^_]*?)__(?!_)/g, '<u>$1</u>'); // 题目里 __文字__ 是下划线
  }

  function reasonOf(it) { return it.kind === 'upload' ? it.raw.reason || null : reasons()[it.id]?.reason || null; }
  const qkey = (it) => (it.kind === 'upload' ? 'upload:' + it.raw.id : it.id);
  function savedAt(it) {
    if (it.kind === 'upload') return it.raw.reviewedAt || 0;
    const rv = reviews()[it.id];
    return rv && rv.at >= it.lastWrongAt ? rv.at : 0;
  }

  function originalHtml(it) {
    if (it.kind === 'upload') {
      const m = it.raw;
      const ans = [m.myAnswer ? `<span class="mr-ans bad"><em>${esc(t('你的答案'))}</em> ${esc(m.myAnswer)}</span>` : '', m.correctAnswer ? `<span class="mr-ans ok"><em>${esc(t('正确答案'))}</em> ${esc(m.correctAnswer)}</span>` : ''].join('');
      return `<div class="mr-utext" lang="en">${tokens(m.text, qkey(it))}</div>${ans ? `<p class="mr-anss">${ans}</p>` : ''}${m.note ? `<p class="mnote" data-no-i18n>${esc(m.note)}</p>` : ''}`;
    }
    const q = it.q, mine = it.mine;
    const choices = (q.choices || []).map((c) => {
      const right = c.label === q.answer, picked = mine === c.label;
      return `<li class="${right ? 'right' : picked ? 'wrong' : ''}"><b>${esc(c.label)}</b><span>${tokens(c.text, q.id)}</span>${right ? `<span class="who">${esc(t('正确答案'))}</span>` : picked ? `<span class="who">${esc(t('你的答案'))}</span>` : ''}</li>`;
    }).join('');
    const spr = !q.choices?.length ? `<p class="mr-anss"><span class="mr-ans ok"><em>${esc(t('正确答案'))}</em> ${esc(q.answer)}</span>${mine ? `<span class="mr-ans bad"><em>${esc(t('你的答案'))}</em> ${esc(mine)}</span>` : ''}</p>` : '';
    const fig = q.figure ? `<figure class="qfig"><img src="${esc(q.figure)}" alt="${esc(q.figure_alt || 'Figure')}" loading="lazy"></figure>` : '';
    const noMine = q.choices?.length && !mine ? `<p class="mr-fine">${esc(t('没有找到你当时选的答案（可能是没作答）。'))}</p>` : '';
    return `${fig}${q.passage ? `<p class="passage${/most nearly mean/i.test(q.question || '') ? ' wic' : ''}" lang="en">${tokens(q.passage, q.id)}</p>` : ''}
      <p class="question" lang="en">${tokens(q.question, q.id)}</p>
      ${choices ? `<ol class="rv-choices" lang="en">${choices}</ol>` : spr}${noMine}`;
  }

  function explainHtml(it, r) {
    if (it.kind === 'upload') {
      return it.raw.note ? `<p>${esc(t('上传的题没有标准解析。上面是你写的备注；可以在“编辑”里补充正确思路。'))}</p>` : `<p>${esc(t('上传的题没有标准解析。弄懂以后，可以在“编辑”里写下正确思路，下次复习时就能看到。'))}</p>`;
    }
    const q = it.q;
    if (!(q.explanation || q.explanation_en)) return `<p>${esc(t('这道题暂时没有解析。'))}</p>`;
    const first = r === 'english_comprehension' && q.explanation_en ? 'en' : undefined;
    const tip = r === 'english_comprehension' ? `<p class="mr-fine">${esc(t('先用英文解析再读一遍原文；还不清楚再切到中文。目标是慢慢能独立读懂。'))}</p>` : '';
    const body = window.Prefs ? Prefs.explain(q, { source: 'mistakes', lang: first }) : `<p>${esc(q.explanation)}</p>`;
    return `${tip}<details class="rv-expl mr-expl"${explOpened.has(it.id) ? ' open' : ''}><summary>${esc(t('看正确思路'))}</summary>${body}</details>`;
  }

  function nextHtml(it, r) {
    if (!r) return '';
    const sec = it.cat.section;
    const redo = it.kind === 'practice' ? `<a class="btn primary small" href="practice.html#q-${encodeURIComponent(it.id)}">${esc(t('重做这道题'))}</a>` : '';
    const skill = it.cat.skill ? `practice.html#skill-${it.cat.skill.replace(/_/g, '-')}` : it.cat.domain ? `practice.html#${it.cat.domain.replace(/_/g, '-')}` : sec === 'math' ? 'practice.html#math' : 'practice.html#reading-writing';
    const skillName = skillNameOf(it.cat.skill) || domainName(it.cat.domain);
    if (r === 'english_comprehension') {
      const saved = wordsOf(qkey(it));
      return `<h3>${esc(t('下一步：存下生词'))}</h3>
        <p>${esc(t('点上面原题里不认识的词，会连同原句一起存进单词本。再点一次可以取消。'))}</p>
        ${saved.length ? `<ul class="mr-words">${saved.map((l) => `<li><span><b lang="en">${esc(l.word)}</b>${l.sentence ? `<i lang="en">${esc(l.sentence)}</i>` : ''}</span><button type="button" data-unsave="${esc(l.word)}" aria-label="${esc(t('从这道题移除 {w}', { w: l.word }))}">×</button></li>`).join('')}</ul>` : `<p class="mr-fine">${esc(t('还没有存词。'))}</p>`}
        <div class="row-actions">${redo}<a class="btn small" href="vocab.html#mine">${esc(t('去单词本'))}</a></div>`;
    }
    if (r === 'knowledge_gap') {
      return `<h3>${esc(t('下一步：练同一技能'))}</h3>
        <p>${esc(skillName ? t('先看懂上面的正确思路，再做几道「{s}」的新题。', { s: skillName }) : t('先看懂上面的正确思路，再做几道同类的新题。'))}</p>
        <div class="row-actions"><a class="btn primary small" href="${skill}">${esc(t('练同技能的题'))}</a>${it.kind === 'practice' ? `<a class="btn small" href="practice.html#q-${encodeURIComponent(it.id)}">${esc(t('重做这道题'))}</a>` : ''}</div>`;
    }
    if (r === 'reasoning_mistake') {
      return `<h3>${esc(t('下一步：过几天再做一次'))}</h3>
        <p>${esc(t('保存复盘后，这道题 3 天后会回到“需要再练”，到时候不看解析重做一遍。'))}</p>
        <p class="mr-fine">${esc(t('做题时圈出题目真正问的是什么，交卷前回头核对一遍。'))}</p>
        ${redo ? `<div class="row-actions">${redo.replace('btn primary small', 'btn small')}</div>` : ''}`;
    }
    if (r === 'time_pressure') {
      const pace = PACE[sec];
      const mineSec = it.kind === 'practice' && Number.isFinite(it.sec) ? Math.round(it.sec) : null;
      const facts = [mineSec != null ? t('你这道题用了 {s} 秒', { s: mineSec }) : '', pace ? t('正式考试平均每题约 {p} 秒', { p: pace }) : ''].filter(Boolean).join('，');
      return `<h3>${esc(t('下一步：练节奏'))}</h3>
        ${facts ? `<p>${esc(facts)}。</p>` : ''}
        <p>${esc(t('做一组计时练习，遇到卡住的题先标记跳过，最后再回来。'))}</p>
        <div class="row-actions"><a class="btn primary small" href="mock.html">${esc(t('做计时模考'))}</a><a class="btn small" href="${skill}">${esc(t('练同技能的题'))}</a></div>`;
    }
    return `<h3>${esc(t('下一步'))}</h3><p>${esc(t('对照正确思路再看一遍，想清楚卡在哪一步，再重做。'))}</p>${redo ? `<div class="row-actions">${redo}</div>` : ''}`;
  }

  function stepsHtml(it, r, st) {
    const done = [true, !!r, explOpened.has(it.id), !!r, !!savedAt(it) || st === 'mastered'];
    const names = ['看原题', '为什么错', '正确思路', '下一步', '保存'];
    return `<ol class="mr-steps" aria-label="${esc(t('复盘步骤'))}">${names.map((n, i) => `<li${done[i] ? ' class="d"' : ''}><a href="#st-${i + 1}" data-step="${i + 1}">${i + 1} ${esc(t(n))}<span class="sr-only">${esc(done[i] ? t('（已完成）') : '')}</span></a></li>`).join('')}</ol>`;
  }

  function saveBarHtml(it, st) {
    const at = savedAt(it);
    const note = st === 'mastered'
      ? (it.kind === 'upload' ? t('你自己确认已经会做了。') : t('复盘后独立重做对了，同技能的新题也做对了。'))
      : it.redoneOk ? t('重做对了。再做 1 道同技能的新题，才算已掌握。')
        : at ? t('{d} 保存过复盘。复盘不等于掌握，之后独立做对才算。', { d: fmtDate(at) })
          : t('复盘不等于掌握。之后独立做对，才算已掌握。');
    const self = it.kind === 'upload' && st !== 'mastered' ? `<button type="button" class="btn small" data-act="self">${esc(t('我现在会做了'))}</button>` : '';
    return `<footer class="mr-save" id="st-5"><p>${esc(note)}</p><div class="row-actions">
      ${self}<button type="button" class="btn small" data-act="needs">${esc(t('标为需要再练'))}</button>
      <button type="button" class="btn primary small" data-act="save">${esc(at ? t('更新复盘') : t('保存复盘'))}</button></div></footer>`;
  }

  function renderPane(it) {
    const pane = $('mr-pane');
    document.body.classList.toggle('mr-sheet-open', !!it && !wide());
    if (!it) { pane.hidden = true; pane.innerHTML = ''; return; }
    const r = reasonOf(it), st = it.status;
    const metaBits = [catLabel(it.cat) || t('未分类'), DIFF[it.diff] ? t(DIFF[it.diff]) : '', it.date ? (it.kind === 'practice' ? t('{d} 做错', { d: fmtDate(it.date) }) : t('{d} 上传', { d: fmtDate(it.date) })) : ''].filter(Boolean);
    const menu = it.kind === 'upload' ? `<div class="mr-more"><button type="button" class="mr-more-btn" data-pane-menu aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t('这道题的更多操作'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button>
      <div class="mr-menu" role="menu" hidden><button type="button" role="menuitem" data-act="edit">${esc(t('编辑'))}</button><button type="button" role="menuitem" data-act="word">${esc(t('导出为 Word'))}</button><button type="button" role="menuitem" class="danger" data-act="del">${esc(t('删除'))}</button></div></div>` : '';
    pane.hidden = false;
    pane.dataset.id = it.id;
    pane.innerHTML = `
      <div class="mr-pane-top">
        <button type="button" class="mr-back" data-act="close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>${esc(t('返回列表'))}</button>
        <div class="mr-pane-title"><h2>${esc(it.title)}</h2><p>${esc(metaBits.join(' · '))}${it.cat.auto ? ` <span class="mr-auto">${esc(t('自动分类'))}</span>` : ''}</p></div>
        ${tag(st)}${menu}
      </div>
      ${stepsHtml(it, r, st)}
      <section class="mr-step${r === 'english_comprehension' ? ' picking' : ''}" id="st-1" aria-labelledby="h-st-1"><h3 id="h-st-1">${esc(t('原题'))}</h3>${originalHtml(it)}</section>
      <section class="mr-step" id="st-2" aria-labelledby="h-st-2"><h3 id="h-st-2">${esc(t('你觉得为什么错？（可以不选）'))}</h3>
        <div class="pill-group mr-why" role="group" aria-labelledby="h-st-2">${REASONS.map((x) => `<button type="button" data-reason="${x.key}" aria-pressed="${r === x.key}">${esc(t(x.label))}</button>`).join('')}</div>
        ${r && LEGACY[r] ? `<p class="mr-fine">${esc(t('以前标记的错因：{x}。可以重新选一个。', { x: reasonLabel(r) }))}</p>` : ''}
        <p class="mr-fine">${esc(t('这是你自己的判断，只用来推荐下一步，不是诊断。再点一次可以取消。'))}</p></section>
      <section class="mr-step" id="st-3" aria-labelledby="h-st-3"><h3 id="h-st-3">${esc(t('正确思路'))}</h3>${explainHtml(it, r)}</section>
      ${r ? `<section class="mr-step mr-next" id="st-4" aria-live="polite">${nextHtml(it, r)}</section>` : `<section class="mr-step" id="st-4"><h3>${esc(t('下一步'))}</h3><p class="mr-fine">${esc(t('选了错因，这里会给出对应的建议。不选也可以直接保存复盘。'))}</p>${it.kind === 'practice' ? `<div class="row-actions"><a class="btn small" href="practice.html#q-${encodeURIComponent(it.id)}">${esc(t('重做这道题'))}</a></div>` : ''}</section>`}
      ${saveBarHtml(it, st)}`;
    window.ExamTools?.renderMath?.(pane);
    pane.querySelectorAll('details.mr-expl[open] .xl').forEach((el) => Prefs?.markShown?.(el.parentElement));
  }

  // ---------- 动作 ----------
  // 有全站的 UI.toast / UI.undo（ui.js）就用它，没有就用本页的提示条
  function toast(text, undo) {
    if (window.UI?.toast) { if (undo && UI.undo) UI.undo(text, () => undo()); else UI.toast(text); return; }
    const el = $('mr-toast');
    el.innerHTML = `<span>${esc(text)}</span>${undo ? `<button type="button">${esc(t('撤销'))}</button>` : ''}`;
    el.hidden = false;
    el.classList.remove('in'); void el.offsetWidth; el.classList.add('in');
    clearTimeout(toast.tm);
    toast.tm = setTimeout(() => { el.hidden = true; }, 5000);
    if (undo) el.querySelector('button').onclick = () => { undo(); el.hidden = true; };
  }

  // 再点一次已选的错因 = 取消（reason 为 null）
  function setReason(it, reason) {
    if (it.kind === 'upload') { patchUpload(it.raw.id, { reason: reason || null }); return; }
    const all = reasons();
    if (reason) all[it.id] = { reason, at: Date.now() }; else delete all[it.id];
    write('sat-reasons-v1', all);
    // 试点学生登录时上传自报错因（追加记录，不改作答）；没登录时什么都不做
    window.Pilot?.recordReason?.({ question_id: it.id, reason: reason || null });
  }
  function patchUpload(id, patch) {
    const list = Uploads.load();
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return null;
    const before = { ...list[i] };
    list[i] = { ...list[i], ...patch };
    Uploads.save(list);
    return before;
  }
  function saveReview(it, status) {
    const r = reasonOf(it);
    const due = status === 'reviewed' && r === 'reasoning_mistake' ? Date.now() + 3 * DAY : null;
    let undo;
    if (it.kind === 'upload') {
      const before = patchUpload(it.raw.id, { status, reviewedAt: Date.now(), due });
      undo = () => { if (before) { const list = Uploads.load(); const i = list.findIndex((x) => x.id === before.id); if (i >= 0) { list[i] = before; Uploads.save(list); } } render(); };
    } else {
      const all = reviews();
      const before = all[it.id];
      all[it.id] = { status, at: Date.now(), ...(due ? { due } : {}) };
      write('sat-review-v1', all);
      undo = () => { const a = reviews(); if (before) a[it.id] = before; else delete a[it.id]; write('sat-review-v1', a); render(); };
    }
    render();
    toast(status === 'mastered' ? t('已标为已掌握（自己确认）。') : status === 'needs' ? t('已标为需要再练。') : due ? t('已保存复盘。3 天后会提醒你重做。') : t('已保存复盘。'), undo);
  }

  // 存词：单词只在单词本里存一份；这里加一条「单词 ↔ 题目」关联，带上原句
  function sentenceOf(el, word) {
    const text = (el?.textContent || '').replace(/\s+/g, ' ').trim();
    const re = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    const hit = text.split(/(?<=[.!?])\s+/).find((s) => re.test(s)) || text;
    return hit.length > 300 ? hit.slice(0, 297) + '…' : hit;
  }
  // 先记下关联、马上画出高亮，再在后台查释义：查词典可能很慢（或断网），不能让点击卡在那里
  async function saveWord(word, qid, sentence) {
    const all = links();
    if (all.some((l) => l.word === word && l.qid === qid)) return false;
    const created = !!window.WordKit && !WordKit.has(word);
    all.push({ word, qid, at: Date.now(), created, ...(sentence ? { sentence } : {}) });
    write('sat-word-sources-v1', all);
    window.Pilot?.recordVocab?.({ action: 'link', word, question_id: qid, source: created ? 'mistakes:created' : 'mistakes' });
    if (created) {
      const hit = await WordKit.lookup(word).catch(() => null);
      // 查词期间学生又取消了，就不再加进单词本
      if (!links().some((l) => l.word === word && l.qid === qid) || WordKit.has(word)) return true;
      const base = hit && hit.word === word ? hit : { word, ...(hit ? { pos: hit.pos, en: hit.en, zh: hit.zh } : {}) };
      WordKit.add({ ...base, example: base.example || sentence || '' });
    }
    return true;
  }
  function unsaveWord(word, qid) {
    const all = links();
    const mine = all.find((l) => l.word === word && l.qid === qid);
    const rest = all.filter((l) => l !== mine);
    write('sat-word-sources-v1', rest);
    if (mine) window.Pilot?.recordVocab?.({ action: 'unlink', word, question_id: qid, source: 'mistakes' });
    // 这个词是从这道题存进单词本的，而且没有别的题再用到它，就一起从单词本里拿掉
    if (mine?.created && !rest.some((l) => l.word === word) && window.WordKit) WordKit.remove(word);
  }

  function current() { return items().find((x) => x.id === ui.open) || null; }
  let lastRow = null;
  function open(id, { focus = true } = {}) {
    if (id && id.startsWith('u:') && ui.tab !== 'uploads') showTab('uploads', { silent: true });
    ui.open = id;
    render();
    if (!id) return;
    if (!wide()) { $('mr-pane').scrollTop = 0; if (focus) $('mr-pane').focus({ preventScroll: true }); }
    else if (focus) $('mr-pane').focus({ preventScroll: true });
  }
  function closePane() {
    ui.open = null;
    render();
    const row = lastRow && document.querySelector(`.mr-row[data-id="${CSS.escape(lastRow)}"]`);
    row?.focus();
  }

  $('mr-list').addEventListener('click', (e) => {
    if (e.target.closest('[data-clear]')) { ui.status = 'all'; ui.sec = ''; ui.skill = ''; ui.q = ''; $('f-q').value = ''; $('f-sec').value = ''; render(); return; }
    if (e.target.closest('[data-retry]')) { loadQuestions(); return; }
    const b = e.target.closest('.mr-row'); if (!b) return;
    lastRow = b.dataset.id;
    open(b.dataset.id);
  });
  // 上下方向键在列表里移动
  $('mr-list').addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const rows = [...document.querySelectorAll('.mr-row')];
    const i = rows.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
  });

  $('mr-pane').addEventListener('click', async (e) => {
    const it = current(); if (!it) return;
    const stepLink = e.target.closest('[data-step]');
    if (stepLink) { e.preventDefault(); $('st-' + stepLink.dataset.step)?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }); return; }
    const menuBtn = e.target.closest('[data-pane-menu]');
    if (menuBtn) { toggleMenu(menuBtn, menuBtn.nextElementSibling); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') { closePane(); return; }
    if (act === 'save') { saveReview(it, 'reviewed'); return; }
    if (act === 'needs') { saveReview(it, 'needs'); return; }
    if (act === 'self') { saveReview(it, 'mastered'); return; }
    if (act === 'edit') { closeMenus(); Uploads.openEditor(it.raw); return; }
    if (act === 'word') { closeMenus(); Uploads.exportWord([it.raw], it.raw.title); return; }
    // 单条删除不弹确认，删完给「撤销」（和全站的做法一致）
    if (act === 'del') {
      closeMenus();
      const list = Uploads.load();
      const i = list.findIndex((x) => x.id === it.raw.id);
      if (i < 0) return;
      const [gone] = list.splice(i, 1);
      Uploads.save(list);
      ui.open = null; render();
      $('mr-list').querySelector('.mr-row')?.focus();
      toast(t('已删除“{x}”。', { x: it.title }), () => { const l = Uploads.load(); l.splice(Math.min(i, l.length), 0, gone); Uploads.save(l); ui.open = it.id; render(); });
      return;
    }
    const rb = e.target.closest('[data-reason]');
    if (rb) {
      setReason(it, rb.getAttribute('aria-pressed') === 'true' ? null : rb.dataset.reason);
      render();
      document.querySelector(`#mr-pane [data-reason="${rb.dataset.reason}"]`)?.focus({ preventScroll: true });
      return;
    }
    const ub = e.target.closest('[data-unsave]');
    if (ub) { unsaveWord(ub.dataset.unsave, qkey(it)); render(); return; }
    const w = e.target.closest('.picking .wtok');
    if (w) {
      const word = w.dataset.w, qid = qkey(it);
      const redraw = (pop) => {
        const y = $('mr-pane').scrollTop, wy = window.scrollY;
        render();
        $('mr-pane').scrollTop = y; window.scrollTo(0, wy);
        // 刚存的词在原文里轻轻弹一下（类名不能叫 .pop：那是全站查词弹窗，会把单词变成底部浮层）
        if (pop && !reduced()) $('mr-pane').querySelectorAll(`.wtok[data-w="${CSS.escape(word)}"]`).forEach((x) => x.classList.add('wtok-pop'));
      };
      const sentence = sentenceOf(w.closest('.passage, .question, .rv-choices li, .mr-utext'), word);
      if (w.classList.contains('saved')) {
        unsaveWord(word, qid);
        redraw(false);
        toast(t('已从这道题移除 {w}', { w: word }), () => { saveWord(word, qid, sentence); redraw(true); });
        return;
      }
      const pending = saveWord(word, qid, sentence);
      redraw(true);
      toast(t('已加入单词本：{w}', { w: word }), () => { unsaveWord(word, qid); redraw(false); });
      await pending;
    }
  });
  $('mr-pane').addEventListener('toggle', (e) => {
    if (e.target.matches?.('details.mr-expl') && e.target.open) {
      const id = $('mr-pane').dataset.id;
      if (!explOpened.has(id)) { explOpened.add(id); $('mr-pane').querySelector('.mr-steps li:nth-child(3)')?.classList.add('d'); }
    }
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (document.querySelector('.mr-menu:not([hidden])')) { closeMenus(true); return; }
    if (ui.open && !wide()) closePane();
  });
  matchMedia('(min-width: 1024px)').addEventListener('change', () => render());

  // ---------- 菜单（⋯） ----------
  function closeMenus(refocus) {
    document.querySelectorAll('.mr-menu:not([hidden])').forEach((m) => {
      m.hidden = true;
      const b = m.previousElementSibling; b?.setAttribute('aria-expanded', 'false');
      if (refocus) b?.focus();
    });
  }
  function toggleMenu(btn, menu) {
    const opening = menu.hidden;
    closeMenus();
    if (!opening) return;
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    menu.querySelector('[role=menuitem]')?.focus();
  }
  document.addEventListener('click', (e) => { if (!e.target.closest('.mr-more')) closeMenus(); });
  document.addEventListener('keydown', (e) => {
    const m = e.target.closest?.('.mr-menu'); if (!m || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const its = [...m.querySelectorAll('[role=menuitem]')];
    its[(its.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : its.length - 1)) % its.length].focus();
  });
  function renderToolMenu() {
    $('more-menu-mr').innerHTML = ui.tab === 'practice'
      ? `<button type="button" role="menuitem" data-menu="export-site">${esc(t('把练习错题导出为 Word'))}</button>`
      : `<button type="button" role="menuitem" data-menu="export-all">${esc(t('全部导出为 Word'))}</button><button type="button" role="menuitem" data-menu="copy-all">${esc(t('复制全部文字'))}</button>`;
  }
  $('more-btn').addEventListener('click', () => toggleMenu($('more-btn'), $('more-menu-mr')));
  $('more-menu-mr').addEventListener('click', (e) => {
    const a = e.target.closest('[data-menu]')?.dataset.menu; if (!a) return;
    closeMenus(true);
    if (a === 'export-all') Uploads.exportAll();
    if (a === 'copy-all') Uploads.copyAll();
    if (a === 'export-site') exportSite();
  });
  function exportSite() {
    if (!practice.length) { $('export-msg').textContent = t('还没有练习错题。'); return; }
    const r = reasons();
    const list = sorted(filtered(items()));
    window.MistakeExport(list.map((it) => {
      const q = it.q;
      return {
        title: `${it.title} · ${q.id}`,
        section: q.section,
        text: [q.passage, q.question, ...(q.choices || []).map((c) => `${c.label}. ${c.text}`), '', `${t('正确答案')}：${q.answer}${it.mine ? `    ${t('你的答案')}：${it.mine}` : ''}`].filter((x) => x != null).join('\n'),
        note: [r[q.id] ? `${t('错因（自己标记）')}：${reasonLabel(r[q.id].reason)}` : '', `${t('复盘状态')}：${t(STATUS[it.status].label)}`, q.explanation].filter(Boolean).join('\n'),
      };
    }), t('练习错题'));
  }

  // ---------- 标签页和筛选 ----------
  function showTab(tab, { silent = false } = {}) {
    if (tab !== 'practice' && tab !== 'uploads') tab = 'practice';
    const changedTab = ui.tab !== tab;
    ui.tab = tab;
    document.querySelectorAll('.mr-tabs [role=tab]').forEach((b) => {
      const on = b.dataset.tab === tab;
      b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    });
    $('mr-panel').setAttribute('aria-labelledby', 'tab-' + tab);
    $('mr-upload').hidden = tab !== 'uploads';
    if (changedTab) { ui.open = null; ui.skill = ''; ui.status = 'all'; }
    renderToolMenu();
    $('export-msg').textContent = '';
    $('mr-toast').hidden = true;
    if (history.replaceState) history.replaceState(null, '', '#' + tab);
    if (!silent) render();
  }
  window.MistakeReview = { refresh: () => render(), showTab, open: (id) => open(id) };

  document.querySelector('.mr-tabs').addEventListener('click', (e) => { const b = e.target.closest('[role=tab]'); if (b) showTab(b.dataset.tab); });
  document.querySelector('.mr-tabs').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const next = ui.tab === 'practice' ? 'uploads' : 'practice';
    showTab(next); $('tab-' + next).focus();
  });
  $('mr-chips').addEventListener('click', (e) => { const b = e.target.closest('[data-status]'); if (!b) return; ui.status = b.dataset.status; ui.open = null; render(); });
  document.querySelector('.mr-ov').addEventListener('click', (e) => {
    const b = e.target.closest('[data-goto]'); if (!b) return;
    ui.status = ui.status === b.dataset.goto ? 'all' : b.dataset.goto; ui.open = null; render();
  });
  $('f-sec').addEventListener('change', (e) => { ui.sec = e.target.value; ui.skill = ''; ui.open = null; render(); });
  $('f-skill').addEventListener('change', (e) => { ui.skill = e.target.value; ui.open = null; render(); });
  $('f-sort').addEventListener('change', (e) => { ui.sort = e.target.value; render(); });
  let qt;
  $('f-q').addEventListener('input', (e) => { clearTimeout(qt); qt = setTimeout(() => { ui.q = e.target.value; ui.open = null; render(); }, 120); });

  // ---------- 加载 ----------
  // 错题来源：题库里的题 + 模考里的题（模考题不一定在题库里，题目内容从模考记录里取）
  function loadQuestions({ quiet = false } = {}) {
    if (!quiet) { loadState = 'loading'; render(); }
    fetch('questions.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((d) => {
      const pool = new Map((d.questions || []).map((q) => [q.id, q]));
      for (const a of read('sat-mock-attempts-v1', [])) for (const x of a.detail || []) if (x.q?.id && !pool.has(x.q.id)) pool.set(x.q.id, x.q);
      practice = buildPractice(pool);
      loadState = 'ok';
      render();
    }).catch(() => { loadState = 'error'; render(); });
  }

  // 旧链接：#review = 练习错题，#untagged = 练习错题里待复盘的
  const h = location.hash.slice(1);
  if (h === 'untagged') ui.status = 'unreviewed';
  showTab(h === 'uploads' ? 'uploads' : 'practice', { silent: true });
  loadQuestions();
  // 试点学生换设备：云端记录拉回本地后重新整理（不闪加载状态）
  addEventListener('sat:synced', () => loadQuestions({ quiet: loadState === 'ok' }));
})();
