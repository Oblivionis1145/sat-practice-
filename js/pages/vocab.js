// 单词页：查词、高频词、我的单词本、从 PDF 导入（vocab.html）的逻辑。
{
  const { $, esc, t } = Kit;
  const { KEYS } = Store;

  // ---------- 查词 ----------
  let current = null; // 当前查到的词

  async function search(word) {
    if (!word.trim()) return;
    $('result').innerHTML = '<p class="muted">正在查询…</p>';
    current = await WordKit.lookup(word);
    const near = current ? [] : await WordKit.similar(word);
    showResult(word, near);
  }

  function showResult(word, near = []) {
    if (!current) {
      $('result').innerHTML = `<div class="wcard">
        <p>${I18N.t('没有找到 “{w}”。', { w: esc(word) })}${I18N.t(near.length ? '你要找的是不是：' : '词库里还没有这个词，检查一下拼写？')}</p>
        ${near.length ? `<div class="suggest near">${near.map((w) => `<button type="button" data-w="${esc(w.word)}">${esc(w.word)} <span>${esc(w.zh)}</span></button>`).join('')}</div>` : ''}
      </div>`;
      return;
    }
    const saved = WordKit.has(current.word);
    $('result').innerHTML = `<div class="wcard">
      <div class="whead"><span class="wword">${esc(current.word)}</span><span class="pos">${esc(current.pos)}</span></div>
      ${Explain.wordHtml(current, { source: 'vocab' })}
      ${current.syn || current.cat ? `<p class="wsyn">${current.syn ? `<span class="muted">${I18N.t('同义词')}</span> ${esc(current.syn)}` : ''}${current.cat ? ` <span class="wcat">${esc(I18N.t(current.cat))}</span>` : ''}${current.list ? ` <span class="muted small">List ${current.list} · ${current.no}</span>` : ''}</p>` : ''}
      ${current.online && !current.zh ? `<label class="own">中文释义（自己填）<input type="text" id="own-zh" placeholder="例如：无处不在的"></label>` : ''}
      <button type="button" class="primary" id="add" ${saved ? 'disabled' : ''}>${saved ? '已在单词本' : '加入单词本'}</button>
    </div>`;
    if (!saved) {
      $('add').addEventListener('click', () => {
        const own = $('own-zh');
        WordKit.add({ ...current, zh: current.zh || (own ? own.value.trim() : '') });
        if (!WordKit.has(current.word)) { UI.toast(I18N.t('没能加入单词本：浏览器存储空间可能满了。'), { tone: 'error' }); return; }
        UI.toast(I18N.t('已加入单词本：{w}', { w: current.word }));
        $('add').disabled = true; $('add').textContent = '已在单词本';
        renderAll();
      });
    }
  }

  $('search-form').addEventListener('submit', (e) => { e.preventDefault(); search($('q').value); });

  // 输入联想：下拉列表，上下键选、回车查
  UI.autocomplete($('q'), {
    label: I18N.t('联想词'),
    source: async (q) => (await WordKit.suggest(q)).map((w) => ({ value: w.word, detail: w.zh })),
    onPick: (w) => search(w),
  });
  // 点“你要找的是不是”里的词
  $('result').addEventListener('click', (e) => {
    const b = e.target.closest('.near button'); if (!b) return;
    $('q').value = b.dataset.w; search(b.dataset.w);
  });

  $('random').addEventListener('click', async () => {
    const words = await WordKit.loadWords();
    if (!words.length) return;
    const w = words[Math.floor(Math.random() * words.length)].word;
    $('q').value = w; search(w);
  });

  // ---------- 单词本：高频词 / 我的单词本 ----------
  // 两边都是同样的表格：序号、单词、词性、英文释义、中文释义、同义词、分类。手机上每行变成一张小卡片
  let mode = 'both', tab = 'hf', hfShown = 60, hfList = 1, hfCat = '';
  mode = Store.raw(KEYS.wordbookMode) || 'both';
  tab = Store.raw(KEYS.wordbookTab) || (WordKit.book().length ? 'mine' : 'hf');
  hfList = Number(Store.raw(KEYS.wordbookList) ?? 1) || 0;
  if (location.hash === '#mine') tab = 'mine';
  const HINTS = {
    both: '',
    en: '自测模式：看英文想中文，点一行显示答案。',
    zh: '自测模式：看中文想英文，点一行显示答案。',
  };
  let HF = [], HFMAP = new Map();
  let editing = null, editFocus = 'zh'; // 正在编辑释义的词，打开时先聚焦哪个框
  const cats = () => WordKit.info().categories || [];
  const nLists = () => WordKit.info().lists || 0;

  // 表头：序号 单词 词性 英文释义 中文释义 同义词 分类
  const thead = () => `<li class="wthead" aria-hidden="true"><span class="c-no">${t('序号')}</span><span class="c-word">${I18N.lang() === 'en' ? 'Word' : '单词'}</span><span class="c-pos">${I18N.lang() === 'en' ? 'POS' : '词性'}</span><span class="c-en">${t('英文释义')}</span><span class="c-zh">${t('中文释义')}</span><span class="c-syn">${t('同义词')}</span><span class="c-cat">${t('分类')}</span><span class="c-act"></span></li>`;

  // 一行单词。kind = 'hf'（高频词，可以加入单词本）或 'mine'（我的单词本，可以编辑、删除）
  function card(w, kind, inBook, no, isHf) {
    if (kind === 'mine' && editing === w.word) return editCard(w, isHf);
    const W = esc(w.word);
    const action = kind === 'hf'
      ? `<button type="button" class="del add-btn" data-add="${W}" ${inBook ? 'disabled' : ''}>${inBook ? t('已加入') : t('加入')}</button>`
      : `<div class="wacts"><button type="button" class="del" data-edit="${W}" aria-label="${t('编辑')} ${W}">${t('编辑')}</button><button type="button" class="del" data-del="${W}" aria-label="${t('删除')} ${W}">${t('删除')}</button></div>`;
    // 我的单词本里没有中文释义的词：直接给一个「添加中文释义」，点了打开编辑
    const noZh = kind === 'mine'
      ? `<button type="button" class="wadd-zh" data-edit="${W}" data-focus="zh">${t('+ 添加中文释义')}</button>`
      : `<span class="muted">${t('（还没有中文释义）')}</span>`;
    return `<li class="witem wrow mode-${mode}${kind === 'mine' ? ' mine' : ''}" tabindex="0" data-w="${W}">
        <div class="c-no">${esc(no)}</div>
        <div class="c-word side en-side"><span class="wword">${W}</span>${kind === 'mine' && isHf ? ` <span class="hf-tag">${t('高频')}</span>` : ''}</div>
        <div class="c-pos pos">${esc(w.pos)}</div>
        <div class="c-en side en-side">${w.en ? `<p class="en">${esc(w.en)}</p>` : ''}</div>
        <div class="c-zh side zh-side"><p class="zh">${esc(w.zh) || noZh}</p></div>
        <div class="c-syn side en-side">${w.syn ? `<span class="wlabel">${t('同义词')}</span>${esc(w.syn)}` : ''}</div>
        <div class="c-cat">${w.cat ? `<span class="wcat">${esc(t(w.cat))}</span>` : ''}</div>
        <div class="c-act">${action}</div>
      </li>`;
  }
  // 编辑释义：这一行原地变成表单。回车保存，Esc 取消
  function editCard(w, isHf) {
    const W = esc(w.word);
    const opts = [...new Set([...cats(), w.cat].filter(Boolean))];
    return `<li class="witem wedit" data-w="${W}">
      <form class="wedit-form" data-save="${W}" autocomplete="off">
        <div class="wedit-head"><span class="wword">${W}</span>${isHf ? ` <span class="hf-tag">${t('高频')}</span>` : ''}</div>
        <div class="wedit-grid">
          <label class="wf-zh">${t('中文释义')}<input type="text" name="zh" value="${esc(w.zh)}" maxlength="200" placeholder="${t('例如：减弱；减少')}"></label>
          <label class="wf-pos">${t('词性')}<input type="text" name="pos" value="${esc(w.pos)}" maxlength="20" placeholder="v. / a."></label>
          <label class="wf-en">${t('英文释义')}<input type="text" name="en" value="${esc(w.en)}" maxlength="300" spellcheck="true"></label>
          <label class="wf-syn">${t('同义词')}<input type="text" name="syn" value="${esc(w.syn)}" maxlength="120" spellcheck="true" placeholder="${t('例如：lessen, decrease')}"></label>
          <label class="wf-cat">${t('分类')}<select name="cat"><option value="">${t('未分类')}</option>${opts.map((c) => `<option value="${esc(c)}" ${c === w.cat ? 'selected' : ''}>${esc(t(c))}</option>`).join('')}</select></label>
          <label class="wf-ex">${t('例句')}<textarea name="example" rows="2" maxlength="500" spellcheck="true">${esc(w.example)}</textarea></label>
        </div>
        <div class="row-actions">
          <button type="submit" class="primary">${t('保存')}</button>
          <button type="button" class="ghost" data-cancel>${t('取消')}</button>
          ${isHf ? `<span class="tip wedit-note">${t('只改你自己的单词本，高频词表不变。')}</span>` : ''}
        </div>
      </form>
    </li>`;
  }
  // 单词本里的词：自己没填的同义词、分类，用高频词表里的补上显示
  function mineView(w) {
    const h = HFMAP.get(w.word);
    if (!h) return w;
    return { ...w, syn: w.syn || h.syn || '', cat: w.cat || h.cat || '' };
  }
  function openEdit(word, focus = 'zh') {
    editing = word; editFocus = focus;
    renderBook();
    const li = $('book-list').querySelector('.wedit');
    if (!li) return;
    li.querySelectorAll('input, select, textarea').forEach((i) => UI.field(i));
    const f = li.querySelector(`[name="${focus}"]`) || li.querySelector('input');
    f.focus(); f.select?.();
    const r = li.getBoundingClientRect();
    if (r.top < 70 || r.bottom > innerHeight) li.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function closeEdit(word) {
    editing = null; renderBook();
    $('book-list').querySelector(`.witem[data-w="${CSS.escape(word)}"]`)?.focus({ preventScroll: true });
  }
  function saveEdit(form) {
    const word = form.dataset.save, d = new FormData(form);
    const patch = {};
    for (const k of WordKit.FIELDS) patch[k] = String(d.get(k) || '').replace(/\s+/g, ' ').trim();
    const old = WordKit.book().find((x) => x.word === word);
    // 分类没动、只是显示的是高频词表里的：不算改动，也不存进单词本
    const view = old ? mineView(old) : null;
    if (old && !old.cat && patch.cat === view.cat) patch.cat = '';
    if (old && !old.syn && patch.syn === view.syn) patch.syn = '';
    const same = old && Object.keys(patch).every((k) => (old[k] || '') === patch[k]);
    if (!same) WordKit.update(word, patch);
    const ok = same || WordKit.book().find((x) => x.word === word)?.zh === patch.zh;
    if (!ok) { UI.toast(t('没能保存：浏览器存储空间可能满了。'), { tone: 'error' }); return; }
    closeEdit(word);
    if (!same) {
      UI.toast(t('已保存：{w}', { w: word }));
      const li = $('book-list').querySelector(`.witem[data-w="${CSS.escape(word)}"]`);
      li?.classList.add('just-saved');
    }
  }
  function renderTabs() {
    document.querySelectorAll('.wtabs [role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    $('panel-hf').hidden = tab !== 'hf';
    $('panel-mine').hidden = tab !== 'mine';
    document.querySelectorAll('#mode-seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    $('mode-hint').textContent = HINTS[mode] ? t(HINTS[mode]) : '';
  }
  // list 和分类的下拉框（词表读出来以后才知道有几个 list）
  function renderPickers() {
    const n = nLists();
    if (hfList > n) hfList = n ? 1 : 0;
    $('hf-list-sel').innerHTML = `<option value="0">${t('全部 list')}</option>` + Array.from({ length: n }, (_, i) => `<option value="${i + 1}">List ${i + 1}</option>`).join('');
    $('hf-list-sel').value = String(hfList);
    $('hf-cat').innerHTML = `<option value="">${t('全部分类')}</option>` + cats().map((c) => `<option value="${esc(c)}">${esc(t(c))}</option>`).join('');
    $('hf-cat').value = hfCat;
  }
  function renderHf() {
    const mine = new Set(WordKit.book().map((w) => w.word));
    const q = $('hf-filter').value.trim().toLowerCase();
    // 搜索时找全部 list；不搜索时只看选中的 list
    let list = q ? HF.filter((w) => w.word.includes(q) || (w.zh || '').includes(q) || (w.en || '').toLowerCase().includes(q) || (w.syn || '').toLowerCase().includes(q))
      : hfList ? HF.filter((w) => w.list === hfList) : HF;
    if (hfCat) list = list.filter((w) => w.cat === hfCat);
    const showList = !!q || !hfList; // 跨 list 显示时，序号前面带上 list
    $('hf-count').textContent = HF.length ? t('{n} 个', { n: HF.length }) : '';
    $('hf-prev').disabled = !hfList || hfList <= 1 || !!q;
    $('hf-next').disabled = !hfList || hfList >= nLists() || !!q;
    $('hf-list-sel').disabled = !!q;
    $('hf-meta').textContent = !HF.length ? '' : q
      ? t('在全部 list 里找到 {n} 个词', { n: list.length })
      : (hfList ? t('List {l} · {n} 个词', { l: hfList, n: list.length }) : t('全部 list · {n} 个词', { n: list.length }));
    $('hf-list').innerHTML = list.length
      ? thead() + list.slice(0, hfShown).map((w) => card(w, 'hf', mine.has(w.word), showList && w.list ? `${w.list}-${w.no}` : (w.no ?? ''))).join('')
      : `<li class="empty">${t(HF.length ? '没有找到。' : '高频词还没加载出来。')}</li>`;
    $('hf-more').hidden = list.length <= hfShown;
  }
  function renderBook() {
    const list = WordKit.book();
    $('book-count').textContent = list.length ? t('{n} 个', { n: list.length }) : '';
    $('wb-fill').hidden = !list.some((w) => !w.en);
    if (!list.length) {
      $('book-list').innerHTML = `<li class="empty">${t('单词本还是空的。在「高频词」里点「加入」，查一个词点“加入单词本”，上传 PDF，或者做题时双击文章里的生词。')}</li>`;
      return;
    }
    // 序号按加入的先后：最早加入的是 1，最新加入的排在最上面
    $('book-list').innerHTML = thead() + list.map((w, i) => card(mineView(w), 'mine', true, list.length - i, HFMAP.has(w.word))).join('');
  }
  function renderAll() { renderTabs(); renderHf(); renderBook(); }
  function setList(n) {
    hfList = n; hfShown = 60;
    Store.setRaw(KEYS.wordbookList, String(n));
    $('hf-list-sel').value = String(n);
    renderHf();
  }
  $('hf-list-sel').addEventListener('change', (e) => setList(Number(e.target.value) || 0));
  $('hf-prev').addEventListener('click', () => { if (hfList > 1) setList(hfList - 1); });
  $('hf-next').addEventListener('click', () => { if (hfList < nLists()) setList(hfList + 1); });
  $('hf-cat').addEventListener('change', (e) => { hfCat = e.target.value; hfShown = 60; renderHf(); });

  document.querySelector('.wtabs').addEventListener('click', (e) => {
    const b = e.target.closest('[role=tab]'); if (!b) return;
    tab = b.dataset.tab;
    Store.setRaw(KEYS.wordbookTab, tab);
    renderTabs();
  });
  $('mode-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    mode = b.dataset.mode;
    Store.setRaw(KEYS.wordbookMode, mode);
    renderAll();
  });
  $('hf-filter').addEventListener('input', () => { hfShown = 60; renderHf(); });
  $('hf-more').addEventListener('click', () => { hfShown += 100; renderHf(); });
  for (const id of ['hf-list', 'book-list']) {
    $(id).addEventListener('click', (e) => {
      const add = e.target.closest('[data-add]');
      if (add) {
        const w = HF.find((x) => x.word === add.dataset.add); if (!w) return;
        WordKit.add(w); renderHf(); renderBook();
        document.querySelector(`[data-add="${CSS.escape(add.dataset.add)}"]`)?.classList.add('just-added'); // 加入成功：按钮弹一下
        if (WordKit.has(w.word)) UI.toast(t('已加入单词本：{w}', { w: w.word }));
        else UI.toast(t('没能加入单词本：浏览器存储空间可能满了。'), { tone: 'error' });
        return;
      }
      const del = e.target.closest('[data-del]');
      if (del) {
        // 先删掉，给 6 秒撤销
        const book = WordKit.book(), at = book.findIndex((x) => x.word === del.dataset.del), entry = book[at];
        if (editing === del.dataset.del) editing = null;
        WordKit.remove(del.dataset.del); renderBook(); renderHf();
        if (entry) UI.undo(t('已从单词本删除：{w}', { w: entry.word }), () => { WordKit.restore(entry, at); renderBook(); renderHf(); });
        return;
      }
      const ed = e.target.closest('[data-edit]');
      if (ed) { openEdit(ed.dataset.edit, ed.dataset.focus || 'zh'); return; }
      if (e.target.closest('[data-cancel]')) { closeEdit(editing); return; }
      if (e.target.closest('.wedit')) return;
      const item = e.target.closest('.witem');
      if (item) item.classList.toggle('reveal'); // 自测模式下点一下显示被遮住的一边
    });
    $(id).addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && e.target.closest('.wedit')) { e.preventDefault(); closeEdit(editing); return; }
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('witem')) { e.preventDefault(); e.target.classList.toggle('reveal'); }
    });
  }

  $('book-list').addEventListener('submit', (e) => { e.preventDefault(); saveEdit(e.target); });
  // 例句框里按回车（不按 Shift）也是保存
  $('book-list').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.tagName === 'TEXTAREA') { e.preventDefault(); e.target.form.requestSubmit(); }
  });

  // ---------- 上传 PDF 导入单词 ----------
  let picks = [];
  const wbDrop = UI.dropzone($('wb-drop'), $('wb-pdf'), { onFile: (file, dz) => importPdf(file, dz), onRemove: () => { picks = []; $('wb-import').hidden = true; } });
  async function importPdf(file, dz) {
    const st = (m) => { if (m) dz.progress(m); };
    try {
      const r = await PdfText.read(file, st, { langs: 'eng+chi_sim' });
      const { mode: m, words } = await WordKit.extract(r.text);
      const mine = new Set(WordKit.book().map((w) => w.word));
      picks = words.map((w) => ({ ...w, inBook: mine.has(w.word), on: !mine.has(w.word) && (m === 'list' || w.hf) }));
      if (!picks.length) { dz.fail(t(r.ocrFailed ? '扫描页的文字识别失败（需要联网），没找到单词。' : '没在这个 PDF 里找到单词。')); return; }
      dz.done(r.ocrFailed ? t('有几页是扫描图片，文字识别失败（需要联网），只读了有文字的页。') : t('读取完成，请在下面勾选要加入的单词。'));
      $('wb-import-title').textContent = m === 'list'
        ? t('从「{f}」读到 {n} 个单词（单词表）', { f: file.name, n: picks.length })
        : t('从「{f}」挑出 {n} 个比较难的词，高频词已经勾上', { f: file.name, n: picks.length });
      renderPicks();
      $('wb-import').hidden = false;
      $('wb-import').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { dz.fail(t('这个 PDF 读不了：') + err.message); }
  }
  function renderPicks() {
    $('wb-pick').innerHTML = picks.map((w, i) => `<li><label>
      <input type="checkbox" data-i="${i}" ${w.on ? 'checked' : ''} ${w.inBook ? 'disabled' : ''}>
      <b>${esc(w.word)}</b> <span class="pos">${esc(w.pos)}</span>
      ${w.hf ? `<span class="hf-tag">${t('高频')}</span>` : ''}${w.inBook ? `<span class="muted small">${t('已在单词本')}</span>` : ''}
      <span class="wdef">${esc(w.zh)}${w.zh && w.en ? ' · ' : ''}${esc(w.en)}${!w.zh && !w.en ? `<span class="muted">${t('（没有释义，加入后可以点「补全英文释义」）')}</span>` : ''}</span>
    </label></li>`).join('');
    $('wb-add').textContent = t('加入选中的 {n} 个单词', { n: picks.filter((w) => w.on && !w.inBook).length });
  }
  $('wb-pick').addEventListener('change', (e) => { const i = e.target.dataset.i; if (i != null) { picks[i].on = e.target.checked; renderPicks(); } });
  $('wb-all').addEventListener('click', () => { picks.forEach((w) => (w.on = !w.inBook)); renderPicks(); });
  $('wb-none').addEventListener('click', () => { picks.forEach((w) => (w.on = false)); renderPicks(); });
  $('wb-cancel').addEventListener('click', () => { picks = []; $('wb-import').hidden = true; wbDrop.clear(); });
  $('wb-add').addEventListener('click', () => {
    const n = WordKit.addMany(picks.filter((w) => w.on && !w.inBook));
    picks = []; $('wb-import').hidden = true;
    $('wb-status').textContent = ''; UI.toast(t('加入了 {n} 个单词。', { n })); wbDrop.clear();
    renderBook(); renderHf();
  });
  $('wb-fill').addEventListener('click', async () => {
    $('wb-fill').disabled = true;
    await WordKit.fillDefinitions(40, (i, n) => ($('wb-status').textContent = t('正在查英文释义 {i} / {n}…', { i, n })));
    $('wb-fill').disabled = false;
    $('wb-status').textContent = t('查完了。查不到的词可以自己补充。');
    renderBook();
  });

  renderAll();
  WordKit.loadWords().then((w) => { HF = w; HFMAP = new Map(); for (const x of w) if (!HFMAP.has(x.word)) HFMAP.set(x.word, x); renderPickers(); renderHf(); renderBook(); });
}
