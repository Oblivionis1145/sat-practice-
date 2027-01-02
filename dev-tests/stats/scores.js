// 两台设备的成绩合并规则（js/data/scores.js）。不用浏览器：node dev-tests/stats/scores.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const ctx = vm.createContext({ crypto: require('crypto').webcrypto }); ctx.window = ctx;
vm.runInContext(fs.readFileSync(path.join(__dirname, '../../js/data/scores.js'), 'utf8'), ctx);
const S = ctx.Scores, results = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  — ' + JSON.stringify(extra)}`);
const J = JSON.stringify;
const rec = (id, rw = 600, at) => ({ id, date: '2026-12-01', kind: 'official', rw, math: 700, note: '', ...(at ? { at } : {}) });
const old = rec('s1'), a = rec('a', 610, 10), b = rec('b', 620, 20), gone = { id: 'a', deleted: true, at: 5 };

check('两边各加一条：都留下', S.merge([old, a], [old, b]).length === 3);
check('顺序不影响结果', J(S.merge([old, a], [b, gone])) === J(S.merge([b, gone], [old, a])));
check('重复合并不变', J(S.merge(S.merge([old, a], [b]), [a, b])) === J(S.merge([old, a], [b])));
check('三份合并，先后不影响', J(S.merge(S.merge([a], [b]), [gone, old])) === J(S.merge([a], S.merge([b], [gone, old]))));
check('删过的不复活，哪怕删除时间更早（设备时钟不准）', S.live(S.merge([a], [gone])).length === 0);
check('同编号两个版本：留较新的', S.merge([rec('x', 500, 1)], [rec('x', 550, 2)])[0].rw === 550);
check('同编号、时间一样：每台设备选同一个', J(S.merge([rec('x', 500)], [rec('x', 550)])) === J(S.merge([rec('x', 550)], [rec('x', 500)])));
check('旧记录没有时间：原样保留', J(S.merge([old], [])) === J([old]));
const noId = { ...old }; delete noId.id;
check('没有编号的旧记录：不丢、不重复', S.merge([noId], [noId]).length === 1);
check('字段顺序不同算一样（数据库会换顺序）', S.same([{ id: 'x', rw: 1, math: 2 }], [{ math: 2, id: 'x', rw: 1 }]));
check('坏数据不影响', S.merge([null, 1, a], undefined).length === 1 && S.live('x').length === 0);
check('新增的编号不会撞（同一毫秒）', new Set(Array.from({ length: 50 }, () => S.add([], { date: 'd', rw: 1, math: 1 })[0].id)).size === 50);
const many = Array.from({ length: 250 }, (_, i) => rec('m' + i, 600, i + 1)), cut = S.forCloud([...many, { id: 'm3', deleted: true, at: 999 }]);
check('超过 200 项：上传 200 项，墓碑一定在，再合并也稳定', cut.length === 200 && cut.some((s) => s.deleted) && J(S.forCloud(S.merge(cut, many))) === J(cut), cut.length);
console.log(results.join('\n')); process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
