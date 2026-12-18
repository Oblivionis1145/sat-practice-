// 单词功能的公共代码：查词 + 高频词 + 单词本。查词页、做题页和管理员后台都会用到。
// 用法：WordKit.lookup('abate').then(...)、WordKit.loadWords()（高频词）、WordKit.book()、WordKit.add(entry)、WordKit.remove(word)
// 高频词：网站自带的 words.json（52 个 list，每个词有 list、no 序号、词性、英文释义、中文释义、同义词 syn、分类 cat）。
// 管理员在后台改过的释义存在 Supabase 的 vocab_words 表，读出来后按单词盖在 words.json 上（list、序号、同义词、分类仍以 words.json 为准）。
// 我的单词本：现在存在浏览器 localStorage（sat-wordbook-v1）；以后有学生账号后同步到 user_words 表。
window.WordKit = (() => {
  const BOOK_KEY = 'sat-wordbook-v1';
  let wordsPromise = null;
  let wordsSource = 'local';

  // 从 Supabase 读高频词（超过 1000 个时分页读）
  async function remoteWords() {
    const cfg = window.SAT_SUPABASE;
    if (!cfg || !cfg.url || !cfg.key) return null;
    const out = [];
    for (let offset = 0; offset < 20000; offset += 1000) {
      const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 6000);
      try {
        const r = await fetch(`${cfg.url}/rest/v1/vocab_words?select=word,pos,en,zh,example&order=word.asc&limit=1000&offset=${offset}`, { headers: { apikey: cfg.key }, signal: ctrl.signal });
        if (!r.ok) return null;
        const rows = await r.json();
        out.push(...rows);
        if (rows.length < 1000) break;
      } catch { return null; } finally { clearTimeout(tm); }
    }
    return out.length ? out : null;
  }
  // 网站自带的高频词表
  let meta = { lists: 0, categories: [] };
  const localWords = () => fetch('words.json?v=20261218').then((r) => r.json()).then((d) => {
    meta = { lists: d.lists || 0, categories: d.categories || [] };
    return d.words || [];
  }).catch(() => []);
  // 高频词（只读一次）：words.json 为底，后台改过的释义按单词覆盖上去；后台新加、words.json 里没有的词排在最后
  function loadWords() {
    if (!wordsPromise) {
      wordsPromise = Promise.all([localWords(), remoteWords().catch(() => null)]).then(([local, rows]) => {
        if (!rows) return local;
        wordsSource = 'remote';
        const byWord = new Map(rows.map((r) => [r.word, r]));
        const out = local.map((w) => {
          const r = byWord.get(w.word); if (!r) return w;
          byWord.delete(w.word);
          const o = { ...w };
          for (const k of ['pos', 'en', 'zh', 'example']) if (r[k]) o[k] = r[k];
          return o;
        });
        return out.concat([...byWord.values()]);
      }).catch(() => []);
    }
    return wordsPromise;
  }
  // 高频词表的 list 数和分类（loadWords 之后才有）
  const info = () => meta;
  // 某个词在高频词表里的那一条（同一个词出现在两个 list 时取第一个）
  async function hfEntry(word) { return (await loadWords()).find((x) => x.word === word) || null; }
  const source = () => wordsSource;

  // 简单的词形还原：devices → device，studied → study，running → run
  function candidates(w) {
    const list = [w];
    if (w.endsWith('ies')) list.push(w.slice(0, -3) + 'y');
    if (w.endsWith('es')) list.push(w.slice(0, -2));
    if (w.endsWith('s')) list.push(w.slice(0, -1));
    if (w.endsWith('ied')) list.push(w.slice(0, -3) + 'y');
    if (w.endsWith('ed')) list.push(w.slice(0, -2), w.slice(0, -1));
    if (w.endsWith('ing')) list.push(w.slice(0, -3), w.slice(0, -3) + 'e');
    return list;
  }

  // 在线英英词典（免费、不需要密钥）。只有英文释义，没有中文。
  // 注意：在 Claude 的预览页面里访问不了外部网站，上线到 GitHub Pages 后才能用。
  function onlineLookup(w) {
    return fetch('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(w))
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const m = data && data[0] && data[0].meanings && data[0].meanings[0];
        if (!m) return null;
        const d = m.definitions[0] || {};
        return { word: data[0].word, pos: m.partOfSpeech || '', en: d.definition || '', zh: '', example: d.example || '', online: true };
      })
      .catch(() => null);
  }

  // 查词：先查本地词库，查不到再在线查。返回 { word, pos, en, zh, example } 或 null
  async function lookup(raw) {
    const w = String(raw || '').trim().toLowerCase().replace(/[^a-z-]/g, '');
    if (!w) return null;
    const words = await loadWords();
    const mine = book();
    for (const c of candidates(w)) {
      const hit = words.find((x) => x.word === c);
      if (hit) return withMine(hit, mine);
    }
    const inBook = mine.find((x) => x.word === w);
    if (inBook) return inBook;
    return onlineLookup(w);
  }

  // 学生在单词本里改过的释义优先：词库的词如果也在单词本里，用单词本里填了的字段
  function withMine(hit, mine = book()) {
    const own = mine.find((x) => x.word === hit.word);
    if (!own) return hit;
    const out = { ...hit };
    for (const k of FIELDS) if (own[k]) out[k] = own[k];
    return out;
  }

  // 输入时的联想：本地词库里以输入开头的词
  async function suggest(prefix, n = 8) {
    const p = String(prefix || '').trim().toLowerCase();
    if (!p) return [];
    const words = await loadWords();
    return words.filter((x) => x.word.startsWith(p)).slice(0, n);
  }

  // ---------- 拼写纠错 ----------
  // 编辑距离：把 a 改成 b 最少要几步（增、删、改一个字母，或交换相邻两个字母都算 1 步）
  function distance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[a.length][b.length];
  }

  // 找拼写相近的词（本地词库 + 单词本），最多 n 个，越像越靠前
  async function similar(raw, n = 5) {
    const w = String(raw || '').trim().toLowerCase().replace(/[^a-z-]/g, '');
    if (!w) return [];
    const pool = [...(await loadWords()), ...book()];
    const seen = new Set();
    const limit = Math.max(2, Math.floor(w.length / 3)); // 长词允许多错几个字母
    return pool
      .filter((x) => !seen.has(x.word) && seen.add(x.word))
      .map((x) => ({ ...x, dist: distance(w, x.word) }))
      .filter((x) => x.dist <= limit)
      .sort((a, b) => a.dist - b.dist || a.word.localeCompare(b.word))
      .slice(0, n);
  }

  // ---------- 单词本（存在浏览器 localStorage） ----------
  // 每个词的字段和高频词表一样：词性、英文释义、中文释义、同义词、分类，外加例句
  const FIELDS = ['pos', 'en', 'zh', 'syn', 'cat', 'example'];
  const pick = (e) => Object.fromEntries(FIELDS.map((k) => [k, String(e[k] || '')]));
  function book() {
    try { return JSON.parse(localStorage.getItem(BOOK_KEY)) || []; } catch { return []; }
  }
  function save(list) {
    try { localStorage.setItem(BOOK_KEY, JSON.stringify(list)); } catch { /* 不能存储时忽略 */ }
  }
  function has(word) { return book().some((x) => x.word === word); }
  // 试点学生登录时，单词本的每次变化也记一条上传（pilot.js，换设备时用它恢复单词本）
  const sync = (e) => { try { window.Pilot?.recordVocab?.(e); } catch { /* 忽略 */ } };
  function add(entry) {
    if (!has(entry.word) && window.Goals) Goals.log('words'); // 学习目标：新单词 +1
    const list = book().filter((x) => x.word !== entry.word);
    const w = { word: entry.word, ...pick(entry), added: Date.now() };
    list.unshift(w);
    save(list);
    sync({ action: 'add', ...w, at: w.added });
  }
  function remove(word) { save(book().filter((x) => x.word !== word)); sync({ action: 'remove', word }); }
  // 撤销删除：原样放回原来的位置，不重复计入「新单词」目标；账号同步时重新记一次「加入」
  function restore(entry, index = 0) {
    const list = book().filter((x) => x.word !== entry.word);
    list.splice(Math.min(index, list.length), 0, entry);
    save(list);
    sync({ action: 'add', ...entry, at: Date.now() });
  }
  // 一次加很多个（PDF 导入用）。已经在单词本里的只补空的释义，不重复加
  function addMany(entries) {
    const list = book(), at = Date.now(), changed = [];
    let added = 0;
    for (const e of entries) {
      const old = list.find((x) => x.word === e.word);
      if (old) {
        let filled = false;
        for (const k of FIELDS) if (!old[k] && e[k]) { old[k] = e[k]; filled = true; }
        if (filled) changed.push(old);
        continue;
      }
      const w = { word: e.word, ...pick(e), added: at };
      list.unshift(w); changed.push(w);
      added++;
    }
    save(list);
    for (const w of changed) sync({ action: 'add', ...w, at: Date.now() });
    if (added && window.Goals) Goals.log('words', added);
    return added;
  }
  function update(word, patch) {
    const list = book(), w = list.find((x) => x.word === word);
    if (w) { Object.assign(w, patch); save(list); sync({ action: 'add', ...w, at: Date.now() }); }
  }
  // 补释义：单词本里没有英文释义的词，去在线词典查（一次最多 n 个，慢慢查，不占满网络）
  async function fillDefinitions(n = 40, onProgress = () => {}) {
    const todo = book().filter((x) => !x.en).slice(0, n);
    let done = 0;
    for (const w of todo) {
      const hit = await onlineLookup(w.word);
      if (hit) update(w.word, { en: hit.en, pos: w.pos || hit.pos, example: w.example || hit.example });
      onProgress(++done, todo.length);
    }
    return done;
  }

  // ---------- 从文字里找单词（PDF 导入用） ----------
  // 两种情况：
  // 1. 单词表：每行「单词 (词性) 释义」，比如 "abate (v.) 减弱"、"abate - to become less intense"、"abate, v., 减弱"
  // 2. 普通文章：挑出比较难的词（5 个字母以上、不在常用词表里），高频词表里有的排在前面
  const CJK = /[\u3400-\u9fff]/;
  const POS_WORD = /^(?:n|v|vt|vi|adj|adv|prep|conj|pron|int|phr|a|ad)\.?(?:\s*[/&]\s*(?:n|v|vt|vi|adj|adv|prep|conj|pron|int|phr|a|ad)\.?)*$/i;
  const WORD_TOKEN = /^[A-Za-z][A-Za-z'’-]*$/;
  const COMMON = new Set(('about above across actually after again against almost alone along already also although always among another answer anyone anything around asked away basic became because become before began begin behind being believe below best better between beyond black board body book both bring brought build built business called came cannot carry cause center certain change children city class clear close come common complete could country course cover cross current dark daily decide deep develop different direction does done door down draw during each early earth easy either else enough even evening ever every example face fact family father feel field figure final find fine first follow food force form found four free friend from front full further game gave general give given going good great green ground group grow half hand happen hard have head hear heard heart heavy help here high himself history hold home hour house however human hundred idea important include inside instead interest into itself just keep kind knew know known land large last late later learn least leave left less letter level life light like line list little live local long look lose love made main major make many mark matter mean means might mind minute miss model money month more morning most mother move much music must name nation natural near need never next night nothing notice number often once only open order other others outside over own page paper part past people perhaps person place plan plant play point possible power present pretty problem produce program provide public pull question quite rather reach read ready real really reason receive record remember report rest result return right river road room round rule said same school second seem seen sense series serve several shall shape short should show side simple since single small social some something sometimes soon sound south space special stand start state still stood story street strong study such sure system table take taken talk tell than that their them then there these they thing think third this those though thought three through time today together told took toward town tree true turn under until upon used using usually very voice walk want watch water week well went were west what when where whether which while white whole whose will with within without woman women word words work world would write written wrong year years young your yourself student students teacher researchers research researcher study studies text texts passage author authors claim scientist scientists data table graph which choice following based according committee decision member experiment finding earlier eventually initially another because during including several various example percent percentage number result process possible people person problem information important however therefore although whereas though while since until itself themselves himself herself someone something everything everyone nothing anything morning evening summer winter spring autumn water animal plant years months weeks hours minutes seconds').split(' '));

  function cleanLine(l) {
    return l.replace(/^\s*(?:\d{1,4}\s*[.)、]\s*|[•·▪●■◦*]\s*|[-–]\s+)/, '').replace(/[  ]+/g, ' ').trim();
  }
  // 把释义分成中文、英文释义和例句：含中文的部分算中文释义；英文里出现这个单词本身的算例句
  function splitDef(word, def, e) {
    const runs = def.match(/[㐀-鿿][^A-Za-z]*|[A-Za-z][^㐀-鿿]*/g) || [];
    const stem = word.split(' ')[0].toLowerCase().slice(0, Math.max(4, word.length - 2));
    const zh = [], en = [], ex = [];
    for (const r0 of runs) {
      const r = r0.trim().replace(/^[;；,，:：]\s*|[;；,，]\s*$/g, '').trim();
      if (!r) continue;
      if (CJK.test(r)) { zh.push(r); continue; }
      // 英文部分按分号或句号再拆开：释义和例句常常写在一起
      for (const piece of r.split(/\s*;\s*|(?<=[.!?])\s+(?=[A-Z])/)) {
        const x = piece.trim(); if (!x) continue;
        if (x.toLowerCase().includes(stem) && x.split(' ').length >= 3) ex.push(x); else en.push(x);
      }
    }
    e.zh = zh.join('；'); e.en = en.join('; '); e.example = ex.join(' ');
    return e;
  }
  const POS_START = /^((?:n|v|vt|vi|adj|adv|prep|conj|pron|int|phr|a|ad)\.(?:\s*[/&]\s*(?:n|v|vt|vi|adj|adv|prep|conj|pron|int|phr|a|ad)\.)*)\s*/i;
  function parseLine(l) {
    // 表格或 CSV：单词 , 词性 , 英文释义 , 中文
    if (/\t|\|/.test(l) || (/[,，]/.test(l) && CJK.test(l))) {
      const cells = l.split(/\t|\s*\|\s*|\s*[,，]\s*/).map((x) => x.trim()).filter(Boolean);
      if (cells.length >= 2 && /^[A-Za-z][A-Za-z'’ -]{0,40}$/.test(cells[0]) && cells[0].split(' ').length <= 4) {
        const e = { word: cells[0], pos: '', en: '', zh: '', example: '' };
        const stem = e.word.toLowerCase().slice(0, Math.max(4, e.word.length - 2));
        for (const c of cells.slice(1)) {
          if (!e.pos && POS_WORD.test(c)) e.pos = c;
          else if (CJK.test(c)) e.zh = e.zh ? e.zh + '；' + c : c;
          else if (c.toLowerCase().includes(stem) && c.split(' ').length >= 3) e.example = c;
          else e.en = e.en ? e.en + '; ' + c : c;
        }
        if (e.zh || e.en) return e;
      }
    }
    // 「单词 (词性) 分隔符 释义」：单词可以是 1 到 4 个词的短语，先试长的
    const toks = l.split(' ');
    for (let n = Math.min(4, toks.length - 1); n >= 1; n--) {
      const head = toks.slice(0, n), last = head[n - 1].replace(/[:：=]$/, '');
      const glued = last !== head[n - 1]; // 冒号直接粘在单词后面，比如 "give rise to:"
      if (!head.slice(0, -1).every((x) => WORD_TOKEN.test(x)) || !WORD_TOKEN.test(last)) continue;
      let rest = toks.slice(n).join(' ');
      let pos = '';
      const pm = rest.match(/^[(（[]\s*([^)）\]]{1,15})\s*[)）\]]\s*/) || rest.match(POS_START);
      if (pm && POS_WORD.test(pm[1].trim())) { pos = pm[1].trim(); rest = rest.slice(pm[0].length); }
      const sm = rest.match(/^([:：\-–—=|])\s*/);
      const sep = glued || !!sm;
      if (sm) rest = rest.slice(sm[0].length);
      rest = rest.trim();
      if (!rest) continue;
      // 只有「有分隔符」「有词性」或「释义以中文开头」时才算单词表的一行，避免把文章里的句子当成单词
      if (!(sep || pos || CJK.test(rest[0]))) continue;
      const word = [...head.slice(0, -1), last].join(' ');
      return splitDef(word, rest, { word, pos, en: '', zh: '', example: '' });
    }
    return null;
  }
  const lemma = (w, known) => {
    for (const c of candidates(w)) if (known.has(c)) return c;
    // 不认识的词只去掉最常见的复数 -s（experiments → experiment）；-ss、-us、-is、-ics（physics）等不动
    if (w.length >= 6 && /[^aeiousy]s$/.test(w) && !/ics$/.test(w)) return w.slice(0, -1);
    return w;
  };
  // 返回 [{ word, pos, en, zh, example, from: 'list'|'text', hf: 是否高频词, count }]
  // hfList：后台传入刚读出的高频词，避免用到缓存的旧数据
  async function extract(text, { maxText = 200, hfList = null } = {}) {
    hfList = hfList || await loadWords().catch(() => []);
    const hf = new Map(hfList.map((w) => [w.word, w]));
    const lines = String(text || '').replace(/\r/g, '').split('\n').map(cleanLine).filter(Boolean);
    const listed = [], rest = [];
    for (const l of lines) {
      const e = l.length <= 300 ? parseLine(l) : null;
      if (e) listed.push(e); else rest.push(l);
    }
    const out = new Map();
    const put = (e, from) => {
      const word = e.word.toLowerCase().replace(/[’]/g, "'").trim();
      if (!/^[a-z][a-z' -]{1,47}$/.test(word)) return;
      const h = hf.get(word);
      const cur = out.get(word);
      if (cur) { cur.count++; for (const k of ['pos', 'en', 'zh']) if (!cur[k] && e[k]) cur[k] = e[k]; return; }
      out.set(word, { word, pos: e.pos || h?.pos || '', en: e.en || h?.en || '', zh: e.zh || h?.zh || '', example: e.example || h?.example || '', from, hf: !!h, count: 1 });
    };
    listed.forEach((e) => put(e, 'list'));
    // 单词表为主的文件就不再从正文里挑词（标题、页眉会混进来）
    const listMode = listed.length >= 5 && listed.length >= rest.length * 0.5;
    if (!listMode) {
      const counts = new Map();
      const capsOnly = new Map(); // 只以大写出现的多半是人名地名
      for (const l of rest) {
        for (const m of l.matchAll(/[A-Za-z][a-z]+(?:-[a-z]+)?/g)) {
          const raw = m[0], w = raw.toLowerCase();
          if (w.length < 5 || candidates(w).some((c) => COMMON.has(c))) continue;
          const lw = lemma(w, hf);
          counts.set(lw, (counts.get(lw) || 0) + 1);
          capsOnly.set(lw, (capsOnly.get(lw) ?? true) && raw[0] !== w[0]);
        }
      }
      [...counts.entries()]
        .filter(([w]) => !capsOnly.get(w) || hf.has(w))
        .sort((a, b) => (hf.has(b[0]) - hf.has(a[0])) || b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, maxText)
        .forEach(([w, n]) => { if (!out.has(w)) { put({ word: w }, 'text'); out.get(w).count = n; } });
    }
    return { mode: listMode ? 'list' : 'text', words: [...out.values()] };
  }

  return { FIELDS, loadWords, info, hfEntry, source, lookup, suggest, similar, book, has, add, addMany, update, remove, restore, fillDefinitions, extract, parseLine };
})();
