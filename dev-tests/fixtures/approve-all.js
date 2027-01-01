// 只给自动测试用：假装全部题目都人工审核过，这样能测诊断、模考和掌握验证的流程。
// 在浏览器里把 reviewed.js、questions.json、tests/*.json 换成「已审核」的版本，不改仓库里的文件。
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '../..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
// except(q) 返回 true 的题保持草稿
function data(except = () => false) {
  const files = { 'questions.json': read('questions.json') }, questions = {}, tests = {};
  const mark = (q) => { if (q && typeof q === 'object' && q.id && !except(q)) { q.status = 'reviewed'; questions[q.id] = 0; } };
  files['questions.json'].questions.forEach(mark);
  const list = read('tests/index.json').tests, demo = [];
  for (const t of list) {
    files['tests/' + t.file] = read('tests/' + t.file);
    for (const s of files['tests/' + t.file].sections) for (const m of Object.values(s.modules)) for (const q of m.questions) { const x = q?.slot ? q.question : q; mark(x); if (/^demo-/.test(x?.id || '')) demo.push(x); }
  }
  // 每套题几道、几道审核过：和 question-bank/approve.js 用同一个函数
  const ctx = vm.createContext({ SAT_REVIEWED: { questions, tests: {} } }); ctx.window = ctx;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/data/eligibility.js'), 'utf8'), ctx);
  const qs = files['questions.json'].questions, bank = Object.fromEntries(qs.map((q) => [q.id, q]));
  for (const t of list) tests[t.file] = { kind: t.diagnostic ? 'diagnostic' : t.demo ? 'demo' : 'full', ...ctx.Eligibility.inspect(files['tests/' + t.file], bank, [...qs, ...demo]) };
  return { files, reviewed: { questions, tests } };
}
// extra：再把这些不存在的题目 id 也当作审核过（测试自己编的作答记录用）
async function install(ctx, except, extra = []) {
  const d = data(except);
  for (const id of extra) d.reviewed.questions[id] = 0;
  await ctx.route(/js\/data\/reviewed\.js/, (r) => r.fulfill({ contentType: 'application/javascript', body: 'window.SAT_REVIEWED = ' + JSON.stringify(d.reviewed) }));
  for (const [f, body] of Object.entries(d.files)) await ctx.route((u) => u.pathname.endsWith('/' + f), (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(body) }));
}
module.exports = { data, install };
