// 读网站内容：题库、模考文件、高频词表，以及管理员在 Supabase 里发布的模考和高频词（公开内容，不用登录）。
// 读不到时抛错，由调用的地方决定怎么提示。学生自己的数据不在这里：本机的在 store.js，云端的在 pilot.js。
window.Content = (() => {
  const json = async (url, opts) => {
    const r = await fetch(url, opts);
    if (!r.ok) throw new Error(r.status);
    return r.json();
  };
  const questions = async () => (await json('questions.json')).questions || [];
  const words = () => json('words.json?v=20261218');
  const testFile = (file) => json('tests/' + file);

  const cfg = () => window.SAT_SUPABASE || {};
  const remote = () => !!(cfg().url && cfg().key);
  const rest = (query, { signal } = {}) => json(`${cfg().url}/rest/v1/${query}`, { headers: { apikey: cfg().key }, signal });
  const publishedTests = (opts) => rest('mock_tests?select=id,title,summary&published=eq.true&order=updated_at.desc', opts);
  const remoteTest = async (id) => (await rest(`mock_tests?select=data&id=eq.${encodeURIComponent(id)}`))[0]?.data;

  // 换设备拉回来的模考、以及本机较早的模考只存了题目 id 和答案（slim）。要显示或重做时，从模考文件（没有就从题库 bank）把题目内容补回来。
  // 不改本机存的记录；读不到的题保持原样，由调用的地方处理。
  const files = new Map(); // 模考文件 → Map<题目 id, 题目>，同一个文件只读一次
  const loadFile = (file) => {
    if (!files.has(file)) {
      const p = (file.startsWith('remote:') ? remoteTest(file.slice(7)) : testFile(file)).then((d) => {
        const m = new Map();
        for (const s of d?.sections || []) for (const x of Object.values(s.modules || {})) for (const it of x.questions || []) {
          const q = it?.slot ? it.question : it;
          if (q && typeof q === 'object' && q.id) m.set(q.id, q);
        }
        return m;
      });
      files.set(file, p);
      p.catch(() => files.delete(file)); // 这次没读到，下次再试
    }
    return files.get(file);
  };
  async function fillQuestions(attempts, bank = []) {
    const missing = (d) => d?.q?.id && !d.q.question;
    const byId = new Map(bank.map((q) => [q.id, q]));
    return Promise.all(attempts.map(async (a) => {
      if (!(a?.detail || []).some(missing)) return a;
      let own = new Map();
      if (a.detail.some((d) => missing(d) && !byId.has(d.q.id)) && a.file && a.file !== 'preview') own = await loadFile(a.file).catch(() => own);
      return { ...a, detail: a.detail.map((d) => (missing(d) ? { ...d, q: { ...d.q, ...(own.get(d.q.id) || byId.get(d.q.id)) } } : d)) };
    }));
  }

  return { questions, words, testFile, fillQuestions, remote, rest, publishedTests, remoteTest };
})();
