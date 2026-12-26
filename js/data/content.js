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

  return { questions, words, testFile, remote, rest, publishedTests, remoteTest };
})();
