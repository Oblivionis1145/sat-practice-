// 学习看板：考试倒计时、成绩折线图、题型正确率柱状图、分析建议和考前计划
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
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const SVGNS = 'http://www.w3.org/2000/svg';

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
    { code: 'information_and_ideas', short: '信息与观点', sec: 'reading_writing', name: '信息与观点', w: 0.26 },
    { code: 'craft_and_structure', short: '写作手法', sec: 'reading_writing', name: '写作手法与结构', w: 0.28 },
    { code: 'expression_of_ideas', short: '观点表达', sec: 'reading_writing', name: '观点表达', w: 0.20 },
    { code: 'standard_english_conventions', short: '英语规范', sec: 'reading_writing', name: '标准英语规范', w: 0.26 },
    { code: 'algebra', short: '代数', sec: 'math', name: '代数', w: 0.35 },
    { code: 'advanced_math', short: '高级数学', sec: 'math', name: '高级数学', w: 0.35 },
    { code: 'problem_solving_data_analysis', short: '数据分析', sec: 'math', name: '问题解决与数据分析', w: 0.15 },
    { code: 'geometry_trigonometry', short: '几何三角', sec: 'math', name: '几何与三角', w: 0.15 },
  ];
  const DOMAIN_LINK = (code) => 'practice.html#' + code.replace(/_/g, '-');
  const KIND_NAMES = { official: 'SAT 正式考试', bluebook: 'Bluebook 官方模考', psat: 'PSAT', other: '其他模考', site: '网站模考' };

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
  const save = () => write(KEY, cfg);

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
  function renderCountdown() {
    const ex = examInfo();
    const sel = $('cd-official');
    sel.innerHTML = `<option value="">${t('选择官方考试日期…')}</option>` + OFFICIAL.filter((o) => parse(o.d) >= today())
      .map((o) => `<option value="${o.d}"${ex && ex.date === o.d ? ' selected' : ''}>${fmtDate(o.d)}${o.est ? ' ' + t('（预计）') : ''}</option>`).join('');
    $('cd-custom').value = ex?.custom ? ex.date : '';
    if (!ex) { $('cd-days').textContent = '–'; $('cd-date').textContent = t('还没有考试日期'); return; }
    const n = daysBetween(today(), parse(ex.date));
    $('cd-days').textContent = n;
    $('cd-label').textContent = n === 0 ? t('今天考试，加油！') : t('距离考试');
    $('cd-date').textContent = fmtDate(ex.date, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })
      + ' · ' + (ex.custom ? t('自定义日期') : ex.auto ? t('下一次官方考试') : t('官方考试')) + (ex.o?.est ? ' ' + t('（预计）') : '');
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
  $('cd-official').addEventListener('change', (e) => { if (e.target.value) { cfg.examDate = e.target.value; save(); renderAll(); } });
  $('cd-custom').addEventListener('change', (e) => { if (e.target.value) { cfg.examDate = e.target.value; save(); renderAll(); } });
  $('cd-reset').addEventListener('click', () => { delete cfg.examDate; save(); renderAll(); });

  // ---------- 成绩数据 ----------
  function allScores() {
    const inc = $('inc-demo').checked;
    const mine = cfg.scores.map((s) => ({ ...s, total: s.rw + s.math, official: s.kind === 'official' || s.kind === 'psat' }));
    const site = read('sat-mock-attempts-v1', []).filter((a) => a.scores && a.scores.reading_writing != null && a.scores.math != null)
      .filter((a) => inc || a.file !== 'demo.json')
      .map((a, i) => ({ id: 'site-' + a.at, date: ymd(new Date(a.at)), at: a.at, kind: 'site', note: a.title, rw: a.scores.reading_writing, math: a.scores.math, total: a.total, official: false, site: true, idx: i }));
    return [...mine, ...site].sort((a, b) => a.date.localeCompare(b.date) || (a.at || 0) - (b.at || 0));
  }

  // 题目作答记录：网站练习 + 网站模考
  function answerRecords() {
    const inc = $('inc-demo').checked;
    const recs = read('sat-answers-v1', []).map((r) => ({ ...r, src: 'practice' }));
    read('sat-mock-attempts-v1', []).forEach((a) => {
      if (!inc && a.file === 'demo.json') return;
      (a.detail || []).forEach((d) => recs.push({ domain: d.q?.domain, ok: d.ok, t: a.at, src: 'mock', at: a.at }));
    });
    return recs.filter((r) => r.domain);
  }
  function accuracy(recs) {
    const out = {};
    for (const d of DOMAINS) {
      const rs = recs.filter((r) => r.domain === d.code);
      out[d.code] = { n: rs.length, ok: rs.filter((r) => r.ok).length, pct: rs.length ? Math.round((rs.filter((r) => r.ok).length / rs.length) * 100) : null };
    }
    return out;
  }

  // ---------- 添加成绩 ----------
  const form = $('score-form');
  $('add-score-btn').addEventListener('click', () => {
    form.hidden = !form.hidden;
    if (!form.hidden) { $('sf-date').value = ymd(today()); $('sf-status').textContent = ''; $('sf-rw').focus(); }
  });
  $('sf-cancel').addEventListener('click', () => { form.hidden = true; form.reset(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const kind = $('sf-kind').value;
    const lo = kind === 'psat' ? 160 : 200, hi = kind === 'psat' ? 760 : 800;
    const rw = Number($('sf-rw').value), math = Number($('sf-math').value);
    if (![rw, math].every((x) => x >= lo && x <= hi && x % 10 === 0)) {
      $('sf-status').textContent = t('每科分数要在 {lo} 到 {hi} 之间，并且是 10 的倍数。', { lo, hi }); return;
    }
    cfg.scores.push({ id: 's' + Date.now(), date: $('sf-date').value, kind, rw, math, note: $('sf-note').value.trim() });
    save(); form.reset(); form.hidden = true; renderAll();
  });

  // 上传成绩单 PDF：读出文字，找总分和两科分数，填进表格让学生核对
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  $('sf-pdf').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const st = $('sf-status');
    if (!window.pdfjsLib) { st.textContent = t('PDF 组件加载失败，请刷新页面再试。'); return; }
    try {
      st.textContent = t('正在读取 {f}…', { f: f.name });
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
      st.textContent = r.rw && r.math
        ? t('读到了：阅读和写作 {rw}，数学 {m}{tot}。请核对后点「保存成绩」。', { rw: r.rw, m: r.math, tot: r.total ? t('，总分 {n}', { n: r.total }) : '' })
        : t('没能从这个 PDF 里读到分数（可能是扫描图片），请手动填写。');
    } catch { st.textContent = t('这个 PDF 读不了，请手动填写。'); }
  });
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
  $('target').addEventListener('change', (e) => {
    const v = Number(e.target.value);
    if (v >= 400 && v <= 1600) cfg.target = Math.round(v / 10) * 10; else delete cfg.target;
    save(); renderAll();
  });
  $('inc-demo').addEventListener('change', renderAll);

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
            const w = Math.max(4, X(v.pct) - x0);
            // 右端 4px 圆角，左端（基线）是直角
            el('path', { d: `M${x0},${by}h${w - 4}a4,4 0 0 1 4,4v${barH - 8}a4,4 0 0 1 -4,4h${-(w - 4)}z`, class: 'bar ' + cls }, svg);
            if (k === 'b') txt(svg, x0 + w + 6, by + barH - 1, v.pct + '%', { class: 'barval' });
          }
          const hit = el('rect', { x: x0, y: by - 1, width: x1 - x0, height: barH + 2, fill: 'transparent', tabindex: 0 }, svg);
          const html = `<div class="tt-date">${escH(name)}</div><div class="tt-row"><span class="key ${cls} box"></span><b>${v.pct == null ? '–' : v.pct + '%'}</b> <span>${escH(nm)}</span></div><div class="tt-sub">${escH(t('{ok} / {n} 题答对', { ok: v.ok, n: v.n }))}</div>`;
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
      txt(svg, X(v), y + 8, v + '%', { class: 'tick', 'text-anchor': 'middle' });
    });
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
    const inc = $('inc-demo').checked;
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
    $('bar-table').innerHTML = `<thead><tr><th>${escH(t('题型'))}</th><th>${escH(A.name)}</th><th>${escH(B.name)}</th></tr></thead><tbody>`
      + DOMAINS.map((d) => `<tr><td><a href="${DOMAIN_LINK(d.code)}">${escH(t(d.name))}</a></td><td>${accA[d.code].pct == null ? '–' : `${accA[d.code].pct}% (${accA[d.code].ok}/${accA[d.code].n})`}</td><td>${accB[d.code].pct == null ? '–' : `${accB[d.code].pct}% (${accB[d.code].ok}/${accB[d.code].n})`}</td></tr>`).join('') + '</tbody>';
  }
  $('cmp-a').addEventListener('change', (e) => { pair[0] = e.target.value; renderBars(); });
  $('cmp-b').addEventListener('change', (e) => { pair[1] = e.target.value; renderBars(); });

  // ---------- 成绩图和表 ----------
  function renderScores() {
    const pts = allScores();
    const latest = pts[pts.length - 1];
    $('st-latest').textContent = latest ? latest.total : '–';
    $('st-latest-sub').textContent = latest ? `${t('阅读和写作')} ${latest.rw} · ${t('数学')} ${latest.math} · ${fmtDate(latest.date)}` : t('还没有成绩');
    $('target').value = cfg.target || '';
    $('st-gap').textContent = !cfg.target ? t('填一个目标分数，建议会更准确') : latest
      ? (cfg.target - latest.total > 0 ? t('还差 {n} 分', { n: cfg.target - latest.total }) : t('已经达到目标，可以再定高一点'))
      : '';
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
  $('score-table').addEventListener('click', (e) => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = t('再点一次删除'); return; }
    cfg.scores = cfg.scores.filter((s) => s.id !== b.dataset.del); save(); renderAll();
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
    } else add(t('还没有考试日期，可以在上面选一个，计划会按剩下的时间来安排。'));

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
    const weak = known.filter((d) => acc[d.code].pct < 75)
      .sort((a, b) => (100 - acc[b.code].pct) * b.w - (100 - acc[a.code].pct) * a.w);
    const strong = known.filter((d) => acc[d.code].pct >= 85).sort((a, b) => acc[b.code].pct - acc[a.code].pct);
    if (weak.length) add(t('最需要加强：') + weak.slice(0, 3).map((d) => `<a href="${DOMAIN_LINK(d.code)}">${escH(t(d.name))}</a>${t('（{p}%）', { p: acc[d.code].pct })}`).join(t('、')) + t('。这些题型在考试里占比较高，正确率又偏低，优先练。'), 'warn');
    if (strong.length) add(t('比较稳的题型：') + strong.slice(0, 3).map((d) => `${escH(t(d.name))}${t('（{p}%）', { p: acc[d.code].pct })}`).join(t('、')) + t('，保持每周练一点就行。'), 'ok');
    const unknown = DOMAINS.filter((d) => acc[d.code].n < 3);
    if (unknown.length && unknown.length < DOMAINS.length) add(t('这些题型做得太少，还看不出水平：') + unknown.map((d) => `<a href="${DOMAIN_LINK(d.code)}">${escH(t(d.name))}</a>`).join(t('、')) + t('。各做几道，分析会更准。'));
    if (!known.length) add(t('还没有足够的做题记录来分析题型。每个题型至少做 3 道题后，这里会告诉你哪里最弱。') + ` <a href="section.html">${t('去练习')}</a>`);

    // 4. 错题
    const progress = read('sat-progress-v1', {});
    const wrong = Object.values(progress).filter((r) => r && r.lastCorrect === false).length;
    if (wrong) add(t('错题本里有 {n} 道题还没做对，每天先重做几道再做新题。', { n: wrong }) + ` <a href="practice.html#wrong">${t('去错题本')}</a>`);

    // ---------- 每日目标和每周计划 ----------
    const weeks = days != null ? Math.max(1, Math.ceil(days / 7)) : 8;
    const need = latest && cfg.target ? Math.max(0, cfg.target - latest.total) : 100;
    const perWeek = need / weeks;
    const daily = Math.max(10, Math.min(60, Math.round((15 + perWeek * 0.6) / 5) * 5));
    const reviews = Math.max(3, Math.round(daily / 3));
    const focusList = (weak.length ? weak : DOMAINS.filter((d) => acc[d.code].n < 3).concat(known.slice().sort((a, b) => acc[a.code].pct - acc[b.code].pct))).slice(0, 4);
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
    $('plan').innerHTML = a.rows.length
      ? `<thead><tr><th>${t('周')}</th><th>${t('重点')}</th><th>${t('每天做题')}</th><th>${t('模考')}</th></tr></thead><tbody>`
        + a.rows.map((r) => `<tr><td>${r.range}</td><td>${r.focus}</td><td>${t('{n} 题', { n: r.daily })}</td><td>${r.mock}</td></tr>`).join('') + '</tbody>'
      : `<tbody><tr><td class="muted">${t('选好考试日期后会生成每周计划。')}</td></tr></tbody>`;
    $('apply-goals').textContent = t('按建议设置每日目标（每天 {n} 题、复习 {r} 道错题）', { n: a.daily, r: a.reviews });
  }
  $('apply-goals').addEventListener('click', () => {
    if (!window.Goals || !plan) return;
    const c = Goals.config();
    const setTarget = (list, id, v) => { const g = list.find((x) => x.id === id); if (g) g.target = v; else list.push({ id, target: v }); };
    setTarget(c.daily, 'questions', plan.daily);
    setTarget(c.daily, 'reviews', plan.reviews);
    setTarget(c.weekly, 'mocks', plan.mocksPerWeek);
    Goals.saveConfig(c);
    $('apply-status').innerHTML = `${escH(t('已更新：每天做题 {n} 题，复习错题 {r} 道，每周模考 1 次。', { n: plan.daily, r: plan.reviews }))} <a href="goals.html">${escH(t('查看目标'))}</a>`;
  });

  function renderAll() { renderCountdown(); renderScores(); renderBars(); renderAdvice(); }
  let rt;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { renderScores(); renderBars(); }, 150); });
  renderAll();
})();
