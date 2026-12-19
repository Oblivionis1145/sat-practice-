// 读 Word（.docx）文件：按顺序取出段落文字、表格和图片，不需要第三方库。
// .docx 是一个 zip 包，正文在 word/document.xml，图片在 word/media/。
// 用法：const items = await DocxRead.read(file)
//   → [{ type: 'text', text }, { type: 'image', blob, name }]，顺序和文档里一样。
// 加了下划线的文字会写成 __文字__（网站的「同词同义」题用这个格式加下划线）。
(() => {
  const td = new TextDecoder();

  // 读 zip 的中央目录，返回 { 文件名: { method, offset, csize } }
  function listZip(buf) {
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 .docx 文件');
    const n = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const out = {};
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const offset = dv.getUint32(p + 42, true);
      out[td.decode(new Uint8Array(buf, p + 46, nlen))] = { method, offset, csize };
      p += 46 + nlen + xlen + clen;
    }
    return out;
  }
  async function unzip(buf, entry) {
    const dv = new DataView(buf);
    const start = entry.offset + 30 + dv.getUint16(entry.offset + 26, true) + dv.getUint16(entry.offset + 28, true);
    const raw = new Uint8Array(buf, start, entry.csize);
    if (entry.method === 0) return raw.slice();
    if (entry.method !== 8) throw new Error('不支持的压缩方式');
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

  async function read(file) {
    const buf = await file.arrayBuffer();
    const zip = listZip(buf);
    if (!zip['word/document.xml']) throw new Error('这个文件里没有 Word 正文');
    const xml = new DOMParser().parseFromString(td.decode(await unzip(buf, zip['word/document.xml'])), 'application/xml');
    const rels = {};
    if (zip['word/_rels/document.xml.rels']) {
      const rx = new DOMParser().parseFromString(td.decode(await unzip(buf, zip['word/_rels/document.xml.rels'])), 'application/xml');
      for (const r of rx.getElementsByTagName('Relationship')) rels[r.getAttribute('Id')] = r.getAttribute('Target');
    }
    const items = [];
    let text = [];
    const flush = () => { const t = text.join('\n').replace(/\n{3,}/g, '\n\n').trim(); if (t) items.push({ type: 'text', text: t }); text = []; };
    const imgs = [];

    const runText = (r) => {
      let s = '';
      for (const c of r.childNodes) {
        if (c.namespaceURI !== W) continue;
        if (c.localName === 't') s += c.textContent;
        else if (c.localName === 'tab') s += '\t';
        else if (c.localName === 'br' || c.localName === 'cr') s += '\n';
      }
      const u = r.getElementsByTagNameNS(W, 'u')[0];
      const under = u && !/^(none|0|false)$/i.test(u.getAttributeNS(W, 'val') || u.getAttribute('w:val') || '');
      return { s, under };
    };
    const imageIds = (node) => {
      const ids = [];
      for (const b of node.getElementsByTagName('*')) {
        if (b.localName === 'blip') ids.push(b.getAttributeNS(R, 'embed') || b.getAttribute('r:embed'));
        else if (b.localName === 'imagedata') ids.push(b.getAttributeNS(R, 'id') || b.getAttribute('r:id'));
      }
      return ids.filter(Boolean);
    };
    const paraText = (p) => {
      let line = '', open = false;
      for (const r of p.getElementsByTagNameNS(W, 'r')) {
        const { s, under } = runText(r);
        if (!s) continue;
        if (under && s.trim() && !open) { line += '__'; open = true; }
        if (!under && open) { line = line.replace(/(\s*)$/, '__$1'); open = false; }
        line += s;
      }
      if (open) line = line.replace(/(\s*)$/, '__$1');
      return line;
    };
    const pushImages = (node) => {
      for (const id of imageIds(node)) {
        const target = rels[id]; if (!target) continue;
        const path = target.startsWith('/') ? target.slice(1) : 'word/' + target.replace(/^\.\//, '');
        const ext = path.split('.').pop().toLowerCase();
        if (!MIME[ext] || !zip[path]) continue; // emf/wmf 这类矢量图浏览器显示不了，跳过
        flush();
        const item = { type: 'image', name: path.split('/').pop(), blob: null };
        items.push(item);
        imgs.push(unzip(buf, zip[path]).then((bytes) => { item.blob = new Blob([bytes], { type: MIME[ext] }); }));
      }
    };

    const body = xml.getElementsByTagNameNS(W, 'body')[0];
    for (const el of body ? body.children : []) {
      if (el.localName === 'p') {
        const t = paraText(el);
        if (t.trim()) text.push(t);
        pushImages(el);
      } else if (el.localName === 'tbl') {
        for (const tr of el.getElementsByTagNameNS(W, 'tr')) {
          const cells = [...tr.getElementsByTagNameNS(W, 'tc')].map((tc) => [...tc.getElementsByTagNameNS(W, 'p')].map(paraText).join(' ').trim());
          if (cells.some(Boolean)) text.push(cells.join(' | '));
        }
        pushImages(el);
      } else if (el.localName === 'sdt') {
        for (const p of el.getElementsByTagNameNS(W, 'p')) { const t = paraText(p); if (t.trim()) text.push(t); pushImages(p); }
      }
    }
    flush();
    await Promise.all(imgs);
    return items.filter((it) => it.type === 'text' || it.blob);
  }

  window.DocxRead = { read };
})();
