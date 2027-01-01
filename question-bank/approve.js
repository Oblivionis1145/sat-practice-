// 记录人工审核通过的题。只能在 Gary 明确批准某些题以后运行；AI 检查过不算。
//   node question-bank/approve.js --by Gary rw-cs-0001 m-alg-0003      批准（内容没改）
//   node question-bank/approve.js --by Gary --edited rw-cs-0001        批准，而且审核时改过内容（以前的作答不算进分析）
//   node question-bank/approve.js --revoke rw-cs-0001                  撤回
//   node question-bank/approve.js --build                              只重新生成 js/data/reviewed.js
// 做三件事：改题目的 status；记进 reviews.json（带内容指纹，以后改了题会被查出来）；生成 js/data/reviewed.js。
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const LEDGER = 'question-bank/reviews.json', OUT = 'js/data/reviewed.js';
const CONTENT_SINCE = '2026-12-26T17:14:41Z'; // 全部题目最后一次统一改内容的时间（commit 23d6733）
const FIELDS = ['section', 'domain', 'skill', 'difficulty', 'type', 'passage', 'question', 'choices', 'answer', 'acceptable_answers', 'figure', 'figure_alt',
  'explanation', 'explanation_en', 'choice_explanations', 'choice_explanations_en'];
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const save = (f, d) => fs.writeFileSync(path.join(ROOT, f), JSON.stringify(d, null, 2));
const hash = (q) => {
  const h = crypto.createHash('sha256').update(JSON.stringify(FIELDS.map((k) => q[k] ?? null)));
  if (q.figure && !q.figure.startsWith('data:')) h.update(fs.readFileSync(path.join(ROOT, q.figure)));
  return h.digest('hex').slice(0, 16);
};

function load() {
  const files = { 'questions.json': read('questions.json') };
  for (const t of read('tests/index.json').tests) files['tests/' + t.file] = read('tests/' + t.file);
  const refs = new Map(); // id → 这道题的每一份（两个第 2 模块各有一份）
  const add = (q) => { if (q && typeof q === 'object' && q.id) { if (!refs.has(q.id)) refs.set(q.id, []); refs.get(q.id).push(q); } };
  files['questions.json'].questions.forEach(add);
  for (const [f, d] of Object.entries(files)) if (f !== 'questions.json') for (const s of d.sections) for (const m of Object.values(s.modules)) for (const q of m.questions) add(q?.slot ? q.question : q);
  return { files, refs };
}
// 生成给网站用的名单
function build({ files, refs }, ledger) {
  const questions = {};
  for (const [id, a] of Object.entries(ledger.approvals).sort()) questions[id] = Date.parse(a.content_since);
  const ctx = vm.createContext({ SAT_REVIEWED: { questions, tests: {} } }); ctx.window = ctx;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/data/eligibility.js'), 'utf8'), ctx);
  const bank = Object.fromEntries(files['questions.json'].questions.map((q) => [q.id, q]));
  const pool = [...files['questions.json'].questions, ...[...refs].filter(([id]) => /^demo-/.test(id)).map(([, l]) => l[0])];
  const tests = {};
  for (const t of read('tests/index.json').tests) tests[t.file] = { kind: t.diagnostic ? 'diagnostic' : t.demo ? 'demo' : 'full', ...ctx.Eligibility.inspect(files['tests/' + t.file], bank, pool) };
  return `// 自动生成，不要手改：node question-bank/approve.js --build。来源是 question-bank/reviews.json。\n// questions：审核通过的题 → 现在这一版内容从什么时候开始；tests：每套题有几道、几道审核过。\nwindow.SAT_REVIEWED = ${JSON.stringify({ questions, tests }, null, 1)};\n`;
}
// 名单、题目状态、生成的文件三处要一致。返回问题列表
function verify() {
  const all = load(), ledger = read(LEDGER), bad = [];
  for (const [id, a] of Object.entries(ledger.approvals)) {
    const l = all.refs.get(id);
    if (!l) { bad.push(`${id}: approved but not found`); continue; }
    if (!a.by || !a.at || !a.content_since) bad.push(`${id}: approval needs by, at, content_since`);
    if (l.some((q) => hash(q) !== a.hash)) bad.push(`${id}: content changed after approval, review it again`);
  }
  for (const [id, l] of all.refs) for (const q of l) if ((q.status === 'reviewed') !== !!ledger.approvals[id]) bad.push(`${id}: status "${q.status}" does not match ${LEDGER}`);
  if (fs.readFileSync(path.join(ROOT, OUT), 'utf8') !== build(all, ledger)) bad.push(`${OUT} is out of date, run node question-bank/approve.js --build`);
  return bad;
}
module.exports = { verify, hash };

if (require.main === module) {
  const args = process.argv.slice(2), flag = (f) => args.includes(f);
  const i = args.indexOf('--by'), by = i >= 0 ? args[i + 1] : '';
  const ids = args.filter((a, k) => !a.startsWith('--') && !(i >= 0 && k === i + 1));
  const all = load(), ledger = read(LEDGER);
  if (!flag('--build')) {
    if (!ids.length || (!flag('--revoke') && !by)) { console.error('usage: approve.js --by <name> [--edited] <id>…  |  --revoke <id>…  |  --build'); process.exit(1); }
    const missing = ids.filter((id) => !all.refs.has(id));
    if (missing.length) { console.error('not found: ' + missing.join(', ')); process.exit(1); }
    for (const id of ids) {
      if (flag('--revoke')) delete ledger.approvals[id];
      else { const at = new Date().toISOString(); ledger.approvals[id] = { by, at, content_since: flag('--edited') ? at : CONTENT_SINCE, hash: hash(all.refs.get(id)[0]) }; }
      for (const q of all.refs.get(id)) q.status = flag('--revoke') ? 'draft' : 'reviewed';
    }
    for (const [f, d] of Object.entries(all.files)) save(f, d);
    save(LEDGER, ledger);
  }
  fs.writeFileSync(path.join(ROOT, OUT), build(all, ledger));
  console.log(`${Object.keys(ledger.approvals).length} approved question(s)`);
}
