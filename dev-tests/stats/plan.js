// 今天的任务和错题状态的规则（js/data/plan.js）。不用浏览器：node dev-tests/stats/plan.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '../..');
const fixture = require('../fixtures/approve-all').data(); // 当作全部题目都人工审核过
const bank = Object.fromEntries(fixture.files['questions.json'].questions.map((q) => [q.id, q]));
const results = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  — ' + JSON.stringify(extra)}`);

function load(data) {
  const mem = new Map(Object.entries(data).map(([k, v]) => [k, JSON.stringify(v)]));
  const ctx = vm.createContext({ console, document: { documentElement: { dataset: {} }, addEventListener() {} }, addEventListener() {}, dispatchEvent() {},
    localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) } });
  ctx.window = ctx; ctx.SAT_REVIEWED = fixture.reviewed;
  vm.runInContext("window.I18N = { t: (s, v) => (v ? s.replace(/\\{(\\w+)\\}/g, (m, k) => v[k] ?? m) : s), lang: () => 'zh' };", ctx);
  for (const f of ['config/supabase-config', 'core/store', 'data/catalog', 'data/attempts', 'data/scoring', 'data/goals', 'data/skills', 'data/eligibility', 'data/stats', 'data/plan']) vm.runInContext(fs.readFileSync(path.join(ROOT, `js/${f}.js`), 'utf8'), ctx);
  return ctx.Plan;
}
const of = (skill) => Object.values(bank).filter((q) => q.skill === skill);
const today = new Date().setHours(0, 0, 1, 0), DAY = 86400000, ago = (d) => today - d * DAY;
const ans = (q, ok, t) => ({ id: q.id, domain: q.domain, skill: q.skill, diff: q.difficulty, ans: 'A', ok, t });
const OFF = { hideOnboard: true, scores: [] };
const run = (answers, review = {}, more = {}) => load({ 'sat-answers-v1': answers, 'sat-review-v1': review, 'sat-dashboard-v1': OFF, ...more });
const kinds = (l) => l.map((x) => x.kind).join();
const [A, A2, A3] = of('words_in_context'), [B, B2] = of('boundaries'), [C, C2] = of('transitions'), [D] = of('inferences');
const rv = (d, status = 'reviewed', extra = {}) => ({ status, at: ago(d), ...extra });

// 顺序：复盘 → 验证 → 重新验证
let P = run([ans(A, false, ago(5)), ans(B, false, ago(9)), ans(C, false, ago(9))], { [B.id]: rv(8), [C.id]: rv(8, 'needs') });
let l = P.tasks(bank);
check('三类都有：按 复盘、验证、重新验证 排', kinds(l) === 'review,verify,reverify', l);
check('每个任务都有理由和链接', l.every((x) => x.why && x.href && x.title), l);
check('复盘任务打开待复盘的列表', l[0].href === 'mistakes.html#untagged', l[0]);
check('验证：还没重做对的，打开原题', l[1].href === 'practice.html#q-' + B.id, l[1]);
check('标了需要再练：理由写清楚', /需要再练/.test(l[2].why), l[2]);

// 错题数量不影响验证的先后：等得久的先来
P = run([ans(A, false, ago(4)), ans(A2, false, ago(4)), ans(A3, false, ago(4)), ans(B, false, ago(9))], { [A.id]: rv(3), [A2.id]: rv(3), [A3.id]: rv(3), [B.id]: rv(8) });
l = P.tasks(bank);
check('错题多的技能不会插队', l[0].kind === 'verify' && l[0].href.endsWith(B.id), l);

// 重做对 → 同技能的新题 → 已掌握
P = run([ans(B, false, ago(9)), ans(B, true, ago(2))], { [B.id]: rv(8) });
l = P.tasks(bank);
const nid = decodeURIComponent(l[0].href.split('#q-')[1] || '');
check('重做对了：下一步是同技能、没做过的题', bank[nid]?.skill === 'boundaries' && nid !== B.id, l[0]);
check('重做对了但没做新题：待验证', P.mistakes(bank).list[0].status === 'pending');
P = run([ans(B, false, ago(9)), ans(B, true, ago(2)), ans(B2, true, today)], { [B.id]: rv(8) });
l = P.tasks(bank);
check('新题也做对：已掌握', P.mistakes(bank).list[0].status === 'mastered');
check('今天验证通过的打勾留着', l[0].kind === 'verify' && l[0].done, l);
P = run([ans(B, false, ago(9)), ans(B, true, ago(6)), ans(B2, true, ago(5)), ans(B, true, today)], { [B.id]: rv(8) });
check('以前就掌握的题今天再做一遍，不算今天的任务', !P.tasks(bank).some((x) => x.kind === 'verify'), P.tasks(bank));

// 需要重新验证的几种原因
P = run([ans(B, false, ago(9)), ans(B, false, ago(1))], { [B.id]: rv(8) });
l = P.tasks(bank);
check('复盘后又做错：退回待复盘，先再复盘一次', l[0].kind === 'review' && /又做错/.test(l[0].why), l);
P = run([ans(B, false, ago(9))], { [B.id]: rv(8, 'reviewed', { due: ago(1) }) });
check('到了重做时间：重新验证', P.tasks(bank)[0].kind === 'reverify', P.tasks(bank));
P = run([ans(B, false, ago(2))], { [B.id]: rv(1, 'reviewed', { due: today + 2 * DAY }) });
check('还没到约好的时间：不催', !P.tasks(bank).some((x) => /verify/.test(x.kind)), P.tasks(bank));

// 一批最多 5 道；今天复盘过的算进这一批；最多 3 个任务
const many = Object.values(bank).slice(0, 8);
P = run(many.map((q) => ans(q, false, ago(1))));
check('8 道待复盘：一批 5 道', /5/.test(P.tasks(bank)[0].title) && /8/.test(P.tasks(bank)[0].why), P.tasks(bank)[0]);
const five = Object.fromEntries(many.slice(0, 5).map((q) => [q.id, { status: 'reviewed', at: today }]));
P = run(many.map((q) => ans(q, false, ago(1))), five);
check('今天复盘了 5 道：这一项完成，下一步是验证', P.tasks(bank)[0].done && P.next(bank).kind === 'verify', P.tasks(bank));
check('任何时候都不超过 3 个', P.tasks(bank).length <= 3);

// 诊断是选做的：排在复盘和练习后面，一次一科，不当成「下一步」
const DASH = { 'sat-dashboard-v1': {} };
P = run([ans(A, false, ago(1))], {}, DASH);
check('有错题没复盘：复盘、练习、选做的诊断', kinds(P.tasks(bank)) === 'review,practice,diagnostic', P.tasks(bank));
P = run([], {}, DASH);
l = P.tasks(bank);
check('没有数据：先练习，诊断标明选做', kinds(l) === 'practice,diagnostic' && l[1].optional && /选做/.test(l[1].title), l);
check('诊断不会成为「下一步」', P.next(bank).kind === 'practice', P.next(bank));
P = run([ans(A, false, ago(5)), ans(B, false, ago(9)), ans(C, false, ago(9))], { [B.id]: rv(8), [C.id]: rv(8, 'needs') }, DASH);
check('复盘和验证占满三项时不放诊断', kinds(P.tasks(bank)) === 'review,verify,reverify', P.tasks(bank));
P = run([], {});
check('学生说不用提醒：不再出现', !P.tasks(bank).some((x) => x.kind === 'diagnostic'));

// 空白作答和演示题不算；题库里没有同技能新题时不推荐做不到的事；没读到题库也能用
P = run([{ ...ans(A, false, ago(1)), ans: null }, { ...ans(A, false, ago(1)), id: 'demo-rw-1' }]);
check('空白和演示题不进任务', !P.tasks(bank).some((x) => x.kind === 'review'), P.tasks(bank));
const only = { [B.id]: B };
P = run([ans(B, false, ago(9)), ans(B, true, ago(2))], { [B.id]: rv(8) });
check('没有同技能新题：不出现这一步', !P.tasks(only).some((x) => x.kind === 'verify'), P.tasks(only));
check('没读到题库：不推荐没法确认合格的验证题', !P.tasks({}).some((x) => x.kind === 'verify'), P.tasks({}));

console.log(results.join('\n'));
const fails = results.filter((r) => r.startsWith('FAIL')).length;
console.log(`\n${results.length - fails}/${results.length} passed`);
process.exit(fails ? 1 : 0);
