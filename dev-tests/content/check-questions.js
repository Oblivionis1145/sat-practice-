// Checks every question in the practice bank and in tests/*.json for broken content:
// missing or duplicate choices, bad answer keys, cut-off text, figures without a file, and so on.
// Run from anywhere: node dev-tests/content/check-questions.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const problems = [];
const report = (where, q, text) => problems.push(`${where} ${q.id}: ${text}`);

const count = (s, part) => s.split(part).length - 1;
const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;

function check(where, q) {
  for (const f of ['id', 'section', 'domain', 'skill', 'difficulty', 'type', 'question', 'explanation', 'explanation_en']) {
    if (!q[f]) report(where, q, `missing ${f}`);
  }

  const passage = q.passage || '';
  const choices = q.choices || [];
  const shown = [passage, q.question || '', ...choices.map((c) => c.text)];

  for (const s of shown) {
    if (CJK.test(s)) report(where, q, `question text must be English only: "${s.slice(0, 60)}"`);
    if (/(…|\.\.\.)\s*$/.test(s)) report(where, q, `text is cut off: "…${s.slice(-40)}"`);
  }
  for (const s of [...shown, q.explanation || '', q.explanation_en || '']) {
    if (s.includes("\\'")) report(where, q, 'stray backslash before an apostrophe');
    if (count(s, '\\(') !== count(s, '\\)')) report(where, q, 'unbalanced \\( \\)');
  }
  for (const run of (passage + ' ' + (q.question || '')).match(/_{3,}/g) || []) {
    if (run.length !== 6) report(where, q, `blank has ${run.length} underscores, expected 6`);
  }

  if (q.type === 'multiple_choice') {
    if (choices.map((c) => c.label).join('') !== 'ABCD') report(where, q, 'choices must be labeled A to D');
    if (choices.some((c) => !c.text.trim())) report(where, q, 'empty choice');
    if (new Set(choices.map((c) => c.text.trim())).size !== choices.length) report(where, q, 'duplicate choices');
    if (!choices.some((c) => c.label === q.answer)) report(where, q, `answer "${q.answer}" is not a choice`);
    if (/_{6}\.$/.test(passage) && choices.some((c) => /\.$/.test(c.text))) report(where, q, 'double period after the blank');
  } else if (q.type === 'student_produced_response') {
    if (!(q.acceptable_answers || []).includes(q.answer)) report(where, q, 'acceptable_answers must include answer');
  } else {
    report(where, q, `unknown type ${q.type}`);
  }

  if (q.figure) {
    if (!q.figure.startsWith('data:') && !fs.existsSync(path.join(root, q.figure))) report(where, q, `figure not found: ${q.figure}`);
    if (!q.figure_alt) report(where, q, 'figure has no figure_alt');
  }
}

const bank = read('questions.json').questions;
const bankIds = new Set();
let total = 0;
for (const q of bank) {
  if (bankIds.has(q.id)) report('questions.json', q, 'duplicate id');
  bankIds.add(q.id);
  check('questions.json', q);
  total++;
}

for (const file of fs.readdirSync(path.join(root, 'tests')).filter((f) => f.endsWith('.json') && f !== 'index.json')) {
  const seen = new Map(); // the same id may appear in both second modules, but only as an exact copy
  for (const section of read(`tests/${file}`).sections || []) {
    for (const [name, module] of Object.entries(section.modules || {})) {
      const where = `tests/${file} ${section.section}/${name}`;
      for (const q of module.questions || []) {
        if (typeof q === 'string') {
          if (!bankIds.has(q)) report(where, { id: q }, 'not in questions.json');
          continue;
        }
        if (!q || !q.id) continue; // slot filled from the bank at run time
        const copy = JSON.stringify(q);
        if (seen.has(q.id)) {
          if (seen.get(q.id) !== copy) report(where, q, 'differs from the copy in the other module');
          continue;
        }
        seen.set(q.id, copy);
        check(where, q);
        total++;
      }
    }
  }
}

// 审核名单、题目状态、js/data/reviewed.js 三处一致，而且批准以后内容没改过
problems.push(...require(path.join(root, 'question-bank/approve.js')).verify());

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s) in ${total} questions`);
  process.exit(1);
}
console.log(`OK: ${total} questions checked`);
