// 学习看板（dashboard.html：估分、今天的任务、最需要提高、学习观察）
// 和学习表现页（performance.html：考试倒计时、成绩折线图、题型正确率柱状图、技能详情、答题节奏、分析建议和考前计划）
// 数据都在浏览器 localStorage：
//   sat-dashboard-v1      { examDate, target, scores: [{ id, date, kind, rw, math, note }] }
//   sat-mock-attempts-v1  网站模考成绩（mock.js 写入）
//   sat-answers-v1        网站练习的每次作答（app.js 写入）
(() => {
  const $ = (id) => document.getElementById(id);
  const t = (s, v) => (window.I18N ? I18N.t(s, v) : s.replace(/\{(\w+)\}/g, (m, k) => v?.[k] ?? m));
  const en = () => window.I18N && I18N.lang() === 'en';
  const KEY = 'sat-dashboard-v1';
  const read = (k, f) => { try { return JSON.parse(localStorage.getItem(k)) ?? f; } catch { return f; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  const SVGNS = 'http://www.w3.org/2000/svg';
  // 两个页面共用这个文件：dashboard.html（#home，每天看的决策页）和 performance.html（#perf，详细数据）
  const on = (id, ev, fn) => $(id)?.addEventListener(ev, fn);
  const PERF = !!$('perf');
  const incDemo = () => !!$('inc-demo')?.checked;
  // 网站模考和诊断的估分没有校准过，默认不显示（supabase-config.js 的 SAT_FLAGS）。只显示答对题数和学生自己填的真实成绩
  const SHOW_EST = !!window.SAT_FLAGS?.showScoreEstimates;
  // 一次网站模考 / 诊断里某一科答对几道、一共几道（从逐题记录数，不用估分）
  const countOf = (a, k) => { const rs = (a.detail || []).filter((d) => d.sec === k); return rs.length ? { ok: rs.filter((d) => d.ok).length, n: rs.length } : null; };
  const countText = (a, k) => { const c = countOf(a, k); return c ? `${c.ok}/${c.n}` : '–'; };

  // ---------- 官方考试日期（College Board，2026-12 查询；2027 秋季以后为预计日期） ----------
  const OFFICIAL = [
    { d: '2026-12-05', reg: '2026-11-20' },
    { d: '2027-03-06', reg: '2027-02-19', late: '2027-02-23' },
    { d: '2027-05-01', reg: '2027-04-16', late: '2027-04-20' },
    { d: '2027-06-05', reg: '2027-05-21', late: '2027-05-25' },
    { d: '2027-08-28', est: true }, { d: '2027-09-18', est: true }, { d: '2027-10-09', est: true },
    { d: '2027-11-06', est: true }, { d: '2027-12-04', est: true },
    { d: '2028-03-04', est: true }, { d: '2028-05-06', est: true }, { d: '2028-06-03', est: true },
  ];

  // 考点：名称和在考试里的占比（College Board 公布的大约比例）
  const DOMAINS = [
    { code: 'information_and_ideas', short: '信息与观点', sec: 'reading_writing', name: '信息与观点', w: 0.26, qs: '12–14' },
    { code: 'craft_and_structure', short: '写作手法', sec: 'reading_writing', name: '写作手法与结构', w: 0.28, qs: '13–15' },
    { code: 'expression_of_ideas', short: '观点表达', sec: 'reading_writing', name: '观点表达', w: 0.20, qs: '8–12' },
    { code: 'standard_english_conventions', short: '英语规范', sec: 'reading_writing', name: '标准英语规范', w: 0.26, qs: '11–15' },
    { code: 'algebra', short: '代数', sec: 'math', name: '代数', w: 0.35, qs: '13–15' },
    { code: 'advanced_math', short: '高级数学', sec: 'math', name: '高级数学', w: 0.35, qs: '13–15' },
    { code: 'problem_solving_data_analysis', short: '数据分析', sec: 'math', name: '问题解决与数据分析', w: 0.15, qs: '5–7' },
    { code: 'geometry_trigonometry', short: '几何三角', sec: 'math', name: '几何与三角', w: 0.15, qs: '5–7' },
  ];
  // w：占这一科的比例，qs：每次考试大约几道题（College Board 公布的考试结构）
  const DOMAIN_LINK = (code) => 'practice.html#' + code.replace(/_/g, '-');
  const KIND_NAMES = { official: 'SAT 正式考试', bluebook: 'Bluebook 官方模考', psat: 'PSAT', other: '其他模考', site: '网站模考', diagnostic: '诊断测试' };

  // ---------- 日期工具（全部按本地日期算） ----------
  const p2 = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
  const daysBetween = (a, b) => Math.round((b - a) / 86400000);
  const fmtDate = (s, opts = { year: 'numeric', month: 'short', day: 'numeric' }) => parse(s).toLocaleDateString(en() ? 'en-US' : 'zh-CN', opts);
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

  let cfg = read(KEY, {});
  cfg.scores ||= [];
  // 考试日期、目标分、自己填的成绩：试点学生登录时同步到云端（pilot.js 的学习设置）
  const save = () => { const ok = write(KEY, cfg); window.Pilot?.touchSettings?.(); return ok; };

  // ---------- 倒计时 ----------
  const nextOfficial = () => OFFICIAL.find((o) => parse(o.d) >= today());
  function examInfo() {
    if (cfg.examDate && parse(cfg.examDate) >= today()) {
      const o = OFFICIAL.find((x) => x.d === cfg.examDate);
      return { date: cfg.examDate, custom: !o, o };
    }
    const o = nextOfficial();
    return o ? { date: o.d, custom: false, o, auto: true } : null;
  }
  const EXAM_HOUR = 8;
  const pad2 = (n) => String(n).padStart(2, '0');
  // 实时倒计时：root 里有 [data-u=d|h|m|s] 四个数字；按考试当天早上 8:00 开考倒数（College Board：7:45 入场，8:00 左右开考）
  function runClock(root, label, ex) {
    clearInterval(root._t); root._t = 0;
    const set = (u, v) => { const el = root.querySelector(`[data-u="${u}"]`); if (el.textContent !== v) el.textContent = v; };
    const paint = (ms) => {
      if (ms === null) { set('d', '–'); ['h', 'm', 's'].forEach((u) => set(u, '--')); return; }
      const sec = Math.floor(ms / 1000);
      set('d', String(Math.floor(sec / 86400)));
      set('h', pad2(Math.floor(sec / 3600) % 24));
      set('m', pad2(Math.floor(sec / 60) % 60));
      set('s', pad2(sec % 60));
    };
    if (!ex) { paint(null); label.textContent = t('距离考试'); return; }
    const p = parse(ex.date);
    const start = new Date(p.getFullYear(), p.getMonth(), p.getDate(), EXAM_HOUR);
    const tick = () => {
      const ms = start - Date.now();
      if (ms <= 0) { paint(0); label.textContent = t('今天考试，加油！'); clearInterval(root._t); return; }
      paint(ms);
      label.textContent = t('距离考试');
    };
    tick();
    if (start > Date.now()) root._t = setInterval(tick, 1000);
  }
  function renderCountdown() {
    const ex = examInfo();
    const sel = $('cd-official');
    sel.innerHTML = `<option value="">${t('选择官方考试日期…')}</option>` + OFFICIAL.filter((o) => parse(o.d) >= today())
      .map((o) => `<option value="${o.d}"${ex && ex.date === o.d ? ' selected' : ''}>${fmtDate(o.d)}${o.est ? ' ' + t('（预计）') : ''}</option>`).join('');
    $('cd-custom').value = ex?.custom ? ex.date : '';
    runClock($('cd-clock'), $('cd-label'), ex);
    if (!ex) { $('cd-date').textContent = t('还没有考试日期'); return; }
    $('cd-date').textContent = fmtDate(ex.date, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })
      + ' · ' + (ex.custom ? t('自定义日期') : ex.auto ? t('下一次官方考试') : t('官方考试')) + (ex.o?.est ? ' ' + t('（预计）') : '')
      + ' · ' + t('按早上 8:00 开考计算');
    let dl = '';
    if (ex.o?.reg) {
      const r = daysBetween(today(), parse(ex.o.reg));
      const l = ex.o.late ? daysBetween(today(), parse(ex.o.late)) : -1;
      if (r >= 0) dl = t('报名截止：{d}（还有 {n} 天）', { d: fmtDate(ex.o.reg), n: r });
      else if (l >= 0) dl = t('普通报名已截止，延迟报名截止：{d}', { d: fmtDate(ex.o.late) });
      else dl = t('这次考试的报名已经截止');
    } else if (ex.o?.est) dl = t('报名时间还没公布');
    $('cd-deadline').textContent = dl;
  }
  on('cd-official', 'change', (e) => { if (e.target.value) { cfg.examDate = e.target.value; save(); renderAll(); } });
  on('cd-custom', 'change', (e) => { if (e.target.value) { cfg.examDate = e.target.value; save(); renderAll(); } });
  on('cd-reset', 'click', () => { delete cfg.examDate; save(); renderAll(); });

  // ---------- 成绩数据 ----------
  function allScores() {
    const inc = incDemo();
    const mine = cfg.scores.map((s) => ({ ...s, total: s.rw + s.math, official: s.kind === 'official' || s.kind === 'psat' }));
    if (!SHOW_EST) return mine.sort((a, b) => a.date.localeCompare(b.date));
    const attempts = read('sat-mock-attempts-v1', []).filter((a) => a.scores && (inc || a.file !== 'demo.json'));
    const site = attempts.filter((a) => a.scores.reading_writing != null && a.scores.math != null)
      .map((a, i) => ({ id: 'site-' + a.at, date: ymd(new Date(a.at)), at: a.at, kind: a.diagnostic ? 'diagnostic' : 'site', note: a.title, rw: a.scores.reading_writing, math: a.scores.math, total: a.total, official: false, site: true, idx: i }));
    // 分科诊断（只有一科分数）：两科都做过时，用各自最近一次合成一个预测总分
    const lastDiag = (k) => attempts.filter((a) => a.diagnostic && a.total == null && a.scores[k] != null).pop();
    const dr = lastDiag('reading_writing'), dm = lastDiag('math');
    if (dr && dm) {
      const at = Math.max(dr.at, dm.at);
      site.push({ id: 'diag-' + at, date: ymd(new Date(at)), at, kind: 'diagnostic', note: t('两科诊断合计'), rw: dr.scores.reading_writing, math: dm.scores.math, total: dr.scores.reading_writing + dm.scores.math, official: false, site: true });
    }
    return [...mine, ...site].sort((a, b) => a.date.localeCompare(b.date) || (a.at || 0) - (b.at || 0));
  }

  // 题目作答记录：网站练习 + 网站模考
  function answerRecords() {
    const inc = incDemo();
    // 以前的练习记录没有存技能和难度，用题库补上
    const recs = read('sat-answers-v1', []).map((r) => ({ ...r, skill: r.skill || BANK[r.id]?.skill, diff: r.diff || BANK[r.id]?.difficulty, src: 'practice' }));
    read('sat-mock-attempts-v1', []).forEach((a) => {
      if (!inc && a.file === 'demo.json') return;
      (a.detail || []).forEach((d) => recs.push({ domain: d.q?.domain, skill: d.q?.skill, diff: d.q?.difficulty, ok: d.ok, t: a.at, src: 'mock', at: a.at, sec: d.time ?? null }));
    });
    return recs.filter((r) => r.domain).map((r) => ({ ...r, section: SEC_OF[r.domain] }));
  }
  const SEC_OF = Object.fromEntries(DOMAINS.map((d) => [d.code, d.sec]));
  let BANK = {};
  const SKILLS = window.SAT_SKILLS || [];

  // ---------- 等级：和目标分需要的水平比（参考 Leetify 的 5 档颜色） ----------
  // 每科目标 = 目标总分 ÷ 2；需要的能力分 ≈ (每科目标 − 200) ÷ 6，比如每科 700 分需要约 83
  const benchmark = () => Math.max(30, Math.min(95, Math.round(((cfg.target || 1400) / 2 - 200) / 6)));
  const LEVELS = [
    { k: 'great', min: 8, name: '优秀', icon: '★' },
    { k: 'good', min: 0, name: '达标', icon: '✓' },
    { k: 'avg', min: -10, name: '接近', icon: '–' },
    { k: 'sub', min: -20, name: '偏弱', icon: '!' },
    { k: 'poor', min: -Infinity, name: '很弱', icon: '!!' },
  ];
  // 先练哪个：能力分离目标差多少 × 题型占比。比如代数和几何差得一样多，代数题多（35% 对 15%），先练代数
  const priorityOf = (d, v) => (v && v.n >= 3 && v.ability != null ? Math.max(0, benchmark() - v.ability) * d.w : 0);
  function priorityList(acc) {
    return DOMAINS.filter((d) => priorityOf(d, acc[d.code]) > 0).sort((a, b) => priorityOf(b, acc[b.code]) - priorityOf(a, acc[a.code]));
  }
  const shareText = (d) => t('占{s} {p}%', { s: t(d.sec === 'math' ? '数学' : '阅读和写作'), p: Math.round(d.w * 100) });
  const levelOf = (v) => (!v || v.n < 3 || v.ability == null ? { k: 'none', name: '数据不够', icon: '?' } : LEVELS.find((l) => v.ability - benchmark() >= l.min));
  const chip = (lv) => `<span class="lvl lvl-${lv.k}"><i aria-hidden="true">${lv.icon}</i>${escH(t(lv.name))}</span>`;
  function statOf(rs) {
    const ok = rs.filter((r) => r.ok).length;
    const timed = rs.filter((r) => r.sec != null && r.sec > 0);
    return {
      n: rs.length, ok, pct: rs.length ? Math.round((ok / rs.length) * 100) : null, ability: abilityOf(rs),
      avgSec: timed.length ? Math.round(timed.reduce((a, r) => a + r.sec, 0) / timed.length) : null,
      hard: rs.filter((r) => r.diff === 'hard').length,
    };
  }

  // ---------- 技能详情 ----------
  // Khan Academy 的 Digital SAT 课程是免费的。每个技能的具体页面地址经常变，所以链接到站内搜索
  const KHAN = 'https://www.khanacademy.org/digital-sat';
  const khanLink = (k) => 'https://www.khanacademy.org/search?page_search_query=' + encodeURIComponent('SAT ' + ((window.I18N_EN && I18N_EN[k.name]) || k.name));

  let openDom = (location.hash.match(/^#dom-([a-z_]+)$/) || [])[1] || null;
  function renderSkills() {
    const recs = answerRecords();
    const B = benchmark();
    $('bench-note').textContent = cfg.target ? t('目标 {t} 分：每个题型的能力分要到 {b} 左右', { t: cfg.target, b: B }) : t('还没填目标分，先按 1400 分算：能力分要到 {b} 左右', { b: B });
    $('lvl-legend').innerHTML = LEVELS.map((l) => chip(l)).join(' ') + ' ' + chip({ k: 'none', name: '数据不够', icon: '?' });
    const prio = priorityList(accuracy(recs)).slice(0, 3);
    $('skills').innerHTML = ['reading_writing', 'math'].map((sec) => `<h3 class="h3">${escH(t(sec === 'math' ? '数学' : '阅读和写作'))}</h3>`
      + DOMAINS.filter((d) => d.sec === sec).sort((a, b) => b.w - a.w).map((d) => {
        const drs = recs.filter((r) => r.domain === d.code);
        const dv = statOf(drs), dl = levelOf(dv);
        const pi = prio.indexOf(d);
        const skills = SKILLS.filter((k) => k.domain === d.code);
        const untagged = drs.filter((r) => !r.skill || !skills.some((k) => k.code === r.skill)).length;
        // 默认都收起（手机上页面太长）；从看板「最需要提高」点进来的题型会展开
        return `<details class="dom" id="dom-${d.code}"${openDom === d.code ? ' open' : ''}>
          <summary><span class="dname">${escH(t(d.name))}</span>${chip(dl)}${pi >= 0 ? `<span class="prio">${escH(t('先练第 {n}', { n: pi + 1 }))}</span>` : ''}<span class="muted small dshare">${escH(shareText(d) + ' · ' + t('每次考试 {q} 题', { q: d.qs }))}</span><span class="muted small">${dv.n >= 3 ? escH(t('能力分 {a} / 需要 {b}', { a: dv.ability, b: B })) + ' · ' : ''}${escH(t('{n} 题', { n: dv.n }))}</span></summary>
          <ul class="skill-list">${skills.map((k) => {
            const v = statOf(drs.filter((r) => r.skill === k.code)), lv = levelOf(v);
            return `<li>
              <div class="sk-top"><b>${escH(t(k.name))}</b>${chip(lv)}<span class="muted small">${v.n ? escH(t('能力分 {a} · 正确率 {p}%', { a: v.ability, p: v.pct })) + ` (${v.ok}/${v.n})` + (v.avgSec != null ? ' · ' + escH(t('平均 {s}', { s: fmtSec(v.avgSec) })) : '') : escH(t('还没做过'))}</span>
                <span class="sk-go"><a href="practice.html#skill-${k.code.replace(/_/g, '-')}">${escH(t('练这个技能'))} →</a><a href="${khanLink(k)}" target="_blank" rel="noopener" title="${escH(t('在 Khan Academy 搜这个技能的免费课程'))}">Khan Academy ↗</a></span></div>
              <p class="sk-tip"><span>${escH(t('怎么提高：'))}</span>${escH(t(k.tip))}</p>
            </li>`;
          }).join('')}</ul>
          ${untagged ? `<p class="muted small">${escH(t('另有 {n} 道题没有标技能，只算进题型的能力分。', { n: untagged }))}</p>` : ''}
        </details>`;
      }).join('')).join('');
  }


  // 能力分：按题目难度加权（Rasch 模型）。难题做对加分多，简单题做错扣分多。
  // 题目难度：简单 -1、中等 0、难 +1。用 MAP 估计（先验 N(0,1)），题少时分数会往 50 收一点，不会因为做对 2 道就显示满分。
  // 能力分 = 答对一道中等难度题的把握，0–100。
  const DIFF_B = { easy: -1, medium: 0, hard: 1 };
  function abilityOf(rs) {
    if (!rs.length) return null;
    let th = 0;
    for (let k = 0; k < 30; k++) {
      let g = -th, h = -1;
      for (const r of rs) {
        const p = 1 / (1 + Math.exp(-(th - (DIFF_B[r.diff] ?? 0))));
        g += (r.ok ? 1 : 0) - p; h -= p * (1 - p);
      }
      const step = g / h; th -= step;
      if (Math.abs(step) < 1e-6) break;
    }
    return Math.round(100 / (1 + Math.exp(-th)));
  }
  function accuracy(recs) {
    const out = {};
    for (const d of DOMAINS) out[d.code] = statOf(recs.filter((r) => r.domain === d.code));
    return out;
  }

  // ---------- 答题节奏 ----------
  // 正式考试的平均节奏：阅读和写作 32 分钟 27 题 ≈ 71 秒；数学 35 分钟 22 题 ≈ 95 秒
  const PACE = { reading_writing: 1920 / 27, math: 2100 / 22 };
  const QUAD = [
    { k: 'fastok', name: '又快又对', cls: 'q1' },
    { k: 'slowok', name: '对了但慢', cls: 'q2' },
    { k: 'fastbad', name: '快但错了', cls: 'q3' },
    { k: 'slowbad', name: '慢而且错', cls: 'q4' },
  ];
  function paceStats(recs) {
    const out = {};
    for (const sec of ['reading_writing', 'math']) {
      const rs = recs.filter((r) => r.section === sec && r.sec != null && r.sec > 0);
      const c = { fastok: 0, slowok: 0, fastbad: 0, slowbad: 0 };
      rs.forEach((r) => { c[(r.sec <= PACE[sec] ? 'fast' : 'slow') + (r.ok ? 'ok' : 'bad')]++; });
      out[sec] = { n: rs.length, avg: rs.length ? Math.round(rs.reduce((a, r) => a + r.sec, 0) / rs.length) : null, pace: Math.round(PACE[sec]), ...c };
    }
    return out;
  }
  const fmtSec = (x) => (x == null ? '–' : x >= 60 ? `${Math.floor(x / 60)}:${p2(Math.round(x % 60))}` : t('{n} 秒', { n: x }));
  function renderPace() {
    const ps = paceStats(answerRecords());
    const box = $('pace');
    if (ps.reading_writing.n + ps.math.n === 0) {
      box.innerHTML = `<div class="empty">${escH(t('从现在开始，做题页和模考会记录每道题的用时。做几道题后，这里会显示你的答题节奏。'))}</div>`;
      $('pace-table').innerHTML = '';
      return ps;
    }
    box.innerHTML = '';
    ['reading_writing', 'math'].forEach((sec) => {
      const v = ps[sec];
      const row = document.createElement('div'); row.className = 'pace-row';
      const head = document.createElement('div'); head.className = 'pace-head';
      const modMin = v.avg != null ? Math.round((v.avg * (sec === 'math' ? 22 : 27)) / 60) : null;
      head.innerHTML = `<b>${escH(t(sec === 'math' ? '数学' : '阅读和写作'))}</b>`
        + (v.n ? `<span>${escH(t('平均每题 {a}，正式考试约 {p}', { a: fmtSec(v.avg), p: fmtSec(v.pace) }))}</span>`
          + `<span class="${modMin > (sec === 'math' ? 35 : 32) ? 'bad' : 'muted'}">${escH(t('按这个速度一个模块要 {m} 分钟（限时 {l} 分钟）', { m: modMin, l: sec === 'math' ? 35 : 32 }))}</span>`
          : `<span class="muted">${escH(t('还没有用时记录'))}</span>`);
      row.appendChild(head);
      if (v.n) {
        const bar = document.createElement('div'); bar.className = 'segbar';
        bar.setAttribute('role', 'img');
        bar.setAttribute('aria-label', QUAD.map((q) => `${t(q.name)} ${v[q.k]}`).join(', '));
        QUAD.forEach((q) => {
          if (!v[q.k]) return;
          const pct = Math.round((v[q.k] / v.n) * 100);
          const seg = document.createElement('div');
          seg.className = 'seg ' + q.cls; seg.style.flex = v[q.k];
          seg.tabIndex = 0;
          const lab = document.createElement('span'); lab.textContent = pct + '%';
          seg.appendChild(lab);
          const html = `<div class="tt-date">${escH(t(sec === 'math' ? '数学' : '阅读和写作'))}</div><div class="tt-row"><span class="key box ${q.cls}"></span><b>${pct}%</b> <span>${escH(t(q.name))}</span></div><div class="tt-sub">${escH(t('{n} 题', { n: v[q.k] }))}</div>`;
          seg.addEventListener('pointermove', (e) => showTip(html, e.clientX, e.clientY));
          seg.addEventListener('pointerleave', hideTip);
          seg.addEventListener('focus', () => { const r = seg.getBoundingClientRect(); showTip(html, r.left + 10, r.bottom); });
          seg.addEventListener('blur', hideTip);
          bar.appendChild(seg);
        });
        row.appendChild(bar);
      }
      box.appendChild(row);
    });
    // 放不下的标签不显示（数值在提示和表格里都有）
    requestAnimationFrame(() => box.querySelectorAll('.seg').forEach((sg) => { const l = sg.firstChild; l.hidden = l.scrollWidth + 12 > sg.clientWidth; }));
    $('pace-legend').innerHTML = QUAD.map((q) => `<span><i class="sw ${q.cls}"></i>${escH(t(q.name))}</span>`).join('');
    $('pace-table').innerHTML = `<thead><tr><th></th><th>${t('平均用时')}</th>${QUAD.map((q) => `<th>${escH(t(q.name))}</th>`).join('')}</tr></thead><tbody>`
      + ['reading_writing', 'math'].map((sec) => { const v = ps[sec]; return `<tr><td>${escH(t(sec === 'math' ? '数学' : '阅读和写作'))}</td><td>${fmtSec(v.avg)}</td>${QUAD.map((q) => `<td>${v[q.k]}${v.n ? ` (${Math.round((v[q.k] / v.n) * 100)}%)` : ''}</td>`).join('')}</tr>`; }).join('') + '</tbody>';
    return ps;
  }

  // ---------- 添加成绩 ----------
  const form = $('score-form');
  // 每科分数范围跟着考试类型变（PSAT 160–760，其余 200–800），都要是 10 的倍数
  const range = () => ($('sf-kind')?.value === 'psat' ? [160, 760] : [200, 800]);
  const scoreRule = () => { const [lo, hi] = range(); return t('{lo}–{hi}，10 的倍数', { lo, hi }); };
  const checkScore = (v) => {
    const [lo, hi] = range(), x = Number(v);
    return x >= lo && x <= hi && x % 10 === 0 ? '' : t('每科分数要在 {lo} 到 {hi} 之间，并且是 10 的倍数。', { lo, hi });
  };
  const scoreFields = form ? [
    UI.field($('sf-date'), { messages: { required: t('请选择考试日期。') } }),
    UI.field($('sf-kind')),
    UI.field($('sf-rw'), { help: scoreRule(), check: checkScore, messages: { range: '', step: '' } }),
    UI.field($('sf-math'), { help: scoreRule(), check: checkScore, messages: { range: '', step: '' } }),
    UI.field($('sf-note'), { label: t('备注'), optional: true }),
  ] : [];
  // 原生的 min/max/step 只是给键盘用，范围以 checkScore 为准
  ['sf-rw', 'sf-math'].forEach((id) => { const n = $(id); if (n) { n.removeAttribute('min'); n.removeAttribute('max'); n.removeAttribute('step'); } });
  on('sf-kind', 'change', () => { scoreFields[2].setHelp(scoreRule()); scoreFields[3].setHelp(scoreRule()); });
  on('add-score-btn', 'click', () => {
    form.hidden = !form.hidden;
    if (!form.hidden) { $('sf-date').value = ymd(today()); scoreFields.forEach((f) => f.reset()); $('sf-status').textContent = ''; $('sf-rw').focus(); }
  });
  on('sf-cancel', 'click', () => { form.hidden = true; form.reset(); scoreFields.forEach((f) => f.reset()); sfDrop?.clear(); });
  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const kind = $('sf-kind').value;
    if (!UI.validate(form)) return;
    const rw = Number($('sf-rw').value), math = Number($('sf-math').value);
    cfg.scores.push({ id: 's' + Date.now(), date: $('sf-date').value, kind, rw, math, note: $('sf-note').value.trim() });
    if (!save()) { cfg.scores.pop(); UI.toast(t('成绩没有保存：浏览器存储空间可能满了。'), { tone: 'error' }); return; }
    form.reset(); scoreFields.forEach((f) => f.reset()); sfDrop?.clear(); form.hidden = true; renderAll();
    UI.toast(t('成绩已保存。'));
  });

  // 上传成绩单 PDF：读出文字，找总分和两科分数，填进表格让学生核对
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  const sfPdf = $('sf-pdf');
  const sfDrop = sfPdf ? UI.dropzone(sfPdf.closest('label'), sfPdf, { onFile: (f, dz) => readScorePdf(f, dz) }) : null;
  async function readScorePdf(f, dz) {
    // 结果写在上传区下面的文件卡片里（dz.done / dz.fail），旧的 sf-status 只留给表单提示
    if (!window.pdfjsLib) { dz.fail(t('PDF 组件加载失败，请刷新页面再试。')); return; }
    try {
      dz.progress(t('正在读取 {f}…', { f: f.name }));
      const pdf = await pdfjsLib.getDocument({ data: await f.arrayBuffer() }).promise;
      let text = '';
      for (let i = 1; i <= Math.min(pdf.numPages, 4); i++) {
        const tc = await (await pdf.getPage(i)).getTextContent();
        text += tc.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join('') + '\n';
      }
      const r = parseReport(text);
      if (r.rw) $('sf-rw').value = r.rw;
      if (r.math) $('sf-math').value = r.math;
      if (r.date) $('sf-date').value = r.date;
      if (r.psat) $('sf-kind').value = 'psat';
      scoreFields.forEach((f) => f.sync());
      scoreFields[2].setHelp(scoreRule()); scoreFields[3].setHelp(scoreRule());
      if (r.rw && r.math) dz.done(t('读到了：阅读和写作 {rw}，数学 {m}{tot}。请核对后点「保存成绩」。', { rw: r.rw, m: r.math, tot: r.total ? t('，总分 {n}', { n: r.total }) : '' }));
      else dz.fail(t('没能从这个 PDF 里读到分数（可能是扫描图片），请手动填写。'));
    } catch { dz.fail(t('这个 PDF 读不了，请手动填写。')); }
  }
  function parseReport(text) {
    const s = text.replace(/\s+/g, ' ');
    const num = (re, lo, hi) => { const m = s.match(re); const n = m && Number(m[1]); return n >= lo && n <= hi && n % 10 === 0 ? n : null; };
    const out = {
      total: num(/total\s+score\D{0,40}?(\d{3,4})\b/i, 320, 1600),
      rw: num(/reading\s+and\s+writing(?:\s+section)?(?:\s+score)?\D{0,40}?(\d{3})\b/i, 160, 800),
      math: num(/\bmath(?:\s+section)?(?:\s+score)?\D{0,40}?(\d{3})\b/i, 160, 800),
      psat: /PSAT/i.test(s),
    };
    const dm = s.match(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(20\d\d)\b/i);
    if (dm) { const d = new Date(`${dm[1]} ${dm[2]}, ${dm[3]}`); if (!isNaN(d)) out.date = ymd(d); }
    if (out.total && out.rw && !out.math && out.total - out.rw >= 160) out.math = out.total - out.rw;
    if (out.total && out.math && !out.rw && out.total - out.math >= 160) out.rw = out.total - out.math;
    return out;
  }
  on('target', 'change', (e) => {
    const v = Number(e.target.value);
    if (v >= 400 && v <= 1600) cfg.target = Math.round(v / 10) * 10; else delete cfg.target;
    save(); renderAll();
  });
  on('inc-demo', 'change', renderAll);

  // ---------- 提示框 ----------
  const tip = $('ttip');
  function showTip(html, x, y) {
    tip.innerHTML = html; tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let left = x + 14, top = y + 14;
    if (left + r.width > innerWidth - 8) left = x - r.width - 14;
    if (top + r.height > innerHeight - 8) top = y - r.height - 14;
    tip.style.left = Math.max(8, left) + 'px'; tip.style.top = Math.max(8, top) + 'px';
  }
  const hideTip = () => (tip.hidden = true);
  const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const el = (tag, attrs = {}, parent) => { const n = document.createElementNS(SVGNS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); parent?.appendChild(n); return n; };
  const txt = (parent, x, y, s, attrs = {}) => { const n = el('text', { x, y, ...attrs }, parent); n.textContent = s; return n; };

  // ---------- 折线图 ----------
  // series: [{ name, cls, values: [number|null 对应 points 的每一项] }]
  function lineChart(box, points, series, { min, max, step }) {
    box.innerHTML = '';
    if (!points.length) {
      box.innerHTML = `<div class="empty">${escH(t('还没有成绩。点「添加成绩」填写以前的分数，或者去做一次模考。'))}</div>`;
      return;
    }
    const W = Math.max(280, box.clientWidth), H = 240;
    const m = { l: 44, r: series.length > 1 ? 58 : 20, t: 14, b: 30 };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': series.map((s) => s.name).join(', ') }, box);
    const xs = points.map((p) => parse(p.date).getTime() + (p.at ? (p.at % 86400000) / 1000 : 0));
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    const X = (v) => (x1 === x0 ? (m.l + W - m.r) / 2 : m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r));
    const Y = (v) => m.t + (1 - (v - min) / (max - min)) * (H - m.t - m.b);
    // 网格和坐标
    for (let v = min; v <= max; v += step) {
      el('line', { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), class: v === min ? 'axis' : 'grid' }, svg);
      txt(svg, m.l - 8, Y(v) + 4, String(v), { class: 'tick', 'text-anchor': 'end' });
    }
    // x 轴日期：最多 5 个
    const idxs = points.length <= 5 ? points.map((_, i) => i) : [0, Math.round((points.length - 1) / 4), Math.round((points.length - 1) / 2), Math.round(((points.length - 1) * 3) / 4), points.length - 1];
    let lastX = -999;
    [...new Set(idxs)].forEach((i) => {
      const x = X(xs[i]);
      if (x - lastX < 56) return; lastX = x;
      txt(svg, x, H - 8, fmtDate(points[i].date, { month: 'short', day: 'numeric' }), { class: 'tick', 'text-anchor': 'middle' });
    });
    // 线和点
    series.forEach((s) => {
      const pts = points.map((p, i) => (s.values[i] == null ? null : [X(xs[i]), Y(s.values[i])])).filter(Boolean);
      if (pts.length > 1) el('path', { d: 'M' + pts.map((q) => q.join(',')).join('L'), class: 'line ' + s.cls }, svg);
      points.forEach((p, i) => {
        if (s.values[i] == null) return;
        el('circle', { cx: X(xs[i]), cy: Y(s.values[i]), r: 4.5, class: `dot ${s.cls} ${p.official ? 'filled' : 'hollow'}` }, svg);
      });
      // 末端标注：多条线时写名字和最后的分数；一条线时只写最后的分数
      const lastI = points.length - 1 - [...s.values].reverse().findIndex((v) => v != null);
      if (lastI >= 0 && lastI < points.length) {
        const lx = X(xs[lastI]) + 9, ly = Y(s.values[lastI]) + 4;
        if (series.length > 1) txt(svg, Math.min(lx, W - m.r + 6), ly, `${s.short} ${s.values[lastI]}`, { class: 'endlab' });
        else txt(svg, X(xs[lastI]), Y(s.values[lastI]) - 10, String(s.values[lastI]), { class: 'endlab', 'text-anchor': xs.length > 1 ? 'end' : 'middle' });
      }
    });
    // 两条线末端标注太近时，只保留图例
    if (series.length > 1) {
      const labs = [...svg.querySelectorAll('.endlab')];
      if (labs.length === 2 && Math.abs(Number(labs[0].getAttribute('y')) - Number(labs[1].getAttribute('y'))) < 14) {
        const [a, b] = labs; const ya = Number(a.getAttribute('y')), yb = Number(b.getAttribute('y'));
        // 有空间就各往外移 7px，并画一条细引线
        const up = ya <= yb ? a : b, down = ya <= yb ? b : a;
        const mid = (ya + yb) / 2;
        up.setAttribute('y', mid - 7); down.setAttribute('y', mid + 9);
      }
    }
    // 十字准线 + 提示
    const cross = el('line', { y1: m.t, y2: H - m.b, class: 'cross', visibility: 'hidden' }, svg);
    const hit = el('rect', { x: 0, y: 0, width: W, height: H, fill: 'transparent', tabindex: 0, 'aria-label': t('成绩折线图，用左右方向键查看每一次成绩') }, svg);
    let cur = points.length - 1;
    const showAt = (i, cx, cy) => {
      cur = i;
      const x = X(xs[i]); cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible');
      const p = points[i];
      showTip(`<div class="tt-date">${escH(fmtDate(p.date))} · ${escH(t(KIND_NAMES[p.kind] || p.kind))}${p.note ? ' · ' + escH(p.note) : ''}</div>`
        + series.map((s) => (s.values[i] == null ? '' : `<div class="tt-row"><span class="key ${s.cls}"></span><b>${s.values[i]}</b> <span>${escH(s.name)}</span></div>`)).join(''), cx, cy);
    };
    hit.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect(); const mx = ((e.clientX - r.left) / r.width) * W;
      let best = 0; xs.forEach((v, i) => { if (Math.abs(X(v) - mx) < Math.abs(X(xs[best]) - mx)) best = i; });
      showAt(best, e.clientX, e.clientY);
    });
    hit.addEventListener('pointerleave', () => { hideTip(); cross.setAttribute('visibility', 'hidden'); });
    hit.addEventListener('focus', () => { const r = svg.getBoundingClientRect(); showAt(cur, r.left + X(xs[cur]), r.top + 20); });
    hit.addEventListener('blur', () => { hideTip(); cross.setAttribute('visibility', 'hidden'); });
    hit.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const i = Math.max(0, Math.min(points.length - 1, cur + (e.key === 'ArrowRight' ? 1 : -1)));
      const r = svg.getBoundingClientRect(); showAt(i, r.left + X(xs[i]) * (r.width / W), r.top + 20);
    });
  }

  // ---------- 柱状图（横向，两组对比） ----------
  function barChart(box, A, B, nameA, nameB) {
    box.innerHTML = '';
    const rows = DOMAINS.map((d) => ({ d, a: A[d.code], b: B[d.code] }));
    if (rows.every((r) => !r.a.n && !r.b.n)) {
      box.innerHTML = `<div class="empty">${escH(t('还没有做题记录。去练习或做一次模考后，这里会显示各题型的正确率。'))}</div>`;
      return;
    }
    const W = Math.max(300, box.clientWidth);
    const labelW = en() ? Math.min(230, Math.round(W * 0.42)) : Math.min(150, Math.round(W * 0.32));
    const barH = 10, gap = 2, rowH = barH * 2 + gap + 16, secH = 26;
    const H = 8 + secH * 2 + rowH * rows.length + 26;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': t('各题型正确率') }, box);
    const x0 = labelW + 8, x1 = W - 44;
    const X = (pct) => x0 + (pct / 100) * (x1 - x0);
    let y = 8;
    const gridTop = y;
    const bars = [];
    ['reading_writing', 'math'].forEach((sec) => {
      txt(svg, 0, y + 16, sec === 'math' ? t('数学') : t('阅读和写作'), { class: 'sechead' });
      y += secH;
      rows.filter((r) => r.d.sec === sec).forEach((r) => {
        const name = t(r.d.name);
        const lab = txt(svg, labelW, y + barH + 4, W < 600 ? t(r.d.short) : name, { class: 'rowlab', 'text-anchor': 'end' });
        lab.style.cursor = 'pointer';
        lab.addEventListener('click', () => (location.href = DOMAIN_LINK(r.d.code)));
        [['a', r.a, 'ser-a', nameA], ['b', r.b, 'ser-b', nameB]].forEach(([k, v, cls, nm], j) => {
          const by = y + j * (barH + gap);
          if (v.n < 3) {
            txt(svg, x0 + 4, by + barH - 1, v.n ? t('题太少') : '–', { class: 'na' });
          } else {
            const val = metric === 'ability' ? v.ability : v.pct;
            const w = Math.max(4, X(val) - x0);
            // 右端 4px 圆角，左端（基线）是直角
            el('path', { d: `M${x0},${by}h${w - 4}a4,4 0 0 1 4,4v${barH - 8}a4,4 0 0 1 -4,4h${-(w - 4)}z`, class: 'bar ' + cls }, svg);
            if (k === 'b') txt(svg, x0 + w + 6, by + barH - 1, metric === 'ability' ? String(val) : val + '%', { class: 'barval' });
          }
          const hit = el('rect', { x: x0, y: by - 1, width: x1 - x0, height: barH + 2, fill: 'transparent', tabindex: 0 }, svg);
          const html = `<div class="tt-date">${escH(name)}</div><div class="tt-row"><span class="key ${cls} box"></span><b>${v.n < 3 ? '–' : metric === 'ability' ? v.ability : v.pct + '%'}</b> <span>${escH(nm)}</span></div>`
            + `<div class="tt-sub">${escH(t('能力分 {a} · 正确率 {p}%', { a: v.ability ?? '–', p: v.pct ?? '–' }))}</div>`
            + `<div class="tt-sub">${escH(t('{ok} / {n} 题答对，其中难题 {h} 道', { ok: v.ok, n: v.n, h: v.hard }))}${v.avgSec != null ? ' · ' + escH(t('平均 {s}', { s: fmtSec(v.avgSec) })) : ''}</div>`;
          hit.addEventListener('pointermove', (e) => showTip(html, e.clientX, e.clientY));
          hit.addEventListener('pointerleave', hideTip);
          hit.addEventListener('focus', () => { const rr = hit.getBoundingClientRect(); showTip(html, rr.left + 40, rr.top); });
          hit.addEventListener('blur', hideTip);
          bars.push(hit);
        });
        y += rowH;
      });
    });
    // 刻度：0 50 100
    [0, 25, 50, 75, 100].forEach((v) => {
      el('line', { x1: X(v), x2: X(v), y1: gridTop + secH - 6, y2: y - 10, class: v === 0 ? 'axis' : 'grid' }, svg).parentNode.insertBefore(svg.lastChild, svg.firstChild);
      txt(svg, X(v), y + 8, metric === 'ability' ? String(v) : v + '%', { class: 'tick', 'text-anchor': 'middle' });
    });
    // 目标水平参考线（只在看能力分时显示）
    if (metric === 'ability') {
      const bx = X(benchmark());
      el('line', { x1: bx, x2: bx, y1: gridTop + secH - 10, y2: y - 10, class: 'bench' }, svg);
      txt(svg, bx, gridTop + secH - 14, t('目标 {b}', { b: benchmark() }), { class: 'benchlab', 'text-anchor': 'middle' });
    }
  }

  // ---------- 对比项 ----------
  function compareOptions() {
    const recs = answerRecords();
    const opts = [];
    const pr = recs.filter((r) => r.src === 'practice');
    const cut = Date.now() - 14 * 86400000;
    opts.push({ id: 'all', name: t('全部（练习 + 模考）'), recs });
    opts.push({ id: 'p-all', name: t('全部练习题'), recs: pr });
    opts.push({ id: 'p-14', name: t('最近 14 天的练习'), recs: pr.filter((r) => r.t >= cut) });
    opts.push({ id: 'p-old', name: t('14 天以前的练习'), recs: pr.filter((r) => r.t < cut) });
    const inc = incDemo();
    read('sat-mock-attempts-v1', []).filter((a) => inc || a.file !== 'demo.json').slice().reverse().forEach((a) => {
      opts.push({ id: 'm-' + a.at, name: t('模考：{n}', { n: `${a.title} · ${fmtDate(ymd(new Date(a.at)), { month: 'short', day: 'numeric' })}` }), recs: recs.filter((r) => r.src === 'mock' && r.at === a.at) });
    });
    return opts;
  }
  function defaultPair(opts) {
    const mocks = opts.filter((o) => o.id.startsWith('m-'));
    if (mocks.length >= 2) return [mocks[1].id, mocks[0].id];               // 上一次模考 vs 最近一次模考
    const has = (id) => opts.find((o) => o.id === id)?.recs.length;
    if (has('p-old') && has('p-14')) return ['p-old', 'p-14'];             // 以前 vs 最近 14 天
    if (mocks.length === 1 && has('p-all')) return ['p-all', mocks[0].id];  // 练习 vs 模考
    return ['p-all', 'all'];
  }
  let pair = null;
  let metric = 'ability'; // ability 能力分 / pct 正确率
  function renderBars() {
    const opts = compareOptions();
    if (!pair || !opts.some((o) => o.id === pair[0]) || !opts.some((o) => o.id === pair[1])) pair = defaultPair(opts);
    ['cmp-a', 'cmp-b'].forEach((id, k) => {
      $(id).innerHTML = opts.map((o) => `<option value="${o.id}"${o.id === pair[k] ? ' selected' : ''}>${escH(o.name)} (${o.recs.length})</option>`).join('');
    });
    const A = opts.find((o) => o.id === pair[0]), B = opts.find((o) => o.id === pair[1]);
    const accA = accuracy(A.recs), accB = accuracy(B.recs);
    $('lg-bars').innerHTML = `<span><i class="sw ser-a"></i>${escH(A.name)}</span><span><i class="sw ser-b"></i>${escH(B.name)}</span>`;
    barChart($('ch-bars'), accA, accB, A.name, B.name);
    const cell = (v) => (v.n ? `${escH(t('能力分 {a}', { a: v.ability }))} · ${v.pct}% (${v.ok}/${v.n})${v.avgSec != null ? ' · ' + escH(fmtSec(v.avgSec)) : ''}` : '–');
    $('bar-table').innerHTML = `<thead><tr><th>${escH(t('题型'))}</th><th>${escH(A.name)}</th><th>${escH(B.name)}</th></tr></thead><tbody>`
      + DOMAINS.map((d) => `<tr><td><a href="${DOMAIN_LINK(d.code)}">${escH(t(d.name))}</a></td><td>${cell(accA[d.code])}</td><td>${cell(accB[d.code])}</td></tr>`).join('') + '</tbody>';
  }
  on('metric', 'change', (e) => { metric = e.target.value; renderBars(); });
  on('cmp-a', 'change', (e) => { pair[0] = e.target.value; renderBars(); });
  on('cmp-b', 'change', (e) => { pair[1] = e.target.value; renderBars(); });

  // ---------- 模考报告 ----------
  let repAt = null;
  const delta = (cur, prev, unit = '') => {
    if (prev == null || cur == null) return '';
    const d = cur - prev;
    return d > 0 ? `<span class="delta up">▲ +${d}${unit}</span>` : d < 0 ? `<span class="delta down">▼ ${d}${unit}</span>` : `<span class="delta same">± 0${unit}</span>`;
  };
  function attemptsList() {
    const inc = incDemo();
    return read('sat-mock-attempts-v1', []).filter((a) => a.detail && (inc || a.file !== 'demo.json')).sort((a, b) => a.at - b.at);
  }
  const recsOfAttempt = (a) => (a.detail || []).map((d) => ({ domain: d.q?.domain, skill: d.q?.skill, diff: d.q?.difficulty, ok: d.ok, sec: d.time ?? null, section: d.sec, mod: d.mod, n: d.n, ans: d.ans }));
  // 这次考了哪几科：看逐题记录（换设备拉回的模考没有估分）
  const secsOf = (a) => ['reading_writing', 'math'].filter((k) => a.scores?.[k] != null || (a.detail || []).some((d) => d.sec === k));
  function renderReport() {
    const list = attemptsList();
    const box = $('report');
    if (!list.length) {
      $('rep-pick').hidden = true;
      box.innerHTML = `<div class="empty">${escH(t('做完一次网站模考后，这里会出一份详细报告，并和上一次对比。'))} <a href="mock.html">${escH(t('去模考'))}</a></div>`;
      return;
    }
    $('rep-pick').hidden = false;
    if (!list.some((a) => a.at === repAt)) repAt = list[list.length - 1].at;
    $('rep-pick').innerHTML = list.slice().reverse().map((a) => `<option value="${a.at}"${a.at === repAt ? ' selected' : ''}>${escH(a.title)} · ${escH(fmtDate(ymd(new Date(a.at))))} · ${SHOW_EST ? (a.total ?? secsOf(a).map((k) => a.scores[k]).join(' / ')) : secsOf(a).map((k) => countText(a, k)).join(' / ')}</option>`).join('');
    const i = list.findIndex((a) => a.at === repAt);
    const A = list[i];
    const P = list.slice(0, i).reverse().find((x) => secsOf(x).join() === secsOf(A).join()) || null;
    const ra = recsOfAttempt(A), rp = P ? recsOfAttempt(P) : [];
    const secName = (k) => t(k === 'math' ? '数学' : '阅读和写作');
    const tile = (label, cur, prev, sub) => `<div class="rtile"><p class="dlabel">${escH(label)}</p><p class="stat-num">${cur ?? '–'} ${delta(cur, prev)}</p>${sub ? `<p class="muted small">${sub}</p>` : ''}</div>`;
    const route = (k) => (A['route_' + k] ? escH(A['route_' + k] === 'm2_harder' ? t('第 2 模块：难') : t('第 2 模块：简单')) : '');
    let html = `<p class="muted small">${P ? escH(t('和上一次比：{n}（{d}）', { n: P.title, d: fmtDate(ymd(new Date(P.at))) })) : escH(t(A.diagnostic ? '这是第一次做这个诊断测试，以后重做就能和这次对比。' : '这是第一次模考，下次就能和这次对比。'))}</p>`;
    html += SHOW_EST
      ? `<div class="rtiles">${A.total != null ? tile(t('总分'), A.total, P?.total) : ''}${secsOf(A).map((k) => tile(secName(k), A.scores?.[k], P?.scores?.[k], route(k))).join('')}</div>`
      : `<div class="rtiles">${secsOf(A).map((k) => tile(t('{s} 答对', { s: secName(k) }), countText(A, k), null, route(k))).join('')}</div>`;

    // 按题型
    const domRows = DOMAINS.map((d) => ({ d, a: statOf(ra.filter((r) => r.domain === d.code)), p: statOf(rp.filter((r) => r.domain === d.code)) })).filter((x) => x.a.n);
    html += `<h3 class="h3">${escH(t('按题型'))}</h3><div class="plan-wrap"><table class="dtable"><thead><tr><th>${escH(t('题型'))}</th><th>${escH(t('答对'))}</th><th>${escH(t('能力分'))}</th><th>${escH(t('等级'))}</th><th>${escH(t('平均用时'))}</th></tr></thead><tbody>`
      + domRows.map((x) => `<tr><td><a href="${DOMAIN_LINK(x.d.code)}">${escH(t(x.d.name))}</a></td><td>${x.a.ok}/${x.a.n}</td><td>${x.a.ability} ${x.p.n ? delta(x.a.ability, x.p.ability) : ''}</td><td>${chip(levelOf(x.a))}</td><td>${fmtSec(x.a.avgSec)}</td></tr>`).join('') + '</tbody></table></div>';

    // 按难度
    const DN = { easy: '简单', medium: '中等', hard: '难' };
    html += `<h3 class="h3">${escH(t('按难度'))}</h3><div class="plan-wrap"><table class="dtable"><thead><tr><th>${escH(t('难度'))}</th><th>${escH(t('答对'))}</th><th>${escH(t('正确率'))}</th></tr></thead><tbody>`
      + Object.keys(DN).map((k) => { const a = statOf(ra.filter((r) => (r.diff || 'medium') === k)), p = statOf(rp.filter((r) => (r.diff || 'medium') === k)); return a.n ? `<tr><td>${escH(t(DN[k]))}</td><td>${a.ok}/${a.n}</td><td>${a.pct}% ${p.n ? delta(a.pct, p.pct, '%') : ''}</td></tr>` : ''; }).join('') + '</tbody></table></div>';

    // 用时
    const timed = ra.filter((r) => r.sec != null);
    if (timed.length) {
      html += `<h3 class="h3">${escH(t('用时'))}</h3><ul class="rep-list">` + ['reading_writing', 'math'].map((k) => {
        const rs = timed.filter((r) => r.section === k); if (!rs.length) return '';
        const sum = rs.reduce((a, r) => a + r.sec, 0), avg = Math.round(sum / rs.length);
        const twoMods = rs.some((r) => r.mod !== 'm1');
        return `<li><b>${escH(secName(k))}</b>：${escH(t(twoMods ? '两个模块共用 {m} 分钟，平均每题 {a}（正式考试约 {p}）' : '共用 {m} 分钟，平均每题 {a}（正式考试约 {p}）', { m: Math.round(sum / 60), a: fmtSec(avg), p: fmtSec(Math.round(PACE[k])) }))}</li>`;
      }).join('') + '</ul>';
      const slow = timed.slice().sort((a, b) => b.sec - a.sec).slice(0, 3);
      html += `<p class="muted small">${escH(t('用时最长的题：'))}${slow.map((r) => escH(t('{s} {m} 第 {n} 题 {t}（{r}）', { s: secName(r.section), m: r.mod === 'm1' ? t('第 1 模块') : t('第 2 模块'), n: r.n, t: fmtSec(r.sec), r: r.ok ? t('对') : t('错') }))).join(t('、'))}</p>`;
    }

    // 小结
    const notes = [];
    const ch = domRows.filter((x) => x.p.n >= 3 && x.a.n >= 3).map((x) => ({ ...x, dd: x.a.ability - x.p.ability }));
    const up = ch.filter((x) => x.dd >= 5).sort((a, b) => b.dd - a.dd)[0];
    const down = ch.filter((x) => x.dd <= -5).sort((a, b) => a.dd - b.dd)[0];
    if (up) notes.push(['ok', t('进步最大：{d}，能力分 +{n}。', { d: t(up.d.name), n: up.dd })]);
    if (down) notes.push(['warn', t('退步最多：{d}，能力分 {n}，这周优先复习这个题型的错题。', { d: t(down.d.name), n: down.dd })]);
    const careless = ra.filter((r) => !r.ok && r.ans != null && r.sec != null && r.sec < PACE[r.section] * 0.5).length;
    if (careless) notes.push(['warn', t('有 {n} 道题答得很快却错了，可能是粗心，回头看看是不是没读完题。', { n: careless })]);
    const omitted = ra.filter((r) => r.ans == null).length;
    if (omitted) notes.push(['warn', t('有 {n} 道题没作答。SAT 答错不扣分，时间快到时也要每题都选一个答案。', { n: omitted })]);
    const weakest = domRows.filter((x) => x.a.n >= 3).sort((a, b) => a.a.ability - b.a.ability)[0];
    if (weakest) notes.push(['', t('这次最弱的题型是 {d}（能力分 {n}）。', { d: t(weakest.d.name), n: weakest.a.ability }) + ` <a href="${DOMAIN_LINK(weakest.d.code)}">${escH(t('去练习'))}</a>`]);
    if (notes.length) html += `<h3 class="h3">${escH(t('小结'))}</h3><ul class="advice">${notes.map(([k, x]) => `<li class="${k}">${x}</li>`).join('')}</ul>`;
    box.innerHTML = html;
  }
  on('rep-pick', 'change', (e) => { repAt = Number(e.target.value); renderReport(); });

  // ---------- 成绩图和表 ----------
  function renderScores() {
    const pts = allScores();
    const latest = pts[pts.length - 1];
    lineChart($('ch-total'), pts, [{ name: t('总分'), short: t('总分'), cls: 's1', values: pts.map((p) => p.total) }], { min: 400, max: 1600, step: 200 });
    const lo = Math.min(200, ...pts.flatMap((p) => [p.rw, p.math]));
    lineChart($('ch-sections'), pts, [
      { name: t('阅读和写作'), short: t('阅读写作'), cls: 's1', values: pts.map((p) => p.rw) },
      { name: t('数学'), short: t('数学'), cls: 's2', values: pts.map((p) => p.math) },
    ], { min: lo < 200 ? 100 : 200, max: 800, step: 100 });
    $('lg-sections').innerHTML = `<span><i class="lk s1"></i>${escH(t('阅读和写作'))}</span><span><i class="lk s2"></i>${escH(t('数学'))}</span>`;
    $('score-table').innerHTML = pts.length
      ? `<thead><tr><th>${t('日期')}</th><th>${t('类型')}</th><th>${t('总分')}</th><th>${t('阅读和写作')}</th><th>${t('数学')}</th><th>${t('备注')}</th><th></th></tr></thead><tbody>`
        + pts.slice().reverse().map((p) => `<tr><td>${escH(fmtDate(p.date))}</td><td>${escH(t(KIND_NAMES[p.kind] || p.kind))}</td><td><b>${p.total}</b></td><td>${p.rw}</td><td>${p.math}</td><td>${escH(p.note || '')}</td><td>${p.site ? `<a href="mock.html">${t('查看')}</a>` : `<button type="button" class="linkish" data-del="${p.id}">${t('删除')}</button>`}</td></tr>`).join('') + '</tbody>'
      : `<tbody><tr><td class="muted">${t('还没有成绩')}</td></tr></tbody>`;
  }
  on('score-table', 'click', (e) => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    // 成绩删掉就找不回来，先在按钮旁边确认
    UI.confirm(b, { text: t('删除这条成绩？删除后不能恢复。'), ok: t('删除') }).then((ok) => {
      if (!ok) return;
      cfg.scores = cfg.scores.filter((s) => s.id !== b.dataset.del);
      const done = save(); renderAll();
      UI.toast(done ? t('已删除这条成绩。') : t('没能删除：浏览器存储空间可能满了。'), { tone: done ? 'ok' : 'error' });
    });
  });

  // ---------- 分析和计划 ----------
  let plan = null;
  function analyze() {
    const pts = allScores();
    const latest = pts[pts.length - 1];
    const ex = examInfo();
    const days = ex ? daysBetween(today(), parse(ex.date)) : null;
    const acc = accuracy(answerRecords());
    const advice = [];
    const add = (html, kind = '') => advice.push({ html, kind });

    // 1. 时间
    if (days != null) {
      if (days <= 7) add(t('离考试只有 {n} 天：不要再学新内容，每天复习错题、保持做题手感，考前一天休息，确认准考证和考场。', { n: days }), 'warn');
      else if (days <= 30) add(t('离考试还有 {n} 天，进入冲刺阶段：以模考和错题复习为主，集中补最弱的 2 个题型。', { n: days }));
      else add(t('离考试还有 {n} 天（约 {w} 周），时间够用：先系统补弱项，再逐步增加模考。', { n: days, w: Math.ceil(days / 7) }));
      if (ex.o?.reg) {
        const r = daysBetween(today(), parse(ex.o.reg));
        if (r >= 0 && r <= 21) add(t('报名截止还有 {n} 天，还没报名的话尽快在 College Board 报名。', { n: r }), 'warn');
      }
    } else add(t('还没有考试日期，可以在本页最下面的「考试日期」里选一个，计划会按剩下的时间来安排。'));

    // 2. 成绩
    if (!latest) add(t('还没有成绩记录。建议先做一次完整模考（网站模考或 Bluebook），拿到起点分数。') + ` <a href="mock.html">${t('去模考')}</a>`, 'warn');
    else {
      const recent = pts.slice(-3);
      if (recent.length >= 2) {
        const diff = recent[recent.length - 1].total - recent[0].total;
        if (diff >= 30) add(t('最近 {k} 次成绩提高了 {n} 分，方法有效，保持节奏。', { k: recent.length, n: diff }), 'ok');
        else if (diff <= -30) add(t('最近 {k} 次成绩下降了 {n} 分。看看是不是时间不够或粗心，把这几次的错题再做一遍。', { k: recent.length, n: -diff }), 'warn');
        else add(t('最近 {k} 次成绩比较平稳（变化 {n} 分）。想突破需要换方法：针对弱项专门练，而不是只刷整套题。', { k: recent.length, n: (diff > 0 ? '+' : '') + diff }));
      }
      const gapSec = latest.rw - latest.math;
      if (Math.abs(gapSec) >= 60) add(gapSec > 0
        ? t('数学比阅读和写作低 {n} 分，数学提分空间更大，建议把 60% 的练习时间放在数学。', { n: gapSec })
        : t('阅读和写作比数学低 {n} 分，提分空间更大，建议把 60% 的练习时间放在阅读和写作。', { n: -gapSec }));
      if (cfg.target && days != null && days > 0) {
        const need = cfg.target - latest.total;
        const weeks = Math.max(1, Math.ceil(days / 7));
        if (need > 0) {
          const perWeek = Math.round(need / weeks);
          add(need / weeks > 25
            ? t('目标还差 {n} 分，平均每周要提高 {p} 分，压力比较大。可以考虑多练一些，或者把目标或考试日期往后调。', { n: need, p: perWeek })
            : t('目标还差 {n} 分，平均每周提高 {p} 分就能达到，按下面的计划来。', { n: need, p: perWeek }), need / weeks > 25 ? 'warn' : '');
        }
      }
    }

    // 3. 题型
    const known = DOMAINS.filter((d) => acc[d.code].n >= 3);
    // 用等级判断强弱（和目标分需要的能力分比）：「偏弱」「很弱」算弱项，「达标」「优秀」算稳
    const prioAll = priorityList(acc);
    const weak = prioAll.filter((d) => ['sub', 'poor'].includes(levelOf(acc[d.code]).k));
    const strong = known.filter((d) => ['good', 'great'].includes(levelOf(acc[d.code]).k)).sort((a, b) => acc[b.code].ability - acc[a.code].ability);
    const ab = (d) => t('（能力分 {a}）', { a: acc[d.code].ability });
    if (weak.length) add(t('最需要加强（按离目标的差距和考试占比排）：') + weak.slice(0, 3).map((d) => `<a href="${DOMAIN_LINK(d.code)}">${escH(t(d.name))}</a>${escH(t('（{s}，能力分 {a}）', { s: shareText(d), a: acc[d.code].ability }))}`).join(t('、')) + t('。排在前面的题型离目标差得多、考试里题也多，先练提分最快。'), 'warn');
    if (strong.length) add(t('比较稳的题型：') + strong.slice(0, 3).map((d) => `${escH(t(d.name))}${ab(d)}`).join(t('、')) + t('，保持每周练一点就行。'), 'ok');
    // 正确率高但几乎没做过难题：能力分会比正确率低，提醒多做难题
    const easyOnly = known.filter((d) => acc[d.code].pct >= 80 && acc[d.code].hard === 0 && acc[d.code].n >= 5);
    if (easyOnly.length) add(t('这些题型正确率不错，但还没做过难题：') + easyOnly.slice(0, 3).map((d) => `<a href="${DOMAIN_LINK(d.code)}">${escH(t(d.name))}</a>`).join(t('、')) + t('。考试的第 2 模块如果是难的版本，难题会很多，建议多练难题。'));

    // 4. 答题节奏（只用有用时记录的题，每科至少 10 道）
    const ps = paceStats(answerRecords());
    for (const sec of ['reading_writing', 'math']) {
      const v = ps[sec];
      if (v.n < 10) continue;
      const nm = t(sec === 'math' ? '数学' : '阅读和写作');
      const wrong = v.fastbad + v.slowbad, right = v.fastok + v.slowok;
      if (v.avg > v.pace * 1.1) add(t('{s}平均每题 {a}，比正式考试的节奏（约 {p}）慢，一个模块可能做不完。练习时开着计时，每道题尽量不超过 {p}。', { s: nm, a: fmtSec(v.avg), p: fmtSec(v.pace) }), 'warn');
      else if (v.avg < v.pace * 0.6 && right / v.n < 0.7) add(t('{s}平均每题只用 {a}，比正式考试快很多，但正确率不高。时间是够的，慢一点，把题读完再选。', { s: nm, a: fmtSec(v.avg) }), 'warn');
      if (wrong >= 4 && v.fastbad / wrong >= 0.5) add(t('{s}做错的题里有 {p}% 答得很快，可能是粗心或没读完题。选之前再看一眼题目问的是什么。', { s: nm, p: Math.round((v.fastbad / wrong) * 100) }));
      else if (wrong >= 4 && v.slowbad / wrong >= 0.6) add(t('{s}做错的题大多花了很长时间还是错，说明是方法没掌握，不是粗心。先回去看这些题的解析，弄懂方法再刷题。', { s: nm }));
      if (right >= 6 && v.slowok / right >= 0.4) add(t('{s}有 {p}% 做对的题用时偏长：会做但不够熟练。多做同类题，把速度练上来。', { s: nm, p: Math.round((v.slowok / right) * 100) }));
    }

    const unknown = DOMAINS.filter((d) => acc[d.code].n < 3);
    if (unknown.length && unknown.length < DOMAINS.length) add(t('这些题型做得太少，还看不出水平：') + unknown.map((d) => `<a href="${DOMAIN_LINK(d.code)}">${escH(t(d.name))}</a>`).join(t('、')) + t('。各做几道，分析会更准。'));
    if (!known.length) add(t('还没有足够的做题记录来分析题型。每个题型至少做 3 道题后，这里会告诉你哪里最弱。') + ` <a href="section.html">${t('去练习')}</a>`);

    // 5. 错题
    const progress = read('sat-progress-v1', {});
    const wrong = Object.values(progress).filter((r) => r && r.lastCorrect === false).length;
    if (wrong) add(t('错题本里有 {n} 道题还没做对，每天先重做几道再做新题。', { n: wrong }) + ` <a href="practice.html#wrong">${t('去错题本')}</a>`);

    // ---------- 每日目标和每周计划 ----------
    const weeks = days != null ? Math.max(1, Math.ceil(days / 7)) : 8;
    const need = latest && cfg.target ? Math.max(0, cfg.target - latest.total) : 100;
    const perWeek = need / weeks;
    const daily = Math.max(10, Math.min(60, Math.round((15 + perWeek * 0.6) / 5) * 5));
    const reviews = Math.max(3, Math.round(daily / 3));
    const focusList = (weak.length ? weak : prioAll.concat(DOMAINS.filter((d) => acc[d.code].n < 3).sort((a, b) => b.w - a.w))).slice(0, 4);
    const rows = [];
    const start = today();
    const examD = ex ? parse(ex.date) : addDays(start, weeks * 7);
    for (let w = 0; w < Math.min(weeks, 16); w++) {
      const ws = addDays(start, w * 7), we = new Date(Math.min(addDays(ws, 6), addDays(examD, -1)));
      if (ws >= examD) break;
      const left = daysBetween(ws, examD);
      const last = left <= 7;
      // 模考：离考试 4 周以上每两周一次，最后 4 周每周一次，最后 3 天不做
      const mock = !last ? (left <= 28 || w % 2 === 1 || weeks <= 4) : left > 4;
      const f = last ? [] : focusList.length ? [focusList[w % focusList.length], focusList[(w + 1) % focusList.length]].filter((x, i, a) => x && a.indexOf(x) === i) : [];
      rows.push({
        range: `${fmtDate(ymd(ws), { month: 'short', day: 'numeric' })} – ${fmtDate(ymd(we), { month: 'short', day: 'numeric' })}`,
        focus: last ? t('考前一周：复习错题和公式表，不学新内容') : f.length ? f.map((d) => `<a href="${DOMAIN_LINK(d.code)}">${escH(t(d.name))}</a>`).join(' + ') : t('两科混合练习'),
        daily: last ? Math.round(daily / 2) : daily,
        mock: mock ? (last ? t('考前 5 天以前做 1 次') : t('周末 1 次完整模考')) : t('不做整套，复盘上次模考'),
      });
    }
    plan = { daily, reviews, mocksPerWeek: 1 };
    return { advice, rows, daily, reviews };
  }
  function renderAdvice() {
    const a = analyze();
    $('advice').innerHTML = a.advice.map((x) => `<li class="${x.kind}">${x.html}</li>`).join('');
    // 还没有成绩也没有足够的做题记录时不排计划，免得看起来像诊断结论
    const hasData = allScores().length || DOMAINS.some((d) => accuracy(answerRecords())[d.code].n >= 3);
    $('plan').innerHTML = !hasData
      ? `<tbody><tr><td class="muted">${t('做完诊断测试或一些练习后，这里会按你的弱项排每周计划。')}</td></tr></tbody>`
      : a.rows.length
      ? `<thead><tr><th>${t('周')}</th><th>${t('重点')}</th><th>${t('每天做题')}</th><th>${t('模考')}</th></tr></thead><tbody>`
        + a.rows.map((r) => `<tr><td>${r.range}</td><td>${r.focus}</td><td>${t('{n} 题', { n: r.daily })}</td><td>${r.mock}</td></tr>`).join('') + '</tbody>'
      : `<tbody><tr><td class="muted">${t('选好考试日期后会生成每周计划。')}</td></tr></tbody>`;
    $('apply-goals').textContent = t('按建议设置每日目标（每天 {n} 题、复习 {r} 道错题）', { n: a.daily, r: a.reviews });
  }
  on('apply-goals', 'click', () => {
    if (!window.Goals || !plan) return;
    const c = Goals.config();
    const setTarget = (list, id, v) => { const g = list.find((x) => x.id === id); if (g) g.target = v; else list.push({ id, target: v }); };
    setTarget(c.daily, 'questions', plan.daily);
    setTarget(c.daily, 'reviews', plan.reviews);
    setTarget(c.weekly, 'mocks', plan.mocksPerWeek);
    Goals.saveConfig(c);
    $('apply-status').innerHTML = `${escH(t('已更新：每天做题 {n} 题，复习错题 {r} 道，每周模考 1 次。', { n: plan.daily, r: plan.reviews }))} <a href="goals.html">${escH(t('查看目标'))}</a>`;
  });

  // ==================================================================
  // 学习看板首页（dashboard.html）：只回答三件事
  //   1. 我现在的水平怎么样？（估分 + 目标）
  //   2. 我最需要改善什么？（最弱的 2–3 个题型）
  //   3. 我今天应该做什么？（最多 3 个任务，从错题、弱项、错题生词里自动生成）
  // 不加新的指标：用的都是原来就有的估分、能力分、等级、优先顺序和答题节奏规则。
  // 错因是学生自己选的，只用来推荐下一步，不据此下能力结论。
  // ==================================================================
  const REASONS = [
    { key: 'english_comprehension', label: '没读懂英文', next: '生词和长句是主要障碍：复盘时把题里的生词存进单词本，今天的单词复习会用到它们。' },
    { key: 'knowledge_gap', label: '不会这个知识点', next: '先补知识点：看错题的解析，再练同一个技能的题。' },
    { key: 'reasoning_mistake', label: '粗心', next: '做完一题后回头核对：题目问的到底是什么，每一步有没有算错。粗心的题过几天再重做一遍。' },
    { key: 'time_pressure', label: '时间不够', next: '练节奏：做计时练习，卡住的题先标记跳过，最后再回来。' },
    { key: 'other_unsure', label: '说不清', next: '说不清的错题，对照解析再看一遍，看懂以后再选错因。' },
  ];
  const secName = (k) => t(k === 'math' ? '数学' : '阅读和写作');
  const skillLink = (code) => 'practice.html#skill-' + code.replace(/_/g, '-');
  const roundTo = (x, n) => Math.round(x / n) * n;

  // 还没重做对的错题（做题页和模考都会写 sat-progress-v1）
  function openMistakes() {
    const progress = read('sat-progress-v1', {});
    const fromMock = {};
    read('sat-mock-attempts-v1', []).forEach((a) => (a.detail || []).forEach((d) => { if (d.q?.id) fromMock[d.q.id] = d.q; }));
    return Object.keys(progress).filter((id) => progress[id] && progress[id].lastCorrect === false)
      .map((id) => { const q = BANK[id] || fromMock[id] || {}; return { id, domain: q.domain, skill: q.skill }; });
  }
  // 从错题里存进单词本、现在还在单词本里的词
  function mistakeWords() {
    const book = new Set(read('sat-wordbook-v1', []).map((w) => w.word));
    return [...new Set(read('sat-word-sources-v1', []).map((l) => l.word))].filter((w) => book.has(w));
  }
  function diagState() {
    const attempts = read('sat-mock-attempts-v1', []);
    const answered = read('sat-answers-v1', []).length + attempts.reduce((n, a) => n + (a.detail || []).length, 0);
    const diags = attempts.filter((a) => a.diagnostic);
    const done = (k) => diags.some((a) => secsOf(a).includes(k));
    const dm = done('math'), dr = done('reading_writing');
    // 和原来的「第一次来」提示一样：两科都做过、填过成绩、或者已经做了很多题（没做过诊断）就不再推荐
    const show = !cfg.hideOnboard && !cfg.scores.length && !(dm && dr) && !(!diags.length && answered >= 20);
    return { show, dm, dr };
  }

  // ---------- 首屏：日期和倒计时 ----------
  function renderTopline() {
    const ex = examInfo();
    const box = $('topline');
    const now = today().toLocaleDateString(en() ? 'en-US' : 'zh-CN', { month: 'short', day: 'numeric', weekday: 'short' });
    if (!ex) { $('home-cd').hidden = true; box.innerHTML = `${escH(now)} · <a href="performance.html#exam">${escH(t('设置考试日期'))}</a>`; return; }
    $('home-cd').hidden = false;
    runClock($('home-cd-clock'), $('home-cd-label'), ex);
    let html = escH(now) + ' · ' + escH(t('考试日期：{d}', { d: fmtDate(ex.date, { month: 'short', day: 'numeric', weekday: 'short' }) }));
    if (ex.o?.reg) {
      const r = daysBetween(today(), parse(ex.o.reg));
      if (r >= 0 && r <= 21) html += ` · <span class="warn-text">${escH(t('报名截止还有 {n} 天', { n: r }))}</span>`;
    }
    box.innerHTML = html + ` · <a href="performance.html#exam">${escH(t('修改'))}</a>`;
  }

  // ---------- 1. SAT 概况：分数 + 目标 + 进度 ----------
  // 正式考试和自己填的成绩显示原分数；网站模考和诊断是估算，按每科 ±40（诊断说明里的误差）显示成一个范围
  const ERR = 40;
  function estimate() {
    const pts = allScores();
    const latest = pts[pts.length - 1];
    const attempts = read('sat-mock-attempts-v1', []);
    // 只做了一科诊断，而且比最近的总分记录新
    const one = SHOW_EST ? attempts.filter((a) => a.diagnostic && a.total == null && a.scores).pop() : null;
    if (one && (!latest || one.at > (latest.at || parse(latest.date).getTime() + 86399999))) {
      const k = one.scores.math != null ? 'math' : 'reading_writing';
      const v = one.scores[k];
      return { section: k, lo: Math.max(200, v - ERR), hi: Math.min(800, v + ERR), mid: v, at: one.at };
    }
    if (!latest) return null;
    if (!latest.site) return { exact: latest.total, mid: latest.total, kind: latest.kind, date: latest.date };
    return { lo: Math.max(400, roundTo(latest.total - 2 * ERR, 10)), hi: Math.min(1600, roundTo(latest.total + 2 * ERR, 10)), mid: latest.total, kind: latest.kind, date: latest.date };
  }
  function renderOverview() {
    const e = estimate();
    const num = $('ov-score'), sub = $('ov-score-sub');
    num.classList.toggle('none', !e);
    num.classList.toggle('range', !!(e && e.exact == null));
    $('ov-label').textContent = t(e && e.exact != null ? '最近成绩' : SHOW_EST ? '估计分数' : '成绩');
    if (!e) {
      num.textContent = t(SHOW_EST ? '还不能估分' : '还没有成绩');
      sub.innerHTML = SHOW_EST
        ? `${escH(t('做完诊断测试或一次模考后显示。'))} <a href="performance.html#add-score">${escH(t('已经考过？添加成绩'))}</a>`
        : `${escH(t('网站模考只显示答对题数，不估分。'))} <a href="performance.html#add-score">${escH(t('已经考过？添加成绩'))}</a>`;
    } else if (e.section) {
      num.textContent = `${e.lo}–${e.hi}`;
      sub.textContent = t('只有{s}的诊断估分（每科 200–800）。再做另一科诊断就能估总分。', { s: secName(e.section) });
    } else if (e.exact != null) {
      num.textContent = e.exact;
      sub.textContent = t(KIND_NAMES[e.kind] || e.kind) + ' · ' + fmtDate(e.date);
    } else {
      num.textContent = `${e.lo}–${e.hi}`;
      sub.textContent = t('{k}估算 · {d}', { k: t(KIND_NAMES[e.kind] || e.kind), d: fmtDate(e.date) });
    }
    if (document.activeElement !== $('target')) $('target').value = cfg.target || '';
    const gap = $('ov-gap');
    if (!cfg.target) gap.textContent = t('填一个目标分数，任务会按离目标的差距排。');
    else if (!e || e.section) gap.textContent = t(SHOW_EST ? '估出总分后会显示还差多少。' : '添加一次正式考试或 Bluebook 成绩后显示还差多少。');
    else gap.textContent = cfg.target - e.mid > 0 ? t('还差约 {n} 分', { n: cfg.target - e.mid }) : t('已经达到目标，可以再定高一点');

    // 进度：从第一次总分记录到目标。只用真实的成绩记录，没有总分或目标就不显示
    const prog = $('ov-prog');
    const pts = allScores();
    const show = !!(e && !e.section && cfg.target && pts.length);
    prog.hidden = !show;
    if (!show) return;
    const first = pts[0], cur = e.mid, tg = cfg.target;
    let pct, text;
    if (cur >= tg) { pct = 100; text = t('已经达到目标 {t}', { t: tg }); }
    else if (pts.length < 2 || first.total >= tg) { pct = 0; text = t('这是第一次成绩。之后的成绩会显示离目标 {t} 走了多远。', { t: tg }); }
    else {
      pct = Math.max(0, Math.min(100, Math.round(((cur - first.total) / (tg - first.total)) * 100)));
      text = cur >= first.total
        ? t('起点 {s}（{d}） → 现在 {c} → 目标 {t} · 已完成 {p}%', { s: first.total, d: fmtDate(first.date, { month: 'short', day: 'numeric' }), c: cur, t: tg, p: pct })
        : t('起点 {s}（{d}） → 现在 {c}，比起点低 {n} 分 · 目标 {t}', { s: first.total, d: fmtDate(first.date, { month: 'short', day: 'numeric' }), c: cur, n: first.total - cur, t: tg });
    }
    prog.innerHTML = `<div class="kp-meter" role="img" aria-label="${escH(t('离目标的进度 {p}%', { p: pct }))}"><i style="width:${pct}%"></i><b style="left:100%"></b></div><p class="kp-foot">${escH(text)}</p>`;
  }

  // ---------- 2. 今天的优先任务 ----------
  function weakestSkillIn(dcode, recs) {
    const list = SKILLS.filter((k) => k.domain === dcode).map((k) => ({ k, v: statOf(recs.filter((r) => r.skill === k.code)) })).filter((x) => x.v.n >= 2);
    list.sort((a, b) => a.v.ability - b.v.ability);
    return list[0]?.k || null;
  }
  function practiceTask(d, recs, why) {
    const sk = weakestSkillIn(d.code, recs);
    return {
      title: t('练 5 道题：{s}', { s: t(sk ? sk.name : d.name) }),
      why: sk ? `${t(d.name)} · ${why}` : why,
      min: Math.max(10, Math.ceil((5 * PACE[d.sec] * 1.5) / 60 / 5) * 5),
      href: sk ? skillLink(sk.code) : DOMAIN_LINK(d.code), metric: 'questions', n: 5,
    };
  }
  function buildTasks() {
    const recs = answerRecords();
    const acc = accuracy(recs);
    const prio = priorityList(acc);
    const tasks = [];
    const dg = diagState();
    if (dg.show) {
      if (!dg.dm) tasks.push({ title: t('做数学诊断'), why: t('22 题 · 估分并找出最该先练的技能'), min: 35, href: 'mock.html#diagnostic-math', diag: true });
      if (!dg.dr) tasks.push({ title: t('做阅读写作诊断'), why: t('27 题 · 估分并找出最该先练的技能'), min: 32, href: 'mock.html#diagnostic-rw', diag: true });
    }
    // 1. 错题：先重做几道。原因写清楚：一共几道没做对、哪个题型最多
    const mis = openMistakes();
    if (mis.length) {
      const n = Math.min(3, mis.length);
      const cnt = {}; mis.forEach((m) => { if (m.domain) cnt[m.domain] = (cnt[m.domain] || 0) + 1; });
      const top = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
      const d = DOMAINS.find((x) => x.code === top);
      tasks.push({
        title: t('复习 {n} 道错题', { n }),
        why: d && mis.length > 1 ? t('{m} 道错题还没重做对，{d}最多', { m: mis.length, d: t(d.name) }) : t('{m} 道错题还没重做对', { m: mis.length }),
        min: Math.max(5, Math.ceil((n * 3) / 5) * 5), href: 'mistakes.html#review', metric: 'reviews', n,
      });
    }
    // 2. 弱项：离目标差距 × 考试占比最大的题型
    if (prio[0]) tasks.push(practiceTask(prio[0], recs, t('提分空间最大（{s}）', { s: shareText(prio[0]) })));
    else if (!dg.show) {
      // 还看不出弱项：先在占比最大、还没做够 3 题的题型上做几道
      const d = DOMAINS.filter((x) => acc[x.code].n < 3).sort((a, b) => b.w - a.w)[0];
      if (d) tasks.push({ ...practiceTask(d, [], ''), title: t('练 5 道题：{s}', { s: t(d.name) }), why: t('这个题型还没做够 3 题，先看看水平') });
    }
    // 3. 错题里的生词
    const words = mistakeWords();
    if (words.length) tasks.push({ title: t('复习 {n} 个单词', { n: Math.min(8, words.length) }), why: t('从你的错题里存的生词'), min: 5, href: 'vocab.html#mine' });
    // 不够 3 个时：第二个弱项
    if (prio[1]) tasks.push(practiceTask(prio[1], recs, t('第二大提分机会（{s}）', { s: shareText(prio[1]) })));
    return tasks.slice(0, 3).map((x) => ({ ...x, done: !!(x.metric && window.Goals && Goals.today(x.metric) >= x.n) }));
  }
  function renderPriorities() {
    const tasks = buildTasks();
    const list = $('tasks');
    if (!tasks.length) {
      list.innerHTML = `<li class="kp-empty">${escH(t('今天没有待办：没有错题，也还看不出弱项。随便练几道题，系统就会开始给你排任务。'))}</li>`;
    } else {
      list.innerHTML = tasks.map((x, i) => `<li><a class="kp-row${x.done ? ' done' : ''}" href="${x.href}">
        <span class="kp-n" aria-hidden="true">${x.done ? '✓' : i + 1}</span>
        <span><span class="kp-t">${escH(x.title)}</span><span class="kp-why">${escH(x.why)}</span></span>
        <span class="kp-trail">${escH(x.done ? t('今天已完成') : t('{n} 分钟', { n: x.min }))}</span>
      </a></li>`).join('');
    }
    const left = tasks.filter((x) => !x.done);
    const total = left.reduce((a, x) => a + x.min, 0);
    $('td-total').textContent = left.length ? t('约 {n} 分钟', { n: total }) : '';
    // 首屏标题和主按钮：一眼看到今天做什么
    const title = $('hero-title');
    const start = $('td-start');
    if (!tasks.length) title.textContent = t('先练几道题，看看你的水平');
    else if (!left.length) title.textContent = t('今天的任务都完成了');
    else if (left.every((x) => x.diag)) title.textContent = t('先做诊断，约 {m} 分钟', { m: total });
    else title.textContent = t('今天先做这 {n} 件事，约 {m} 分钟', { n: left.length, m: total });
    start.href = left[0]?.href || 'section.html';
    const idx = left.length ? tasks.indexOf(left[0]) + 1 : 0;
    start.innerHTML = `<span>${escH(left.length ? t('开始第 {i} 项：{s}', { i: idx, s: left[0].title }) : t('再练几道题'))}</span>`;
    const dg = diagState();
    $('td-extra').innerHTML = dg.show ? `<button type="button" class="linkish small" id="skip-diag">${escH(t('不做诊断，直接练习'))}</button>` : '';
  }
  on('td-extra', 'click', (e) => { if (e.target.id === 'skip-diag') { cfg.hideOnboard = true; save(); renderAll(); } });

  // ---------- 3. 最弱的 2–3 项 ----------
  // 每项一条细进度条：能力分（填充）和目标需要的能力分（竖线）
  function renderFocus() {
    const recs = answerRecords();
    const acc = accuracy(recs);
    const B = benchmark();
    const prio = priorityList(acc).slice(0, 3);
    const box = $('focus');
    if (!prio.length) {
      const known = DOMAINS.filter((d) => acc[d.code].n >= 3);
      box.innerHTML = `<li class="kp-empty">${escH(known.length === DOMAINS.length
        ? t('每个题型都达到了目标需要的水平。可以把目标分定高一点。')
        : t('每个题型至少做 3 道题后，这里会列出最需要提高的 2–3 项（还有 {n} 个题型没做够）。', { n: DOMAINS.length - known.length }))}</li>`;
      return { empty: true, allGood: known.length === DOMAINS.length };
    }
    box.innerHTML = prio.map((d, i) => {
      const v = acc[d.code];
      const lv = levelOf(v);
      const sk = weakestSkillIn(d.code, recs);
      return `<li class="kp-skill ${lv.k}">
        <div class="kp-skill-top"><span class="kp-t">${escH(t(d.name))}${i === 0 ? `<span class="kp-badge">${escH(t('最大提分机会'))}</span>` : ''}</span><span class="kp-lv ${lv.k}"><span aria-hidden="true">${lv.icon}</span>${escH(t(lv.name))}</span></div>
        <div class="kp-meter" role="img" aria-label="${escH(t('能力分 {a}，目标需要 {b}', { a: v.ability, b: B }))}"><i style="width:${Math.max(0, Math.min(100, v.ability))}%"></i><b style="left:${B}%"></b></div>
        <div class="kp-skill-foot"><span>${escH(t('能力分 {a}，目标需要 {b}', { a: v.ability, b: B }))} · ${escH(shareText(d))}</span>
        <span class="kp-links"><a class="kp-go" href="${sk ? skillLink(sk.code) : DOMAIN_LINK(d.code)}">${escH(sk ? t('先练：{s}', { s: t(sk.name) }) : t('去练习'))}</a><a href="performance.html#dom-${d.code}">${escH(t('详细'))}</a></span></div>
      </li>`;
    }).join('');
    return { empty: false };
  }

  // ---------- 4. 学习观察 ----------
  // 英语阅读信号：只用网站练习里已有的查词次数（vl）。不下英语水平结论，只当作学习信号
  function englishSignal(recs) {
    const rs = recs.filter((r) => r.src === 'practice' && r.section === 'reading_writing' && typeof r.vl === 'number').slice(-40);
    if (rs.length < 10) return null;
    const looked = rs.filter((r) => r.vl > 0), plain = rs.filter((r) => !(r.vl > 0));
    const pctOk = (a) => Math.round((a.filter((r) => r.ok).length / a.length) * 100);
    const avg = Math.round((rs.reduce((a, r) => a + r.vl, 0) / rs.length) * 10) / 10;
    const out = { n: rs.length, k: looked.length, avg };
    if (looked.length >= 5 && plain.length >= 5) { out.pl = pctOk(looked); out.pp = pctOk(plain); }
    return out;
  }
  function renderInsights() {
    const out = [];
    const cut = Date.now() - 30 * 86400000;
    const allReasons = read('sat-reasons-v1', {});
    const rs = Object.values(allReasons).filter((r) => r && r.reason && (r.at || 0) >= cut);
    const mis = openMistakes();
    const tagged = new Set(Object.entries(allReasons).filter(([, r]) => r && r.reason).map(([id]) => id));
    const untagged = mis.filter((m) => !tagged.has(m.id)).length;
    const tagLink = untagged ? ` <a href="mistakes.html#review">${escH(t('还有 {n} 道错题没标错因，去标一下', { n: untagged }))} ›</a>` : '';
    if (rs.length) {
      const counts = REASONS.map((x) => ({ x, n: rs.filter((r) => r.reason === x.key).length })).filter((c) => c.n).sort((a, b) => b.n - a.n);
      const top = counts[0].x;
      out.push(`<div class="kp-ins">
        <p class="kp-ih">${escH(t('最近 30 天你标记的错因'))}${rs.length < 5 ? `<span class="kp-tag">${escH(t('标记还少'))}</span>` : ''}</p>
        <div class="kp-stack" aria-hidden="true">${counts.map((c) => `<i class="r-${c.x.key}" style="flex:${c.n}"></i>`).join('')}</div>
        <p class="kp-key">${counts.map((c) => `<span><i class="r-${c.x.key}"></i>${escH(t(c.x.label))} <b>${c.n}</b></span>`).join('')}</p>
        <p>${escH(t('建议：') + t(top.next))}${top.key === 'english_comprehension' && mistakeWords().length ? ' ' + escH(t('你已经从错题里存了 {n} 个生词。', { n: mistakeWords().length })) + ` <a href="vocab.html#mine">${escH(t('去单词本'))} ›</a>` : ''}</p>
        ${tagLink ? `<p class="kp-sm">${tagLink.trim()}</p>` : ''}
      </div>`);
    } else if (untagged) {
      out.push(`<div class="kp-ins"><p class="kp-ih">${escH(t('错因'))}</p><p>${escH(t('还有 {n} 道错题没有标错因。标完以后，这里会总结你最常见的问题。', { n: untagged }))} <a href="mistakes.html#review">${escH(t('去标一下'))} ›</a></p></div>`);
    }
    const recs = answerRecords();
    const es = englishSignal(recs);
    if (es) {
      let body = t('阅读和写作最近 {n} 题：{k} 题查过词，平均每题查词 {a} 次。', { n: es.n, k: es.k, a: es.avg });
      if (es.pl != null) body += t('查过词的题正确率 {p1}%，没查词的 {p2}%。', { p1: es.pl, p2: es.pp });
      const tip = es.pl != null && es.pp - es.pl >= 15 ? t('查过词的题错得明显更多：做完题把生词存进单词本，每天复习几分钟。') : '';
      out.push(`<div class="kp-ins"><p class="kp-ih">${escH(t('英语阅读信号'))}</p><p>${escH(body)}${tip ? ' ' + escH(tip) : ''}</p><p class="kp-sm">${escH(t('只是学习信号，不是英语水平诊断。'))}</p></div>`);
    }
    // 时间管理：沿用原来的节奏规则（每科至少 10 道有用时记录的题，平均比正式考试慢 10% 以上），两科合成一行
    const ps = paceStats(recs);
    const slow = ['reading_writing', 'math'].filter((sec) => ps[sec].n >= 10 && ps[sec].avg > ps[sec].pace * 1.1);
    if (slow.length) {
      const parts = slow.map((sec) => t('{s}每题 {a}（考试约 {p}）', { s: secName(sec), a: fmtSec(ps[sec].avg), p: fmtSec(ps[sec].pace) }));
      out.push(`<div class="kp-ins"><p class="kp-ih">${escH(t('时间管理'))}</p><p>${escH(parts.join(t('，')) + t(slow.length > 1 ? '，两科都偏慢。' : '，偏慢。'))} <a href="performance.html#pacing">${escH(t('看答题节奏'))} ›</a></p></div>`);
    }
    $('insights').innerHTML = out.join('');
    $('ins-note').textContent = rs.length ? t('错因是你自己选的，只用来推荐下一步，不代表能力结论。') : '';
    return { empty: !out.length };
  }

  // ---------- 新用户：3、4 都还没有数据时合成一句话 ----------
  function renderSections(f, ins) {
    const collapse = f.empty && !f.allGood && ins.empty;
    $('sec-focus').hidden = collapse;
    $('sec-insights').hidden = collapse || ins.empty;
    $('later').hidden = !collapse;
    if (collapse) $('later').textContent = t('做完诊断或练够题以后，这里会显示你最弱的技能和学习观察（错因、英语阅读、答题节奏）。');
  }

  // ---------- 更多数据：都在学习表现页 ----------
  function renderMore() {
    const pts = allScores();
    const mocks = attemptsList().filter((a) => !a.diagnostic);
    const acc = accuracy(answerRecords());
    const known = DOMAINS.filter((d) => acc[d.code].n >= 3).length;
    const ps = paceStats(answerRecords());
    const enough = ['reading_writing', 'math'].filter((s) => ps[s].n >= 10);
    const slow = enough.filter((s) => ps[s].avg > ps[s].pace * 1.1);
    const ex = examInfo();
    const rows = [
      ['history', t('成绩记录'), pts.length ? t('{n} 次 · 最近 {s}', { n: pts.length, s: pts[pts.length - 1].total }) : t('还没有成绩')],
      ['report-card', t('模考报告'), mocks.length ? t('{n} 次网站模考', { n: mocks.length }) : t('还没有网站模考')],
      ['skills-card', t('全部技能'), t('{k}/{n} 个题型有数据', { k: known, n: DOMAINS.length })],
      ['pacing', t('答题节奏'), !enough.length ? t('数据还不够') : slow.length === 2 ? t('两科都偏慢') : slow.length ? t('{s}偏慢', { s: secName(slow[0]) }) : t('节奏正常')],
      ['plan-card', t('考前计划'), ex ? t('还有 {w} 周', { w: Math.max(1, Math.ceil(daysBetween(today(), parse(ex.date)) / 7)) }) : t('先设置考试日期')],
    ];
    $('more').innerHTML = rows.map(([id, name, meta]) => `<li><a class="kp-row" href="performance.html#${id}"><span class="kp-t">${escH(name)}</span><span class="kp-trail">${escH(meta)}</span></a></li>`).join('');
  }

  function renderAll() {
    if (PERF) { renderCountdown(); renderScores(); renderReport(); renderBars(); renderSkills(); renderPace(); renderAdvice(); }
    else { renderTopline(); renderOverview(); renderPriorities(); renderSections(renderFocus(), renderInsights()); renderMore(); }
  }
  let rt;
  addEventListener('resize', () => { if (!PERF) return; clearTimeout(rt); rt = setTimeout(() => { renderScores(); renderBars(); renderPace(); }, 150); });
  // 从模考成绩页跳过来：#report-时间戳（模考报告现在在学习表现页）
  const hm = location.hash.match(/^#report-(\d+)$/);
  if (hm && !PERF) { location.replace('performance.html' + location.hash); return; }
  if (hm) {
    repAt = Number(hm[1]);
    const a = read('sat-mock-attempts-v1', []).find((x) => x.at === repAt);
    if (a && a.file === 'demo.json') $('inc-demo').checked = true;
  }
  // #add-score：直接打开添加成绩表格；#exam：展开修改考试日期
  if (PERF && location.hash === '#add-score') { $('score-form').hidden = false; $('sf-date').value = ymd(today()); requestAnimationFrame(() => $('score-form').scrollIntoView({ block: 'center' })); }
  if (PERF && location.hash === '#exam') $('exam-edit').open = true;
  renderAll();
  // 换设备登录后，云端的记录和设置拉回来了：重新读一遍再画
  addEventListener('sat:synced', () => { cfg = read(KEY, {}); cfg.scores ||= []; renderAll(); });
  if (hm) requestAnimationFrame(() => $('report-card').scrollIntoView({ block: 'start' }));
  if (openDom) requestAnimationFrame(() => $('dom-' + openDom)?.scrollIntoView({ block: 'start' }));
  // 题库加载后再算一次（补上以前练习记录的技能和难度）
  fetch('questions.json').then((r) => r.json()).then((d) => { (d.questions || []).forEach((q) => (BANK[q.id] = q)); renderAll(); }).catch(() => {});
})();
