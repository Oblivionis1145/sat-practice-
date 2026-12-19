// 后台「Claude 识别题目」：用假的 Supabase（不花钱、不联网）跑通 Word + 截图 + PDF 导入、拆题、截配图、做题写解析。
// 运行：
//   python3 -m http.server 8000                         （在网站目录）
//   node dev-tests/import/ai-import-e2e.js <测试文件夹>  （先用 sh dev-tests/import/make-fixtures.sh <测试文件夹> 生成测试文件）
const { chromium } = require('playwright');
const path = require('path');
const DIR = process.argv[2] || '/tmp/impt';
const OUT = process.argv[3] || '';
const BASE = 'http://localhost:8000/';
const results = [];
const check = (name, cond, extra = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);

// 假的 supabase-js：登录的是管理员，模考表是空的，云函数按请求内容回固定答案
const FAKE = `
window.__calls = [];
window.supabase = { createClient: () => ({
  auth: { getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'admin@test' } } } }), onAuthStateChange() {}, signOut: async () => ({}) },
  rpc: async () => ({ data: true, error: null }),
  from: () => { const q = { select: () => q, order: async () => ({ data: [], error: null }), eq: () => q }; return q; },
  functions: { invoke: async (name, { body }) => {
    window.__calls.push({ name, body: JSON.parse(JSON.stringify(body, (k, v) => (k === 'data' && typeof v === 'string' ? '<' + v.length + '>' : v))) , imgLen: body.page?.image?.data?.length || 0 });
    await new Promise((r) => setTimeout(r, 120));
    const usage = { input_tokens: 3000, output_tokens: 1500 };
    if (name !== 'import-questions') return { error: { message: 'no', context: { status: 404, json: async () => ({}) } } };
    if (body.mode === 'extract') {
      const t = body.page.text || '';
      if (/conspicuous/.test(t)) return { data: { model: 'claude-opus-5-5', usage, questions: [{ number: 0, type: 'multiple_choice', passage: 'Botanist Ada Lin argues that the plant’s growth is __conspicuous__ only in spring.', question: 'As used in the text, what does the word “conspicuous” most nearly mean?', choices: ['Noticeable', 'Hidden', 'Brief', 'Costly'], source_answer: '', source_explanation: '', figure: null, figure_alt: '', corrections: [], notes: '' }] } };
      if (/3x \\+ 5/.test(t)) return { data: { model: 'claude-opus-5-5', usage, questions: [{ number: 1, type: 'multiple_choice', passage: '', question: 'If \\\\(3x + 5 = 20\\\\), what is the value of \\\\(x\\\\)?', choices: ['3', '5', '7', '15'], source_answer: 'C', source_explanation: '', figure: null, figure_alt: '', corrections: ['3x+5 加上了数学格式'], notes: '' }] } };
      if (body.page.image) return { data: { model: 'claude-opus-5-5', usage, questions: [{ number: 7, type: 'multiple_choice', passage: '', question: 'The graph shows the number of trees \\\\(y\\\\) planted \\\\(x\\\\) years after 2010. What is the slope of the line?', choices: ['0.5', '1', '2', '4'], source_answer: 'C', source_explanation: '', figure: { x0: 30, y0: 80, x1: 470, y1: 400 }, figure_alt: 'A line graph rising from left to right.', corrections: [], notes: '' }] } };
      return { data: { model: 'claude-opus-5-5', usage, questions: [] } };
    }
    const solve = (qs) => qs.map((q) => {
      const wic = /conspicuous/.test(q.question), slope = /slope/.test(q.question);
      return { id: q.id, answers: [wic ? 'A' : 'B'], answer_status: q.source_answer ? 'disagrees' : 'no_source_answer', answer_reason: slope ? '斜率按图读出来是 1。' : '解出 x=5。', confidence: 'high',
        domain: wic ? 'craft_and_structure' : body.section === 'math' ? 'algebra' : 'information_and_ideas', skill: wic ? 'words_in_context' : body.section === 'math' ? 'linear_equations_one_variable' : 'inferences', difficulty: 'easy',
        explanation_zh: wic ? '“conspicuous” 在这里是“显眼的”，所以选 A。' : '两边减 5 得 \\\\(3x=15\\\\)，所以 \\\\(x=5\\\\)。',
        choice_explanations_zh: [{ choice: 'B', text: '意思相反。' }, { choice: 'C', text: '和时间长短无关。' }], notes: '',
        ...(body.english ? { explanation_en: wic ? '“Conspicuous” means easy to notice.' : 'Subtract 5, then divide by 3.', choice_explanations_en: [{ choice: 'B', text: 'Opposite meaning.' }] } : {}) };
    });
    window.__batches ||= {};
    if (body.mode === 'solve_submit') { const id = 'msgbatch_' + Object.keys(window.__batches).length; window.__batches[id] = { polls: 0, groups: body.groups.map((g) => ({ custom_id: g.custom_id, results: solve(g.questions), usage, model: 'claude-sonnet-5-5' })) }; return { data: { batch_id: id, status: 'in_progress' } }; }
    if (body.mode === 'solve_poll') { const b = window.__batches[body.batch_id]; b.polls++; return { data: b.polls < 2 ? { status: 'in_progress' } : { status: 'ended', groups: b.groups, batch: true } }; }
    if (body.mode === 'solve_cancel') return { data: { ok: true } };
    return { data: { model: 'claude-sonnet-5-5', usage, results: solve(body.questions) } };
  } },
}) };`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route(/\/vendor\/supabase\.js/, (r) => r.fulfill({ contentType: 'application/javascript', body: FAKE }));
  await ctx.route(/\/supabase-config\.js/, (r) => r.fulfill({ contentType: 'application/javascript', body: "window.SAT_SUPABASE={url:'http://x',key:'k'};" }));
  await ctx.route(/jsdelivr|googleapis|gstatic/, (r) => r.abort());
  await ctx.addInitScript(() => { window.SAT_BATCH_POLL_MS = 300; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + 'admin.html');
  await page.click('#new-test');
  await page.click('#pdf-import summary');
  await page.setInputFiles('#pdf-file', [path.join(DIR, 'test.docx'), path.join(DIR, 'shot.png'), path.join(DIR, 'q.pdf')]);
  await page.waitForSelector('#pdf-box:not([hidden])');
  const text = await page.inputValue('#pdf-text');
  check('Word 下划线变成 __word__', /__conspicuous__/.test(text), text.slice(0, 120));
  check('Word 表格按行读出', /Year \| Trees/.test(text));
  const labels = await page.$$eval('#pdf-preview figcaption', (els) => els.map((e) => e.textContent));
  check('Word 里的图片单独成页，PDF 每页一项', labels.length === 5, labels.join(' / '));
  if (OUT) await page.locator('#pdf-import').screenshot({ path: OUT + '/import-box-1280.png' });
  check('默认批量模式、不写英文', await page.isChecked('#imp-batch') && !(await page.isChecked('#imp-en')));
  check('显示费用估算', /每道题约 0\.9 美分/.test(await page.textContent('#imp-est')), await page.textContent('#imp-est'));
  await page.click('#imp-ai');
  await page.waitForFunction(() => /加了 \d+ 道题/.test(document.getElementById('pdf-status').textContent), null, { timeout: 30000 });
  const status = await page.textContent('#pdf-status');
  check('状态写清加了几道、已提交批量', /加了 3 道题/.test(status) && /批量处理/.test(status), status);
  await page.waitForFunction(() => /批量做完了/.test(document.getElementById('ai-status').textContent), null, { timeout: 15000 });
  check('批量结果自动填回、显示花费', /填好了 3 道/.test(await page.textContent('#ai-status')) && /\$\d/.test(await page.textContent('#ai-status')), await page.textContent('#ai-status'));
  check('取回后清掉本机的待取批次', await page.evaluate(() => JSON.parse(localStorage.getItem('sat-admin-batches-v1')).length === 0));
  const calls = await page.evaluate(() => window.__calls);
  const ex = calls.filter((c) => c.body.mode === 'extract'), sub = calls.filter((c) => c.body.mode === 'solve_submit');
  check('每页调一次 extract', ex.length === 5, String(ex.length));
  check('一次提交、每组最多 3 道、不要英文', sub.length === 1 && sub[0].body.groups.every((g) => g.questions.length <= 3) && sub[0].body.english === false);
  check('截图页送了图片', ex.some((c) => c.imgLen > 1000));
  const T = await page.evaluate(() => JSON.parse(localStorage.getItem('sat-admin-draft-v1')).T);
  const qs = T.sections[0].modules.m1.questions;
  const [wic, slope, lin] = qs;
  check('3 道题按文件顺序加入', qs.length === 3 && /conspicuous/.test(wic.question) && /slope/.test(slope.question) && /3x/.test(lin.question));
  check('原文没答案：填 Claude 的答案', wic.answer === 'A' && wic._ai.answer_check.status === 'ai_filled');
  check('原文答案不同：保留原文、标红', slope.answer === 'C' && slope._ai.answer_check.status === 'src_disagrees');
  check('截了配图', /^data:image\/jpeg/.test(slope.figure || '') && slope.figure_alt);
  check('考点、技能、难度', wic.domain === 'craft_and_structure' && wic.skill === 'words_in_context' && lin.skill === 'inferences');
  check('中文解析，没有英文解析', wic.explanation.includes('显眼') && !wic.explanation_en);
  check('错误选项解析（中文）', wic.choice_explanations?.B && !wic.choice_explanations_en && !wic.choice_explanations?.A);
  check('页面上有标红和「改成 Claude 的答案」', await page.locator('.ai-box li.bad button[data-act="ai-answer"]').count() === 2);
  check('配图显示在卡片里', await page.locator('.qfig-edit img').count() === 1);
  if (OUT) {
    await page.locator('.qcard').nth(1).scrollIntoViewIfNeeded();
    await page.locator('.qcard').nth(1).locator('.ce-edit summary').click();
    await page.locator('.qcard').nth(1).screenshot({ path: OUT + '/card-figure-1280.png' });
    await page.locator('.qcard').nth(0).locator('.ce-edit summary').click();
    await page.locator('.qcard').nth(0).screenshot({ path: OUT + '/card-wic-1280.png' });
  }
  // 采用 Claude 的答案
  await page.locator('.qcard').nth(1).locator('[data-act="ai-answer"]').click();
  const T2 = await page.evaluate(() => JSON.parse(localStorage.getItem('sat-admin-draft-v1')).T);
  check('点「改成 Claude 的答案」生效', T2.sections[0].modules.m1.questions[1].answer === 'B');
  // 编辑错误选项解析
  await page.locator('.qcard').nth(2).locator('.ce-edit summary').click();
  await page.locator('.qcard').nth(2).locator('input[data-ce="D"][data-lang="zh"]').fill('15 是 3x 的值。');
  const T3 = await page.evaluate(() => JSON.parse(localStorage.getItem('sat-admin-draft-v1')).T);
  check('可以手动改错误选项解析', T3.sections[0].modules.m1.questions[2].choice_explanations.D === '15 是 3x 的值。');
  // 删除配图
  await page.locator('[data-act="fig-del"]').click();
  const T4 = await page.evaluate(() => JSON.parse(localStorage.getItem('sat-admin-draft-v1')).T);
  check('删除配图', !T4.sections[0].modules.m1.questions[1].figure);
  // 马上返回模式 + 英文解析：再导入一次 Word
  await page.uncheck('#imp-batch'); await page.check('#imp-en');
  check('费用估算跟着开关变', /每道题约 2\.4 美分/.test(await page.textContent('#imp-est')), await page.textContent('#imp-est'));
  await page.setInputFiles('#pdf-file', [path.join(DIR, 'test.docx')]);
  await page.waitForFunction(() => /读取完成/.test(document.getElementById('pdf-status').textContent));
  await page.click('#imp-ai');
  await page.waitForFunction(() => /加了 \d+ 道题/.test(document.getElementById('pdf-status').textContent), null, { timeout: 30000 });
  const calls2 = await page.evaluate(() => window.__calls.filter((c) => c.body.mode === 'solve'));
  check('马上返回模式调 solve，带 english', calls2.length >= 1 && calls2.every((c) => c.body.english === true));
  const T5 = await page.evaluate(() => JSON.parse(localStorage.getItem('sat-admin-draft-v1')).T);
  const w2 = T5.sections[0].modules.m1.questions.find((q, i) => i >= 3 && /conspicuous/.test(q.question));
  check('打开英文开关后有英文解析', w2 && w2.explanation_en?.includes('notice') && w2.choice_explanations_en?.B);
  // 免费拆分仍然能用（PDF 文字层）
  await page.click('.imp-free summary');
  await page.fill('#pdf-text', '1.\nIf 2x = 8, what is x?\nA) 2\nB) 4\nC) 6\nD) 8\nAnswer: B');
  await page.click('#pdf-parse');
  await page.waitForFunction(() => /加了 1 道题/.test(document.getElementById('pdf-status').textContent));
  check('免费按题号拆分没坏', true);
  check('没有页面错误', !errors.length, errors.join(' | '));
  console.log(results.join('\n'));
  await browser.close();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})();
