// 判分规则的测试，不用浏览器：node dev-tests/stats/scoring.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
global.window = {};
eval(fs.readFileSync(path.join(root, 'js/data/scoring.js'), 'utf8'));
const { isCorrect } = window.Scoring;
let bad = 0;
const check = (name, got, want) => { if (got !== want) bad++; console.log(`${got === want ? 'PASS' : 'FAIL'}  ${name}`); };

const q = { type: 'student_produced', answer: '4.5', acceptable_answers: ['4.5', '9/2'] };
for (const a of ['4.5', '9/2', '18/4', '4.50', ' 4.5 ']) check(`4.5 接受 "${a}"`, isCorrect(q, a), true);
for (const a of ['4.4', '-4.5', '9/3', '9/0', 'abc', '', '  ', null]) check(`4.5 不接受 ${JSON.stringify(a)}`, isCorrect(q, a), false);
const zero = { type: 'student_produced', answer: '0' };
check('答案是 0 时，0.0 算对', isCorrect(zero, '0.0'), true);
check('答案是 0 时，只有空格不算对', isCorrect(zero, '  '), false);
const mc = { type: 'multiple_choice', answer: 'B' };
check('选择题选对', isCorrect(mc, 'B'), true);
check('选择题选错', isCorrect(mc, 'A'), false);

// 题库里每道填空题：列出的每种写法都要判对
const spr = JSON.parse(fs.readFileSync(path.join(root, 'questions.json'), 'utf8')).questions.filter((x) => x.type !== 'multiple_choice');
check(`题库 ${spr.length} 道填空题列出的答案都判对`, spr.every((x) => (x.acceptable_answers || [x.answer]).every((a) => isCorrect(x, a))), true);
process.exit(bad ? 1 : 0);
