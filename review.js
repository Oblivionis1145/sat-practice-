// 错题复盘：列出网站练习和模考里做错的题，让学生选错因（自我报告），再给出对应的下一步。
// 规范：错因只是学生自己的判断，只用来推荐下一步，界面上不据此下能力结论。
// 数据（都在浏览器 localStorage）：
//   sat-reasons-v1       { 题目id: { reason, at } }   学生自报的错因
//   sat-word-sources-v1  [{ word, qid, at, created }]  「单词 ↔ 来源题目」关联。单词本身只在单词本（sat-wordbook-v1）里存一份
// 错因的四个值和试点数据库 pilot_attempts.reported_error_reason 一致。
// 自动分类：一级 英语（阅读和写作）/ 数学，二级 SAT 考点（domain）。题目自带 domain 就直接用，
// 没有的（比如学生上传的 PDF 错题）用 classify.js 按题干猜，并标「自动」。上传错题的列表也用这里的分类和筛选（window.MistakeCats）。
(() => {
  const $ = (id) => document.getElementById(id);
  const t = (s, v) => (window.I18N ? I18N.t(s, v) : s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 存不下时忽略 */ } };

  const REASONS = [
    { key: 'english_comprehension', label: '英文没读懂' },
    { key: 'knowledge_gap', label: '知识点不会' },
    { key: 'reasoning_mistake', label: '推理或计算出错' },
    { key: 'other_unsure', label: '说不清' },
  ];
  const reasonLabel = (k) => t(REASONS.find((r) => r.key === k)?.label || '');
  const SECTION = { reading_writing: '英语', math: '数学' };
  const DOMAINS = {
    reading_writing: { information_and_ideas: '信息与观点', craft_and_structure: '写作手法与结构', expression_of_ideas: '观点表达', standard_english_conventions: '标准英语规范' },
    math: { algebra: '代数', advanced_math: '高级数学', problem_solving_data_analysis: '问题解决与数据分析', geometry_trigonometry: '几何与三角' },
  };
  const domainName = (d) => { for (const sec of Object.values(DOMAINS)) if (sec[d]) return t(sec[d]); return ''; };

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

  // 两级筛选：第一级科目（可选再加「未标错因」），第二级考点。items 里每项要有 .cat
  // state = { sec: 'all' | 'reading_writing' | 'math' | 'untagged', dom: '' }；返回筛选后的 items
  function catFilter(box, items, state, { untagged = null, onChange } = {}) {
    const inSec = (x, sec) => sec === 'all' ? true : sec === 'untagged' ? untagged(x) : x.cat.section === sec;
    if (!['all', 'reading_writing', 'math', 'untagged'].includes(state.sec)) state.sec = 'all';
    const lv1 = [['all', '全部'], ['reading_writing', '英语'], ['math', '数学']];
    if (untagged) lv1.push(['untagged', '未标错因']);
    const other = items.filter((x) => !x.cat.section).length;
    const pills = (level, opts, cur) => `<div class="pill-group" role="group" data-level="${level}" aria-label="${esc(t(level === 1 ? '按科目筛选' : '按考点筛选'))}">${opts.map(([k, l, n]) => `<button type="button" data-k="${k}" aria-pressed="${cur === k}">${esc(t(l))}<span class="n">${n}</span></button>`).join('')}</div>`;
    let html = pills(1, lv1.map(([k, l]) => [k, l, items.filter((x) => inSec(x, k)).length]), state.sec);
    const secItems = items.filter((x) => inSec(x, state.sec));
    if (state.sec === 'reading_writing' || state.sec === 'math') {
      const doms = Object.entries(DOMAINS[state.sec]).map(([k, l]) => [k, l, secItems.filter((x) => x.cat.domain === k).length]).filter(([, , n]) => n);
      const none = secItems.filter((x) => !x.cat.domain).length;
      if (none) doms.push(['none', '未分类', none]);
      if (!doms.some(([k]) => k === state.dom)) state.dom = '';
      html += pills(2, [['', '全部', secItems.length], ...doms], state.dom);
    } else state.dom = '';
    if (other && state.sec === 'all') html += `<p class="hint">${esc(t('{n} 道没认出科目，可以在“查看和编辑”里选科目。', { n: other }))}</p>`;
    box.innerHTML = html;
    if (!box.dataset.bound) {
      box.dataset.bound = '1';
      box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-k]'); if (!b) return;
        if (b.closest('[data-level]').dataset.level === '1') { state.sec = b.dataset.k; state.dom = ''; } else state.dom = b.dataset.k;
        onChange();
      });
    }
    return secItems.filter((x) => !state.dom || (state.dom === 'none' ? !x.cat.domain : x.cat.domain === state.dom));
  }
  const catLabel = (c) => [t(SECTION[c.section] || ''), domainName(c.domain), skillNameOf(c.skill)].filter(Boolean).join(' · ');
  function skillNameOf(code) {
    const sk = (window.SAT_SKILLS || []).find((x) => x.code === code);
    return sk ? t(sk.name) : '';
  }
  window.MistakeCats = { catOf, catFilter, catLabel };

  let questions = [];      // 做错、还没重做对的题（每项带 .cat）
  const state = { sec: 'all', dom: '' };
  let openId = null;

  const reasons = () => read('sat-reasons-v1', {});
  const links = () => read('sat-word-sources-v1', []);
  const wordsOf = (qid) => links().filter((l) => l.qid === qid).map((l) => l.word);

  // 学生上次选的答案：先找练习记录，再找模考记录（都没有就不显示）
  function lastAnswer(id) {
    const log = read('sat-answers-v1', []);
    for (let i = log.length - 1; i >= 0; i--) if (log[i].id === id && log[i].ans != null) return String(log[i].ans);
    const mocks = read('sat-mock-attempts-v1', []);
    for (let i = mocks.length - 1; i >= 0; i--) {
      const d = (mocks[i].detail || []).find((x) => x.q?.id === id && x.ans != null);
      if (d) return String(d.ans);
    }
    return null;
  }

  // 把一段文字拆成可以点的单词（$…$ 里的数学式不拆）
  function tokens(text, qid) {
    const saved = new Set(wordsOf(qid));
    return String(text ?? '').split(/(\$[^$]*\$)/).map((part) => {
      if (part.startsWith('$')) return esc(part);
      return esc(part).replace(/[A-Za-z][A-Za-z'’-]*[A-Za-z]/g, (w) => {
        const key = w.toLowerCase().replace(/’/g, "'");
        return `<span class="wtok${saved.has(key) ? ' saved' : ''}" data-w="${key}">${w}</span>`;
      });
    }).join('').replace(/(?<!_)__([^_\n][^_]*?)__(?!_)/g, '<u>$1</u>'); // 题目里 __文字__ 是下划线
  }

  function renderFilter() {
    const r = reasons();
    const counts = REASONS.map((x) => [x, questions.filter((q) => r[q.id]?.reason === x.key).length]).filter(([, c]) => c);
    $('rv-dist').textContent = counts.length ? t('你标记的错因：') + counts.map(([x, c]) => `${t(x.label)} ${c}`).join(' · ') : '';
  }

  function nextStep(q, reason) {
    const skillLink = q.skill ? `practice.html#skill-${q.skill.replace(/_/g, '-')}` : 'practice.html#wrong';
    if (reason === 'english_comprehension') {
      const saved = wordsOf(q.id);
      return `<p>${esc(t('点一下上面文章、题目或选项里不认识的词，会存进单词本，并记下是从这道题来的。'))}</p>
        <div class="rv-saved">${saved.length ? saved.map((w) => `<span class="level-tag ok">${esc(w)} <button type="button" data-unsave="${esc(w)}" aria-label="${esc(t('从这道题移除 {w}', { w }))}">×</button></span>`).join('') : `<span class="muted">${esc(t('还没有存词。'))}</span>`}</div>
        <div class="row-actions"><a class="btn primary small" href="practice.html#wrong">${esc(t('重做错题'))}</a><a class="btn small" href="vocab.html">${esc(t('去单词本'))}</a></div>`;
    }
    if (reason === 'knowledge_gap') {
      return `<p>${esc(t('先看解析，再做几道同一技能的题。'))}</p>
        <div class="row-actions"><a class="btn primary small" href="${skillLink}">${esc(t('练同类题'))}</a></div>`;
    }
    if (reason === 'reasoning_mistake') {
      return `<p>${esc(t('隔一段时间再重做这道题，看看能不能一次做对。'))}</p>
        <div class="row-actions"><a class="btn primary small" href="practice.html#wrong">${esc(t('重做错题'))}</a></div>`;
    }
    return `<p>${esc(t('先看解析，想清楚卡在哪一步，再重做。'))}</p>
      <div class="row-actions"><a class="btn primary small" href="practice.html#wrong">${esc(t('重做错题'))}</a></div>`;
  }

  function body(q) {
    const r = reasons()[q.id]?.reason;
    const mine = lastAnswer(q.id);
    const choices = (q.choices || []).map((c) => {
      const right = c.label === q.answer, picked = mine === c.label;
      return `<li class="${right ? 'right' : picked ? 'wrong' : ''}"><b>${esc(c.label)}</b><span>${tokens(c.text, q.id)}</span>${right ? `<span class="who">${esc(t('正确答案'))}</span>` : picked ? `<span class="who">${esc(t('你的答案'))}</span>` : ''}</li>`;
    }).join('');
    const spr = !q.choices?.length ? `<p>${esc(t('正确答案'))}：<strong>${esc(q.answer)}</strong>${mine ? ` · ${esc(t('你的答案'))}：${esc(mine)}` : ''}</p>` : '';
    const fig = q.figure ? `<figure class="qfig"><img src="${esc(q.figure)}" alt="${esc(q.figure_alt || 'Figure')}" loading="lazy"></figure>` : '';
    return `<div class="rv-body${r === 'english_comprehension' ? ' picking' : ''}">
      ${fig}
      ${q.passage ? `<p class="passage">${tokens(q.passage, q.id)}</p>` : ''}
      <p class="question">${tokens(q.question, q.id)}</p>
      ${choices ? `<ol class="rv-choices">${choices}</ol>` : spr}
      ${q.explanation || q.explanation_en ? `<details class="rv-expl"><summary>${esc(t('看解析'))}</summary>${window.Prefs ? Prefs.explain(q, { source: 'mistakes' }) : `<p>${esc(q.explanation)}</p>`}</details>` : ''}
      <div class="rv-why">
        <h3>${esc(t('你觉得错在哪里？'))}</h3>
        <p>${esc(t('选一个最接近的。可以随时改，再点一次可以取消。'))}</p>
        <div class="pill-group" role="group" aria-label="${esc(t('错因'))}">${REASONS.map((x) => `<button type="button" data-reason="${x.key}" aria-pressed="${r === x.key}">${esc(t(x.label))}</button>`).join('')}</div>
      </div>
      ${r ? `<div class="rv-next">${nextStep(q, r)}</div>` : ''}
    </div>`;
  }

  function render() {
    const r = reasons();
    const list = catFilter($('rv-filter'), questions, state, { untagged: (q) => !r[q.id], onChange: render });
    renderFilter();
    $('site-count').textContent = questions.length ? t('{n} 道题待复盘', { n: questions.length }) : t('没有错题，继续保持。');
    if (!list.length) {
      $('rv-list').innerHTML = `<li class="empty">${esc(questions.length ? t('这个筛选下没有错题。') : t('还没有错题。去做一组练习，做错的题会出现在这里。'))}</li>`;
      return;
    }
    $('rv-list').innerHTML = list.map((q) => {
      const tag = r[q.id] ? `<span class="level-tag">${esc(t('已标：{x}', { x: reasonLabel(r[q.id].reason) }))}</span>` : `<span class="level-tag warn">${esc(t('未标错因'))}</span>`;
      const meta = catLabel(q.cat);
      const auto = q.cat.auto ? ` <span class="level-tag none">${esc(t('自动分类'))}</span>` : '';
      const open = openId === q.id;
      return `<li class="mitem rv-item" data-id="${esc(q.id)}">
        <button type="button" class="rv-head" aria-expanded="${open}">
          <span class="meta-line"><span>${esc(meta || t('未分类'))}${auto}</span><small>${esc(q.id)}</small></span>${tag}
        </button>
        ${open ? body(q) : ''}
      </li>`;
    }).join('');
  }

  // 再点一次已选的错因 = 取消（reason 为 null）
  function setReason(qid, reason) {
    const all = reasons();
    if (reason) all[qid] = { reason, at: Date.now() }; else delete all[qid];
    write('sat-reasons-v1', all);
    // 试点学生登录时上传自报错因（追加记录，不改作答）；没登录时什么都不做
    window.Pilot?.recordReason?.({ question_id: qid, reason: reason || null });
  }

  // 存词：单词只在单词本里存一份；这里只加一条「单词 ↔ 题目」关联
  async function saveWord(word, qid) {
    const all = links();
    if (all.some((l) => l.word === word && l.qid === qid)) return;
    let created = false;
    if (window.WordKit && !WordKit.has(word)) {
      const hit = await WordKit.lookup(word).catch(() => null);
      WordKit.add(hit && hit.word === word ? hit : { word, ...(hit ? { pos: hit.pos, en: hit.en, zh: hit.zh } : {}) });
      created = true;
    }
    all.push({ word, qid, at: Date.now(), created });
    write('sat-word-sources-v1', all);
    window.Pilot?.recordVocab?.({ action: 'link', word, question_id: qid, source: created ? 'mistakes:created' : 'mistakes' });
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

  $('rv-list').addEventListener('click', async (e) => {
    const item = e.target.closest('.rv-item'); if (!item) return;
    const qid = item.dataset.id;
    if (e.target.closest('.rv-head')) { openId = openId === qid ? null : qid; render(); return; }
    const rb = e.target.closest('[data-reason]');
    if (rb) { setReason(qid, rb.getAttribute('aria-pressed') === 'true' ? null : rb.dataset.reason); render(); return; }
    const ub = e.target.closest('[data-unsave]');
    if (ub) { unsaveWord(ub.dataset.unsave, qid); render(); return; }
    const w = e.target.closest('.picking .wtok');
    if (w) {
      if (w.classList.contains('saved')) unsaveWord(w.dataset.w, qid);
      else await saveWord(w.dataset.w, qid);
      render();
    }
  });

  $('export-site').addEventListener('click', () => {
    if (!questions.length) { $('site-count').textContent = t('没有错题，继续保持。'); return; }
    if (!window.MistakeExport) return;
    const r = reasons();
    const items = questions.map((q) => ({
      title: q.id,
      section: q.section,
      text: [q.passage, q.question, ...(q.choices || []).map((c) => `${c.label}. ${c.text}`), '', `${t('正确答案')}：${q.answer}`].filter((x) => x != null).join('\n'),
      note: [r[q.id] ? `${t('错因（自己标记）')}：${reasonLabel(r[q.id].reason)}` : '', q.explanation].filter(Boolean).join('\n'),
    }));
    window.MistakeExport(items, t('网站练习的错题'));
  });

  // 错题来源：题库里的题 + 模考里的题（模考题不一定在题库里，题目内容从模考记录里取）
  const progress = read('sat-progress-v1', {});
  fetch('questions.json').then((r) => r.json()).then((d) => {
    const pool = new Map((d.questions || []).map((q) => [q.id, q]));
    for (const a of read('sat-mock-attempts-v1', [])) for (const x of a.detail || []) if (x.q?.id && !pool.has(x.q.id)) pool.set(x.q.id, x.q);
    questions = [...pool.values()].filter((q) => progress[q.id] && !progress[q.id].lastCorrect).map((q) => ({ ...q, cat: catOf(q) }));
    if (location.hash === '#untagged') state.sec = 'untagged';
    render();
  }).catch(() => { $('site-count').textContent = ''; $('rv-list').innerHTML = `<li class="empty">${esc(t('题库加载失败，请刷新页面再试。'))}</li>`; });
})();
