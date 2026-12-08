// 单词功能的公共代码：查词 + 单词本。查词页和做题页都会用到。
// 用法：WordKit.lookup('abate').then(...)、WordKit.book()、WordKit.add(entry)、WordKit.remove(word)
window.WordKit = (() => {
  const BOOK_KEY = 'sat-wordbook-v1';
  let wordsPromise = null;

  // 读取本地词库 words.json（只读一次）
  function loadWords() {
    if (!wordsPromise) {
      wordsPromise = fetch('words.json')
        .then((r) => r.json())
        .then((d) => d.words || [])
        .catch(() => []);
    }
    return wordsPromise;
  }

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
    for (const c of candidates(w)) {
      const hit = words.find((x) => x.word === c);
      if (hit) return hit;
    }
    const inBook = book().find((x) => x.word === w);
    if (inBook) return inBook;
    return onlineLookup(w);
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
  function book() {
    try { return JSON.parse(localStorage.getItem(BOOK_KEY)) || []; } catch { return []; }
  }
  function save(list) {
    try { localStorage.setItem(BOOK_KEY, JSON.stringify(list)); } catch { /* 不能存储时忽略 */ }
  }
  function has(word) { return book().some((x) => x.word === word); }
  function add(entry) {
    if (!has(entry.word) && window.Goals) Goals.log('words'); // 学习目标：新单词 +1
    const list = book().filter((x) => x.word !== entry.word);
    list.unshift({ word: entry.word, pos: entry.pos || '', en: entry.en || '', zh: entry.zh || '', example: entry.example || '', added: Date.now() });
    save(list);
  }
  function remove(word) { save(book().filter((x) => x.word !== word)); }

  return { loadWords, lookup, suggest, similar, book, has, add, remove };
})();
