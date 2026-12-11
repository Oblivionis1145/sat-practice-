// 上传自己的错题：相册 / 拍照、文件（PDF、图片）、Google Drive（配置好才显示）。
// 读取都在浏览器里做：文字版 PDF 用 pdf.js；照片和扫描页用 Tesseract.js 做文字识别（OCR），
// 识别程序和英文模型第一次从 cdn.jsdelivr.net 下载，文件本身不会发给任何服务器。
// 识别结果先给学生核对、修改，确认后才保存到 sat-mymistakes-v1（只在这个浏览器里）。
// 对外：window.Uploads = { load, save, openEditor, exportWord, copyAll, remove }，列表和复盘在 review.js。
window.Uploads = (() => {
  const $ = (id) => document.getElementById(id);
  const t = (s, v) => (window.I18N ? I18N.t(s, v) : s);
  const KEY = 'sat-mymistakes-v1';
  const SECTION_NAMES = { reading_writing: '阅读和写作', math: '数学', '': '其他' };
  const status = (s) => { $('status').textContent = s; };

  // pdf.js 的后台线程文件，和页面放在同一个网站下
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

  // ---------- 存取 ----------
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
  const save = (list) => {
    try { localStorage.setItem(KEY, JSON.stringify(list)); return true; }
    catch { status(t('浏览器存储空间满了，请先导出并删除一些旧的错题。')); return false; }
  };
  const changed = () => window.MistakeReview?.refresh();

  // ---------- 读 PDF ----------
  let editing = null; // 正在编辑的条目 { id?, fileName }

  async function readPdf(file) {
    status(t('正在读取 {f}…', { f: file.name }));
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), cMapUrl: 'vendor/cmaps/', cMapPacked: true }).promise;
    const pages = [];
    const scanned = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      // 按 pdf.js 给的换行标记拼成一行一行的文字
      const text = tc.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim();
      if (text.replace(/\s/g, '').length < 20) scanned.push(i);
      pages.push({ page, text });
      status(t('正在读取第 {i} / {n} 页…', { i, n: pdf.numPages }));
    }
    if (scanned.length) {
      status(t('第 {p} 页看起来是扫描图片，正在做文字识别（OCR），第一次需要下载识别模型，请稍等…', { p: scanned.join(', ') }));
      try {
        await ocrCanvases(await Promise.all(scanned.map((n) => pageCanvas(pages[n - 1].page, 2))), (i, text) => { pages[scanned[i] - 1].text = text; status(t('已识别第 {n} 页…', { n: scanned[i] })); });
        status(t('读取完成，扫描页已识别。请核对文字后保存。'));
      } catch {
        status(t('扫描页的文字识别失败（需要联网），可以手动把题目打进下面的文本框。'));
      }
    } else {
      status(t('读取完成，共 {n} 页。请核对文字后保存。', { n: pdf.numPages }));
    }
    const figs = [];
    for (let i = 0; i < pages.length; i++) figs.push([await pageCanvas(pages[i].page, 1.5), t('第 {n} 页', { n: i + 1 })]);
    const joined = pages.length === 1 ? pages[0].text
      : pages.map((p, i) => `${t('—— 第 {n} 页 ——', { n: i + 1 })}\n${p.text}`).join('\n\n');
    openEditor({ title: file.name.replace(/\.pdf$/i, ''), text: joined, note: '', section: 'reading_writing', fileName: file.name }, figs);
  }

  async function pageCanvas(page, scale) {
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width; canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    return canvas;
  }

  // ---------- 读照片 / 图片 ----------
  // 大照片先缩到长边 2000 像素以内再识别，页面不会卡太久
  async function imageCanvas(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = url; });
      const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * k); canvas.height = Math.round(img.naturalHeight * k);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally { URL.revokeObjectURL(url); }
  }
  async function readImage(file) {
    status(t('正在读取 {f}…', { f: file.name || t('照片') }));
    let canvas;
    try { canvas = await imageCanvas(file); }
    catch { status(t('这张图片打不开。iPhone 照片请在相册里选择，系统会自动转换格式。')); return; }
    status(t('正在识别照片里的文字（OCR），第一次需要下载识别模型，请稍等…'));
    let text = '';
    try {
      await ocrCanvases([canvas], (i, x) => { text = x; });
      status(text.replace(/\s/g, '').length < 10 ? t('照片里几乎没认出文字。可以换一张更清楚、更正的照片，或者手动把题目打进文本框。') : t('识别完成。照片识别容易出错，请对照左边的原图核对后再保存。'));
    } catch {
      status(t('文字识别失败（需要联网下载识别程序），可以手动把题目打进下面的文本框。'));
    }
    const name = (file.name || '').replace(/\.[a-z0-9]+$/i, '');
    openEditor({ title: name && !/^image$/i.test(name) ? name : t('照片错题 {d}', { d: new Date().toLocaleDateString() }), text, note: '', section: 'reading_writing', fileName: file.name || '' }, [[canvas, t('原图')]]);
  }

  // Tesseract.js：只在需要时加载（文件比较大）。识别在浏览器的后台线程里做
  function loadScript(src) {
    return new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = fail;
      document.head.appendChild(s);
    });
  }
  async function ocrCanvases(canvases, onEach) {
    if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
    const worker = await Tesseract.createWorker('eng');
    try {
      for (let i = 0; i < canvases.length; i++) {
        const { data } = await worker.recognize(canvases[i]);
        onEach(i, data.text.trim());
      }
    } finally {
      await worker.terminate();
    }
  }

  // ---------- 核对和编辑 ----------
  // figs：[[canvas, 说明]]，只在这次编辑时显示，不保存
  function openEditor(item, figs = []) {
    const box = $('e-preview');
    box.innerHTML = '';
    for (const [canvas, cap] of figs) {
      const fig = document.createElement('figure');
      const c = document.createElement('figcaption');
      c.textContent = cap;
      fig.append(canvas, c);
      box.appendChild(fig);
    }
    box.hidden = !figs.length;
    editing = item;
    $('e-heading').textContent = item.id ? t('编辑错题') : t('核对识别结果');
    $('e-title').value = item.title || '';
    $('e-section').value = item.section ?? '';
    $('e-text').value = item.text || '';
    $('e-mine').value = item.myAnswer || '';
    $('e-answer').value = item.correctAnswer || '';
    $('e-note').value = item.note || '';
    window.MistakeReview?.showTab('uploads');
    $('editor').hidden = false;
    $('editor').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    $('e-title').focus({ preventScroll: true });
  }
  function closeEditor() { editing = null; $('editor').hidden = true; $('file').value = ''; $('up-photo').value = ''; $('e-preview').innerHTML = ''; }
  const editorValue = () => ({
    title: $('e-title').value.trim() || t('未命名错题'),
    section: $('e-section').value,
    text: $('e-text').value,
    myAnswer: $('e-mine').value.trim(),
    correctAnswer: $('e-answer').value.trim(),
    note: $('e-note').value.trim(),
  });

  function handleFile(file) {
    if (!file) return;
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    const isImg = /^image\//.test(file.type) || /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(file.name);
    if (!isPdf && !isImg) { status(t('请选择 PDF 文件或图片。')); return; }
    if (isPdf) {
      if (!window.pdfjsLib) { status(t('PDF 组件加载失败，请刷新页面再试。')); return; }
      readPdf(file).catch(() => status(t('这个 PDF 读不出来，可能已损坏或有密码。')));
    } else readImage(file);
  }
  $('file').addEventListener('change', () => handleFile($('file').files[0]));
  $('up-photo').addEventListener('change', () => handleFile($('up-photo').files[0]));
  const drop = $('drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); handleFile(e.dataTransfer.files[0]); });

  $('editor').addEventListener('submit', (e) => {
    e.preventDefault();
    const list = load();
    const v = editorValue();
    // 自动分类：一级科目、二级考点（按题干猜，见 review.js 的 MistakeCats）
    const cat = window.MistakeCats ? MistakeCats.catOf({ passage: v.text, question: v.text, section: v.section }) : null;
    let id = editing.id;
    if (id) {
      const i = list.findIndex((x) => x.id === id);
      if (i >= 0) list[i] = { ...list[i], ...v, cat };
    } else {
      id = 'm-' + Date.now();
      list.unshift({ id, created: Date.now(), fileName: editing.fileName || '', ...v, cat });
    }
    if (save(list)) {
      status(t('已保存到「我上传的题」。'));
      closeEditor();
      changed();
      window.MistakeReview?.open('u:' + id);
    }
  });
  $('e-cancel').addEventListener('click', () => { closeEditor(); status(''); });
  $('e-word').addEventListener('click', () => exportWord([{ ...editorValue(), created: Date.now() }], editorValue().title));

  function remove(id) { const ok = save(load().filter((x) => x.id !== id)); changed(); return ok; }

  // ---------- 导出 Word（.docx） ----------
  const msg = (s) => { $('export-msg').textContent = s; };
  function paragraphsOf(text) {
    return String(text).split('\n').map((line) => new docx.Paragraph({ children: [new docx.TextRun(line)] }));
  }
  async function exportWord(items, name) {
    if (!window.docx) { msg(t('Word 组件加载失败，请刷新页面再试。')); return; }
    const children = [];
    items.forEach((m, i) => {
      children.push(new docx.Paragraph({ heading: docx.HeadingLevel.HEADING_2, children: [new docx.TextRun(m.title)], pageBreakBefore: i > 0 }));
      if (m.section !== undefined) children.push(new docx.Paragraph({ children: [new docx.TextRun({ text: t(SECTION_NAMES[m.section] ?? '其他'), italics: true, color: '666666' })] }));
      children.push(...paragraphsOf(m.text));
      const ans = [m.myAnswer ? `${t('我的答案')}：${m.myAnswer}` : '', m.correctAnswer ? `${t('正确答案')}：${m.correctAnswer}` : ''].filter(Boolean).join('    ');
      if (ans) children.push(new docx.Paragraph({ children: [new docx.TextRun({ text: ans, bold: true })] }));
      if (m.note) {
        children.push(new docx.Paragraph({ heading: docx.HeadingLevel.HEADING_3, children: [new docx.TextRun(t('备注'))] }));
        children.push(...paragraphsOf(m.note));
      }
    });
    const doc = new docx.Document({ creator: 'KnowPath SAT', title: name, sections: [{ children }] });
    const blob = await docx.Packer.toBlob(doc);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (name || 'mistakes').replace(/[\\/:*?"<>|]/g, '_') + '.docx';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    msg(t('已生成 Word 文件。如果没有开始下载，可以用“复制全部文字”。'));
  }
  window.MistakeExport = exportWord;
  function exportAll() {
    const list = load();
    if (!list.length) { msg(t('还没有上传过错题。')); return; }
    exportWord(list, t('我的错题本'));
  }
  async function copyAll() {
    const list = load();
    if (!list.length) { msg(t('还没有上传过错题。')); return; }
    const text = list.map((m) => `${m.title}\n\n${m.text}${m.note ? `\n\n${t('备注')}：${m.note}` : ''}`).join('\n\n----------\n\n');
    try { await navigator.clipboard.writeText(text); msg(t('已复制，可以粘贴到 Word 里。')); }
    catch { msg(t('浏览器不允许复制。')); }
  }

  // ---------- Google Drive（可选） ----------
  // 需要管理员在 Google Cloud 建 OAuth 客户端和 API key，填进 supabase-config.js 的 window.SAT_GOOGLE。
  // 没填就不显示按钮。只申请 drive.file 权限：只能读学生这次亲手选的文件。
  // 文件从 Google 下载到学生的浏览器，再按本地文件处理，不经过 KnowPath 的服务器。
  const G = window.SAT_GOOGLE || {};
  if (G.clientId && G.apiKey) {
    $('up-drive').hidden = false;
    $('up-privacy').textContent += ' ' + t('选 Google Drive 时，文件从 Google 直接下载到你的浏览器。');
  }
  let gReady = null, gToken = null;
  function gLoad() {
    if (!gReady) gReady = Promise.all([loadScript('https://apis.google.com/js/api.js'), loadScript('https://accounts.google.com/gsi/client')])
      .then(() => new Promise((ok) => gapi.load('picker', ok)))
      .catch((e) => { gReady = null; throw e; });
    return gReady;
  }
  function gAuth() {
    return new Promise((ok, fail) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: G.clientId, scope: 'https://www.googleapis.com/auth/drive.file',
        callback: (r) => (r.error ? fail(r) : ok(r.access_token)),
        error_callback: fail,
      });
      client.requestAccessToken({ prompt: gToken ? '' : 'consent' });
    });
  }
  $('up-drive').addEventListener('click', async () => {
    status(t('正在打开 Google Drive…'));
    try {
      await gLoad();
      gToken = await gAuth();
      const view = new google.picker.DocsView(google.picker.ViewId.DOCS).setMimeTypes('application/pdf,image/png,image/jpeg,image/webp,image/heic');
      const picker = new google.picker.PickerBuilder()
        .addView(view).setOAuthToken(gToken).setDeveloperKey(G.apiKey).setLocale(window.I18N?.lang?.() === 'zh' ? 'zh-CN' : 'en')
        .setCallback(async (d) => {
          if (d.action === google.picker.Action.CANCEL) { status(''); return; }
          if (d.action !== google.picker.Action.PICKED) return;
          const doc = d.docs[0];
          status(t('正在从 Google Drive 下载 {f}…', { f: doc.name }));
          try {
            const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.id)}?alt=media`, { headers: { Authorization: `Bearer ${gToken}` } });
            if (!r.ok) throw new Error(r.status);
            handleFile(new File([await r.blob()], doc.name, { type: doc.mimeType }));
          } catch { status(t('从 Google Drive 下载失败，请检查网络或文件权限后再试。')); }
        });
      if (G.appId) picker.setAppId(G.appId);
      picker.build().setVisible(true);
    } catch {
      status(t('Google Drive 没有打开。可以先把文件下载到设备上，再用“选择文件”。'));
    }
  });

  return { load, save, openEditor, exportWord, exportAll, copyAll, remove };
})();
