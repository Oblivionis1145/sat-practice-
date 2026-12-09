// 读取 PDF 里的文字：有文字层的直接读，扫描页用 Tesseract.js 识别（需要联网，第一次要下载识别模型）。
// 用法：const { text, pages, scanned, ocrFailed } = await PdfText.read(file, (msg) => 显示进度, { langs: 'eng+chi_sim' })
// 需要先加载 vendor/pdf.min.js。
window.PdfText = (() => {
  const t = (s, v) => (window.I18N ? I18N.t(s, v) : s.replace(/\{(\w+)\}/g, (m, k) => (v && v[k] !== undefined ? v[k] : m)));
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

  function loadScript(src) {
    return new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
  }

  async function read(file, status = () => {}, opts = {}) {
    if (!window.pdfjsLib) throw new Error(t('PDF 组件加载失败，请刷新页面再试。'));
    status(t('正在读取 {f}…', { f: file.name }));
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), cMapUrl: 'vendor/cmaps/', cMapPacked: true }).promise;
    const pages = [], scanned = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      const text = tc.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim();
      if (text.replace(/\s/g, '').length < 20) scanned.push(i);
      pages.push({ page, text });
      status(t('正在读取第 {i} / {n} 页…', { i, n: pdf.numPages }));
    }
    let ocrFailed = false;
    if (scanned.length) {
      status(t('第 {p} 页看起来是扫描图片，正在做文字识别（OCR），第一次需要下载识别模型，请稍等…', { p: scanned.join(', ') }));
      try {
        if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
        const worker = await Tesseract.createWorker(opts.langs || 'eng');
        try {
          for (const n of scanned) {
            const page = pages[n - 1].page;
            const viewport = page.getViewport({ scale: 2 });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width; canvas.height = viewport.height;
            await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
            pages[n - 1].text = (await worker.recognize(canvas)).data.text.trim();
            status(t('已识别第 {n} 页…', { n }));
          }
        } finally { await worker.terminate(); }
      } catch { ocrFailed = true; }
    }
    return { text: pages.map((p) => p.text).join('\n\n'), pages: pdf.numPages, scanned, ocrFailed };
  }
  return { read };
})();
