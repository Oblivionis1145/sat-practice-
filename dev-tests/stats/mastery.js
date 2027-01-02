// 掌握规则和题目资格（js/data/plan.js、js/data/eligibility.js）。不用浏览器：node dev-tests/stats/mastery.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '../..'), results = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  — ' + JSON.stringify(extra)}`);
const Q = (id, skill = 's1', status = 'reviewed') => ({ id, section: 'math', domain: 'algebra', skill, difficulty: 'easy', status });
const DAY = 86400000, NOW = Date.now(), at = (n) => NOW - 20 * DAY + n * 3600000; // 第 n 小时
const qs = [Q('M1'), Q('M2'), Q('M3'), Q('V1'), Q('V2'), Q('D1', 's1', 'draft'), Q('O1', 's2'), Q('N1', ''), Q('N2', ''), Q('L1', 's3')];
const bank = Object.fromEntries(qs.map((q) => [q.id, q]));
function load(data, reviewed) {
  const mem = new Map(Object.entries(data).map(([k, v]) => [k, JSON.stringify(v)]));
  const ctx = vm.createContext({ console, addEventListener() {}, dispatchEvent() {}, localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) } });
  ctx.window = ctx; ctx.I18N = { t: (s) => s, lang: () => 'zh' };
  ctx.SAT_REVIEWED = { questions: reviewed || Object.fromEntries(qs.filter((q) => q.status === 'reviewed').map((q) => [q.id, 0])), tests: {} };
  for (const f of ['core/store', 'data/catalog', 'data/attempts', 'data/scoring', 'data/goals', 'data/skills', 'data/eligibility', 'data/stats', 'data/plan']) vm.runInContext(fs.readFileSync(path.join(ROOT, `js/${f}.js`), 'utf8'), ctx);
  return ctx;
}
const a = (id, ok, n, more = {}) => ({ id, ok, ans: 'A', t: at(n), skill: bank[id]?.skill, domain: 'algebra', ...more });
const rv = (n, status = 'reviewed', more = {}) => ({ status, at: at(n), ...more });
function st(answers, review = {}, o = {}) {
  const b = o.bank || bank;
  const ctx = load({ 'sat-answers-v1': answers, 'sat-review-v1': review, 'sat-mock-attempts-v1': o.mocks || [], 'sat-progress-v1': o.progress || {} }, o.reviewed);
  return Object.fromEntries(ctx.Plan.mistakes(b).list.map((x) => [x.id, x.status + (x.blocked ? ':' + x.blocked : '')]));
}
const base = [a('M1', false, 1), a('M1', true, 3)], R1 = { M1: rv(2) };
const is = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), { got, want });

is('做错、没复盘：待复盘', st([a('M1', false, 1)]).M1, 'unreviewed');
is('复盘了、没重做：已复盘', st([a('M1', false, 1)], R1).M1, 'reviewed');
is('没复盘就重做对：还是待复盘', st(base).M1, 'unreviewed');
is('复盘后重做对：待验证', st(base, R1).M1, 'pending');
is('再第一次做对没见过的同技能题：已掌握', st([...base, a('V1', true, 4)], R1).M1, 'mastered');
is('顺序反了（新题在重做之前）：不算', st([a('M1', false, 1), a('V1', true, 2.5), a('M1', true, 3)], R1).M1, 'pending');
is('以前做过的题再做对：不算', st([a('V1', true, 0), ...base, a('V1', true, 4)], R1).M1, 'pending');
is('模考里见过但空着的题：不算没见过', st([...base, a('V1', true, 4)], R1, { mocks: [{ file: 'mock-1.json', at: at(0), detail: [{ q: Q('V1'), ans: null, ok: false }] }] }).M1, 'pending');
is('有明细之前就做过的题：不算没见过', st([...base, a('V1', true, 4)], R1, { progress: { V1: { tries: 2, lastCorrect: true } } }).M1, 'pending');
is('验证题做错，重试做对：不算', st([...base, a('V1', false, 4), a('V1', true, 5)], R1).M1, 'pending');
is('验证题做错以后，换一道没见过的做对：算', st([...base, a('V1', false, 4), a('V2', true, 5)], R1).M1, 'mastered');
is('没审核的题：不算', st([...base, a('D1', true, 4)], R1).M1, 'pending');
is('题改过内容，改之前做的：不算', st([...base, a('V1', true, 4)], R1, { reviewed: { V1: at(10), V2: 0 } }).M1, 'pending');
is('别的技能：不算', st([...base, a('O1', true, 4)], R1).M1, 'pending');
is('空白作答：不算重做', st([a('M1', false, 1), a('M1', false, 3, { ans: null })], R1).M1, 'reviewed');

const two = [a('M1', false, 1), a('M2', false, 1), a('M1', true, 3), a('M2', true, 3.5)], R2 = { M1: rv(2), M2: rv(2) };
is('一道验证题只确认一道错题，给等得久的', st([...two, a('V1', true, 4)], R2), { M1: 'mastered', M2: 'pending' });
is('两道验证题确认两道错题', st([...two, a('V1', true, 4), a('V2', true, 5)], R2), { M1: 'mastered', M2: 'mastered' });
is('用过的验证不会因为原题又做错而转给另一道', st([...two, a('V1', true, 4), a('M1', false, 6)], R2), { M1: 'unreviewed', M2: 'pending' });
is('掌握后又做错：退回待复盘', st([...base, a('V1', true, 4), a('M1', false, 5)], R1).M1, 'unreviewed');
is('又做错、再复盘、重做、新验证题：重新掌握', st([...base, a('V1', true, 4), a('M1', false, 5), a('M1', true, 7), a('V2', true, 8)], { M1: rv(6, 'reviewed', { log: [{ at: at(2), status: 'reviewed' }, { at: at(6), status: 'reviewed' }] }) }).M1, 'mastered');
is('掌握后「更新复盘」不丢掉掌握', st([...base, a('V1', true, 4)], { M1: rv(9, 'reviewed', { log: [{ at: at(2), status: 'reviewed' }, { at: at(9), status: 'reviewed' }] }) }).M1, 'mastered');
is('掌握后标「需要再练」：重新来', st([...base, a('V1', true, 4)], { M1: rv(9, 'needs', { log: [{ at: at(2), status: 'reviewed' }, { at: at(9), status: 'needs' }] }) }).M1, 'reviewed');

is('没有技能标签：待验证，说明原因', st([a('N1', false, 1), a('N1', true, 3), a('N2', true, 4)], { N1: rv(2) }).N1, 'pending:skill');
is('没有合格的新题：待验证，说明原因', st([a('L1', false, 1), a('L1', true, 3)], { L1: rv(2) }).L1, 'pending:inventory');
is('只剩没审核的新题：也是没有合格的新题', st(base, R1, { bank: { M1: bank.M1, D1: bank.D1 } }).M1, 'pending:inventory');
is('以前的复盘记录没有 log：照常能用', st([...base, a('V1', true, 4)], { M1: { status: 'reviewed', at: at(2) } }).M1, 'mastered');
is('没有作答明细的老错题：还在，待复盘', st([], {}, { progress: { M3: { tries: 1, lastCorrect: false } } }).M3, 'unreviewed');
{
  const ctx = load({ 'sat-answers-v1': base, 'sat-review-v1': R1, 'sat-dashboard-v1': { hideOnboard: true } });
  const t = ctx.Plan.tasks(bank).find((x) => x.kind === 'verify');
  check('任务推荐的验证题：审核过、没见过、同技能', ['M2', 'M3', 'V1', 'V2'].includes(t?.href.split('#q-')[1]), t);
  check('没有合格新题时不推荐验证', !ctx.Plan.tasks({ M1: bank.M1, D1: bank.D1 }).some((x) => x.kind === 'verify'));
  const E = ctx.Eligibility;
  check('状态写了 reviewed，但不在批准名单：不算审核过', !E.isReviewed(Q('zzz')) && E.isReviewed(Q('V1')) && !E.isReviewed(Q('D1', 's1', 'draft')));
  check('后台的题要有管理员批准时间', E.counts('q-1', 2000, { status: 'reviewed', approved_at: new Date(1000).toISOString() }, 'remote:x') && !E.counts('q-1', 2000, { status: 'reviewed' }, 'remote:x') && !E.counts('V1', 2000, { status: 'draft' }, 'remote:x'));
  const slots = { sections: [{ section: 'math', modules: { m1: { questions: [{ slot: 1, skill: 's1', domain: 'algebra', difficulty: 'easy' }, { slot: 2, skill: 's9', domain: 'algebra', difficulty: 'hard' }] } } }] };
  const n = E.inspect(slots, {}, [Q('V1'), Q('D1', 's1', 'draft')]);
  check('诊断题位只用审核过的题填', n.total === 2 && n.ready === 1, n);
}
console.log(results.join('\n')); process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
