# KnowPath SAT 网站（第一版）

纯前端网站，没有服务器，也没有数据库。

脚本都在 `js/` 文件夹，分成 `config`、`core`、`data`、`services`、`ui`、`pages` 六个子文件夹，下面只写文件名。每个文件在哪一层、谁可以用谁，见 [ARCHITECTURE.md](ARCHITECTURE.md)；改完代码运行 `node dev-tests/arch/check-layers.js` 检查。改完题库或模考的 JSON 运行 `node dev-tests/content/check-questions.js` 检查。

- `index.html`：首页（导航）
- `section.html`：练习页，阅读和写作、数学两个科目在同一页，网址后加 `#reading-writing` 或 `#math` 跳到对应位置
- `mock.html`、`mock.js`、`mock.css`：模考（规则见下面「模考格式」）
- `admin.html`、`admin.js`、`admin.css`：管理员后台（登录、新建和编辑整套模考、从 PDF / Word / 截图导入题目、Claude 识别题目并给答案和解析、自动识别考点和难度、Claude 校对、试做、发布）
- `docxread.js`：后台读 Word（.docx）文件的代码（段落、表格、图片按顺序取出，下划线写成 `__词__`），不需要第三方库
- `classify.js`：后台用的免费自动分类（按题干说法和关键词）
- `supabase/functions/classify-questions/index.ts`：Claude 校对用的 Supabase 云函数（见下面「Claude 校对和分类」）
- `supabase/functions/import-questions/index.ts`：Claude 识别题目用的 Supabase 云函数（见下面「Claude 识别题目」）
- `login.html`、`pilot.js`：试点账号登录、退出，作答记录上传到 Supabase（见下面「试点账号」）
- `supabase-config.js`：Supabase 网址和 publishable key（可以公开）。数据库设置脚本在 `supabase/setup.sql`
- `exam-tools.js`：做题页和模考共用的 Desmos 计算器、公式表、左右分栏拖动
- `annotate.js`：做题页和模考共用的「高亮和笔记」（类似 Bluebook 的 Annotate）。选中文章或题目里的文字后可以选三种颜色高亮、加下划线、写笔记；点高亮可以修改或删除；顶栏按钮列出本题全部标注。做题页的笔记按题目存在浏览器里（`sat-notes-v1`），模考的只在这次模考里有效，交卷后清掉
- `practice.html`：做题页，网址后加 `#math`、`#reading-writing`、`#wrong` 或考点名（如 `#algebra`）可以直接进入对应内容
- `dashboard.html`：学习看板首页，只回答三件事：现在的水平（估分范围和目标分；数据不够时写「还不能估分」，不编造分数）、今天做什么（最多 3 个任务，每个带理由，规则在 `plan.js`：没复盘的错题 → 已复盘但没验证掌握的技能 → 需要重新验证的薄弱技能；有空位再补诊断、弱项练习和生词；首页的主按钮就是其中第一个没做完的）、最需要提高的 2–3 个题型，再加一块「学习观察」（学生自报的错因分布，只用来推荐下一步，不当作能力结论；答题节奏偏慢的提醒）。考试倒计时是顶部一行小字
- `performance.html`：学习表现页，从看板底部进入。考试日期设置（官方日期写在 `dashboard.js` 开头的 `OFFICIAL`，每年要按 College Board 日历更新一次）、成绩折线图、添加成绩和上传成绩单 PDF、模考报告（`#report-时间戳`，旧的 `dashboard.html#report-…` 链接会自动跳过来）、各题型对比、技能详情（默认收起，`#dom-题型代码` 展开一个）、答题节奏、详细分析和考前计划（没有数据时不排计划）
- `dashboard.js`、`dashboard.css`：两个页面共用。做题页和模考会记录每道题的用时（`sat-answers-v1` 的 `sec`、模考成绩里的 `time`），用来分析答题节奏；口径和门槛见「分析的门槛」。估分默认不显示，打开 `showScoreEstimates` 时范围用每科 ±40
- `skills.js`：College Board 的 30 个具体技能和每个技能的提高建议，看板、做题页（`practice.html#skill-words-in-context` 只练一个技能）和管理员后台共用。看板的技能详情里每个技能都有 Khan Academy 链接（Khan 的具体课程地址经常变，所以链到站内搜索；总课程是 https://www.khanacademy.org/digital-sat）
- `vocab.html`：查单词和单词本，分「高频词」和「我的单词本」两栏（中英切换、遮住一边自测）。「我的单词本」可以上传 PDF：单词表按行识别（单词、词性、中英文意思、例句），文章会挑出比较难的词，勾选后加进单词本
- `words.js`：查词、高频词、单词本和从文字里挑单词的公共代码
- `words.json`：自带的高频词（单词、词性、英文释义、中文、例句）。数据库里有高频词时用数据库的，数据库是空的或连不上时用这个文件
- `pdftext.js`：读 PDF 文字的公共代码（单词本和后台用），扫描版会自动做文字识别
- 首页的互动示例：`js/pages/home-demo.js`。同一道题，「没读懂英文」和「不会做」给出两条不同的路；不写任何记录。测试：`dev-tests/system/home-demo-e2e.js`。
- `mistakes.html`：错题本（`mistakes.css`、`review.js`、`uploads.js`）。顶部四个数就是全站统一的四种状态：待复盘 → 已复盘 → 待验证 → 已掌握（规则在 `plan.js`，测试 `dev-tests/stats/states-e2e.js`）。复盘后又做错的退回待复盘；标了「需要再练」或到了重做时间的仍算已复盘，原因写在题目下面，存的值不变。两个标签分开：「练习错题」（网站练习和模考里做错的题）和「我上传的题」。列表可以按复盘状态、科目、考点或技能筛选，搜索，按日期或状态排序。点开一道题走五步：看原题（你的答案、正确答案）→ 为什么错（可不选：没读懂英文 / 不会这个知识点 / 粗心 / 时间不够，学生自报，不是诊断）→ 正确思路（按解析语言偏好）→ 下一步（按错因：存生词并记下原句 / 练同技能 / 3 天后再做 / 练节奏）→ 保存复盘。练习错题只有在复盘后独立重做对、并且同一技能另做对一道新题，才显示「已掌握」；上传的题只能自己确认。复盘状态存在 `sat-review-v1`（试点学生登录后同步到 `pilot_review_events`；「我上传的题」的状态跟着题存在本机，不同步），错因存在 `sat-reasons-v1`，「单词 ↔ 题目」关联和原句存在 `sat-word-sources-v1`。「重做这道题」打开 `practice.html#q-题目id`。上传：相册或拍照、文件（PDF 或图片）；文字版 PDF 用 pdf.js 读，照片和扫描页用 Tesseract.js 在浏览器里识别（识别程序从 cdn.jsdelivr.net 下载，文件本身不上传），核对、可填我的答案和正确答案后保存。Google Drive 按钮要在 `supabase-config.js` 的 `window.SAT_GOOGLE` 填好 OAuth 客户端 ID 和 API key 才显示。导出 Word、复制全部文字在「⋯」菜单里
- `vendor/`：第三方库（pdf.js 读 PDF，docx 生成 Word），放在本地是为了不依赖外部网站。扫描版 PDF 的文字识别用 Tesseract.js，需要联网时才从 jsdelivr 加载
- `goals.html`：每日和每周学习目标（可调整目标数、添加自定义目标）
- `goals.js`：学习记录和目标的公共代码（做题、复习错题、新单词、学习时间自动记录；学习时间按做题页和模考里的计时累计，离开页面时暂停）
- `prefs.js`、`settings.html`：学习语言偏好（见下面「学习语言偏好」）。
- `ui.js`、`ui.css`：全站共用的提示和反馈组件。`data-tip` 悬停说明、`UI.toast` 结果提示（单条删除用 `UI.undo` 给 6 秒撤销）、`UI.alert` 顶部常驻通知（离线、上传失败）、`UI.confirm` 按钮旁的确认气泡（重置、删除成绩这类不能撤销的操作）、`UI.modal` 居中对话框（退出模考）。成功提示只在操作真的成功后显示；试点账号的上传结果由 `pilot.js` 发 `pilot:sync` 事件
- `tour.js`：功能导览。依次圈出顶栏的主要入口，每步一句话，方向键和 Esc 都能用；手机上打开抽屉逐个圈。**不自动出现**，学生点顶栏的「帮助」才开始。
- `i18n.js`、`i18n-en.js`：中英文切换。界面文字写中文，英文翻译放在 `i18n-en.js`；新增界面文字时要在那里加一行
- `style.css`：全站样式。开头的 `--font-ui`、`--font-serif` 和颜色变量参考 Bluebook（Roboto + Noto Serif，浅蓝顶栏、蓝色按钮）
- `exam.css`：做题页的考试界面布局（顶栏、左右分栏、题号栏、排除选项、题目导航、计算器面板）
- `app.js`：做题逻辑（筛选、判分、解析、错题记录；做错后可以「再来一道同类题」，优先同技能、还没做对过的题）
- `questions.json`：题库，格式见 `question-bank/FORMAT.md`

查词时先查高频词，再查自己的单词本，都没有再用免费的在线英英词典 dictionaryapi.dev（只有英文释义）。

高频词所有人看到的都一样，只有管理员能在后台改（存在 Supabase 的 `vocab_words` 表）。做题记录和「我的单词本」现在存在学生自己浏览器的 localStorage 里，换电脑或清空浏览器就没了；数据库里已经建好了 `user_words` 表（每个人只能看到自己的），以后加学生账号后就能跨设备同步。

## 模考格式

模考放在 `tests/` 文件夹：`tests/index.json` 是列表，每套题一个 JSON 文件（参考 `tests/demo.json`）。

- `sections`：两个部分，`reading_writing` 和 `math`，按顺序考
- 每个部分有 `modules.m1` 和第 2 模块。后台建的模考只有 `modules.m1`、`modules.m2_harder` 两个模块，所有人做完第 1 模块都进这个第 2 模块，按「难」的第 2 模块算分（后台打开以前有简单、难两个第 2 模块的模考时，用难的那个，难的是空的就用简单的）。JSON 里也可以同时写 `m2_easier` 和 `m2_harder`：第 1 模块答对比例 ≥ `route_threshold`（默认 0.6）进难的，否则进简单的。两个题目一样时不算自适应，页面也不会说它会变
- 每个模块有 `time`（秒）和 `questions`（题目 id，引用 questions.json；或直接写完整题目）
- 正式规则：阅读和写作每模块 27 题、1920 秒（32 分钟）；数学每模块 22 题、2100 秒（35 分钟）；`break_seconds` 600（休息 10 分钟）
- `allow_early_submit`：默认允许时间没到就提前交卷（和 Bluebook 一样）；设成 false 就必须等时间用完
- 分数是估算（200–800 每科，总分 400–1600），不是官方算法

### 考试日期

学生没选日期时，看板和学习表现按下一次官方 SAT 倒数，并写明「下一次官方 SAT，不是你选的日期」；选了才写「你的考试」。选的日期过了会说明，不悄悄换掉。测试：`dev-tests/stats/exam-date-e2e.js`。

### 诊断测试（`tests/diagnostic-math.json`、`tests/diagnostic-rw.json`）

选做。看板只在还有空位时列一科，写明「选做」，不算进今天的时间，也可以点「不用提醒我做诊断」关掉；看板上也有入口（`mock.html#diagnostic-math`、`mock.html#diagnostic-rw` 直接打开说明页）。数学和阅读写作分开做，可以先做一科。

- `"type": "diagnostic"`，在 `tests/index.json` 里加 `"diagnostic": true`，列表会显示「Start here」和上次的分数
- 每个文件只有一个部分、一个模块，长度和正式考试的第 1 模块一样：数学 22 题 35 分钟，阅读和写作 27 题 32 分钟
- 各题型的题数按正式考试的比例：数学 代数 8、高级数学 8、数据分析 3、几何 3；阅读和写作 写作手法与结构 8、信息与观点 7、标准英语规范 7、观点表达 5。阅读和写作按正式考试的顺序排，数学从易到难
- `questions` 里每一项是一个「题位」：`{ "slot": "m-01", "domain": "...", "skill": "...", "difficulty": "easy", "question": null }`
  - `question` 填题目 id（引用 questions.json）或完整题目对象，就固定用这道题
  - `question` 为 null 时，从题库（questions.json 加上演示模考 `tests/demo.json` 里写的完整题目；不用 Practice Test 1 等正式模考的题，免得学生先在诊断里见过）自动挑一道：先找同技能同难度，再同技能，再同题型同难度，最后同题型
  - 题库不够时会少几道，说明页会提示「X of 22 questions are available」
- 估分（默认不显示，没有校准过）：这一科的能力分（Rasch 模型，`scoring.js`）换算成 200 + 6 × 能力分，取整到 10 分，误差大约 ±40。成绩里 `total` 是 null；两科都做过时，看板用各自最近一次合成一个预测总分
- 题目要原创或有授权，不能用真题，也不能改编真题

看板的题型占比（`catalog.js` 里 `DOMAINS` 的 `w` 和 `qs`）来自 College Board 公布的考试结构。建议和每周计划按「离目标的差距 × 占比」排先练哪个题型，技能详情里会标出「先练第 1/2/3」。

## 管理员后台（Supabase）

模考题可以放在网站自带的 `tests/` 文件夹，也可以在后台 `admin.html` 编辑，存进 Supabase。后台发布的模考会自动出现在模考页。

第一次设置：
1. Supabase 控制台 → SQL Editor，运行 `supabase/setup.sql`。
2. Authentication → Users → Add user → Create new user，填邮箱和密码，勾选 Auto Confirm User。
3. 在 SQL Editor 运行 `insert into public.admins (user_id) select id from auth.users where email = '你的邮箱';`
4. Authentication → Sign In / Providers，关掉 Allow new users to sign up（只有你能登录）。
5. 打开网站的 `admin.html` 登录。

权限由数据库控制：没发布的模考只有管理员能看到，只有管理员能新建、修改、删除。网站代码里只有 publishable key，不能放 secret / service_role key 或数据库密码。

只能上传原创或已获授权的题目。

`setup.sql` 可以重复运行，新功能需要新表时（比如高频词的 `vocab_words`、个人单词本的 `user_words`）把整个文件再运行一次就行，不会删掉已有的数据。

### 高频词

后台模考列表右上角点「管理高频词」（或打开 `admin.html#words`）：
- 数据库里还没有词时，可以一键把网站自带的 `words.json` 放进数据库，以后就在这里增删改。
- 一个个添加、编辑、删除；添加已有的词会切换成编辑它，不会直接覆盖。
- 批量导入：上传 PDF 或粘贴单词表，识别后在表里核对（单词、词性、中文、英文都能改），新词和已有的词会分开标出；已有的词默认只补空白的地方，勾选「覆盖」才会替换。
- 「导出 JSON」的格式和 `words.json` 一样，可以拿去替换它当备用。

中文意思和例句请自己写或用有授权的资料，不要整本复制别人的单词书。

### 自动识别考点和难度（免费）

`classify.js`：PDF 拆题后自动填考点、技能和难度，也可以点「自动识别考点和难度」。阅读和写作的题干很固定，考点和技能比较准；数学按关键词判断，把握低一些；难度只是粗估（看文章长度、用词、计算步骤）。自动填的题会标「自动识别」，管理员改一下或点「确认」后标签消失，没确认的在「检查」里会提醒。

### Claude 校对和分类（需要设置，按用量付费）

点「Claude 校对和分类」会把本模块的题分批（每批 5 道）发给 Claude：分类和难度、自己做一遍核对答案、找 PDF 识别错字（每处都可以点「采用」）。已经确认过的分类不会被改，Claude 有不同意见时只显示建议。

费用（粗估）：默认用 claude-opus-5-5，每道题大约 1–2 美分，一整套 98 题大约 1–2 美元；Secrets 里加 `CLAUDE_MODEL` = `claude-haiku-5-5` 会便宜很多（一整套几美分），但核对难题的答案不如 Opus 可靠。每次跑完后台会显示这次大约花了多少钱。

设置步骤：
1. 在 https://console.anthropic.com 注册（和 Claude 聊天的订阅是分开的，API 按用量另外付费），在 Billing 充值，建议在 Limits 里设一个每月花费上限；然后在 API Keys 创建一个 key。
2. Supabase 控制台 → Edge Functions → Deploy a new function → Via Editor，函数名填 `classify-questions`，把 `supabase/functions/classify-questions/index.ts` 的内容整个粘贴进去，点 Deploy function。保留默认的 JWT 验证。
3. Edge Functions → Secrets，添加 `ANTHROPIC_API_KEY`，值是第 1 步的 key。可选：`CLAUDE_MODEL`。
4. 回到后台点「Claude 校对和分类」试一下。

API key 只放在 Supabase 的 Secrets 里：不要写进网站代码、不要提交到 GitHub，也不要发到聊天里。云函数会先检查登录的账号是不是管理员（`is_admin()`），别人拿不到也用不了。

### Claude 识别题目（PDF、Word、截图，需要设置，按用量付费）

后台编辑模考时，打开「导入题目到本模块」，选 PDF、Word（.docx）或截图（可以一次选多个；Google 文档先「文件 → 下载 → Microsoft Word (.docx)」），点「Claude 识别题目、答案和解析」：

1. 第 1 步（Claude Haiku，便宜、快）：每页（Word 里每张图片算一页，文字约 3000 字一页）看原图拆出题目，改掉识别错字（改了什么会列出来），数学写成 LaTeX，下划线写成 `__词__`，有图表、表格、几何图的题会截下配图。原文标了正确答案或解析的也会读出来。
2. 第 2 步（Claude Sonnet）：每 3 道题一组，自己做一遍，给出答案、考点、技能、难度、中文解析、每个错误选项为什么错。勾「同时写英文解析」才写英文。
   - 默认「批量模式」：走 Anthropic 的 Message Batches，价格是一半，但要等（通常几分钟，偶尔 1 小时以上）。提交后可以先做别的，结果到了自动填进来；关掉页面的话，下次打开同一套模考会接着取（待取的批次记在这台电脑的浏览器里）。可以点「取消批量做题」。
   - 取消勾选就马上做，每组大约 1 分钟。
   - 原文有答案、和 Claude 一致：直接用。原文有答案、和 Claude 不一样：先保留原文的答案并标红，可以点「改成 Claude 的答案」。原文没有答案：填上 Claude 的答案，标黄提醒核对。
3. 题目加到当前模块，分类标「Claude 识别」，逐题看完点「确认」，再保存。配图可以删掉或换一张，解析和错误选项解析都可以改。

费用（粗估，后台勾选时会显示）：批量模式、只写中文，每道题约 1 美分，一整套 98 题约 1 美元；加英文解析约 1.2 美分；不用批量翻倍。跑完会显示实际花费。不想花钱可以展开「不用 AI：按题号拆分」。整套题也可以直接发给项目里的 Claude 整理（走 Claude 订阅，不另外付 API 费）。

模型可以在 Secrets 里改：`IMPORT_EXTRACT_MODEL`（默认 `claude-haiku-5-5`）、`IMPORT_SOLVE_MODEL`（默认 `claude-sonnet-5-5`，改成 `claude-opus-5-5` 更准但贵一倍）。

设置步骤（和「Claude 校对和分类」用同一个 key）：
1. 如果还没有 Anthropic API key：按上面「Claude 校对和分类」第 1 步创建。
2. Supabase 控制台 → Edge Functions → Deploy a new function → Via Editor，函数名填 `import-questions`，把 `supabase/functions/import-questions/index.ts` 的内容整个粘贴进去，点 Deploy function。保留默认的 JWT 验证。
3. Edge Functions → Secrets 里要有 `ANTHROPIC_API_KEY`。

测试（不联网、不花钱，用假的云函数）：在网站目录运行 `python3 -m http.server 8000`，再运行 `node dev-tests/import/ai-import-e2e.js /tmp/impt`，文件夹用 `sh dev-tests/import/make-fixtures.sh /tmp/impt` 生成。

### 防止数据库自动暂停

Supabase 免费版一周内用得太少会自动暂停，暂停后登录和同步都用不了。`.github/workflows/keep-database-awake.yml` 每天自动读两次数据库来避免。失败时 GitHub 会发邮件，这时去 Supabase 后台点 Resume project。仓库连续 60 天没有任何改动时，GitHub 会停掉定时任务，要到 Actions 页面重新打开。官方只保证付费版不会暂停。

## 试点账号（Phase 0 验证）

网站有两种用法：**访客**不用登录，可以浏览和做题，记录只存在自己的浏览器里，不上传；**试点学生**用代号（P01–P99）和密码登录，作答会上传到 Supabase。每个试点学生一个独立账号。网站**不开放注册**，账号只能由管理员在后台新建；管理员后台仍然要登录。

- `login.html`：试点学生登录页。输入代号和密码；管理员也可以在这里用邮箱登录。下面有「Continue as a guest」回到网站。
- `pilot.js`：每个学生页面都会加载。访客的顶栏显示「Guest」和「Pilot sign in」；登录后显示代号、待上传条数和「Sign out」（做题页和模考页在「更多」菜单里）。
- 作答记录：做题页和模考的每次作答，除了照旧存在浏览器里，还会放进上传队列（`sat-sync-queue-v1`），分批写进 Supabase 的 `pilot_attempts` 表。每条有唯一 id，重复上传会被数据库忽略；断网时留在队列里，联网后自动补传。
- 换设备：登录后把云端自己的全部记录拉回本地：练习和错题重做、模考（成绩和逐题作答，逐题作答没到齐的模考下次再拉）、错因、复盘状态、单词本、学习设置。错题状态按合并后的全部记录重新算。之后每次打开页面、切回标签页（距上次拉取 30 秒以上）都会再拉一次，另一台设备刚做的题很快就能看到。
- 管理员账号不上传学习记录（作答、错题、单词本、模考只存在各自设备上）。测试跨设备同步请用试点代号登录。
- 补传：每次打开页面检查本机还没进过上传队列的作答和模考（比如断网打开页面时没认出账号、存储满时没进队列的记录），补传后写回 id，不会重复；复盘状态也是（写回 `eid`）；单词本和错因每台设备每个账号补传一次（`sat-backfill-v1`）。
- 其他同步的数据（`setup.sql` 第 12 部分）：模考成绩 `pilot_mock_results`（不存估分，只存每科每个模块答对几道和路线）、单词本记录 `pilot_vocab_events`（加词、删词、改释义、单词和错题的关联，只追加，按时间重放）、学习设置 `user_study_settings`（考试日期、目标分、学习目标、自己填的成绩；两台设备都改时以修改时间较新的为准）。
- 复盘状态（`setup.sql` 第 13 部分，`pilot_review_events`）：只追加，不修改。`started` 开始复盘、`finished` 完成复盘（`reviewed` 已复盘或 `needs` 需要再练，可带约好的重做时间 `due_at`）、`undone` 撤销（`undoes` 指向被撤销的那条）、`verified` 验证掌握。一道题现在的状态是没被撤销的 `finished` 里最新的一条，两台设备都复盘过时以时间较新的为准。「已掌握」仍然由作答记录算，`verified` 只记下做到的时间，在打开错题本时补记。
- 不会悄悄丢数据：队列不设上限，服务器确认收到才从队列删；服务器拒收的记录带主人 id 留在本机（`sat-sync-rejected-v1`），顶栏显示「not accepted」；浏览器存储满时顶栏提示「storage full」；账号被停用时提示「uploads paused」，记录留在本机。
- 还没同步的：每天的学习次数（`sat-activity-v1`，学习目标完成度）、笔记高亮、标记、上传的 PDF 错题。
- 同一台电脑换人登录：上一个人的本地学习数据先收起来，等他再登录时放回去，两个学生看不到彼此的记录。浏览器存储满、收不起来时拒绝登录并说明原因，页面不显示任何学习数据，绝不让下一个人看到或写进上一个人的记录。
- 估分：网站模考和诊断的估分没有用真实成绩校准过，现在不显示（`supabase-config.js` 的 `SAT_FLAGS.showScoreEstimates`），只显示答对题数；学生自己填的正式 / Bluebook 成绩照常显示。
- 权限（`supabase/setup.sql` 第 6–8 部分）：学生只能写入和读取自己的作答和错因，不能修改或删除；被停用的学生不能再写入；管理员能看全部。
- 同一台电脑上，访客和每个试点学生的本地数据（看板、错题、笔记、单词本等）分开：学生登录时访客的数据收起来，退出时放回。以前没人登录过的电脑上原有的记录算访客的，不会上传。
- `supabase-config.js` 里 `requireLogin: true` 可以关掉访客，所有学生页面都要先登录。

`pilot_attempts` 的字段按 Phase 0 验证方案：`question_id`、`selected_answer`、`is_correct`、`time_spent_seconds`、`vocabulary_lookup_count`（答题前双击查词的次数）、`translation_support_used`、`simplified_question_result`、`created_at`（作答时间），另加 `source`、`attempt_kind`（做题页里第一次做这道题是 `original`，以前做过、包括模考里做过的是 `retry`）、`parallel_of`、`set_id`、`received_at`。上传后不能修改。中文题意和平行题的界面还没做，对应的列现在是空的。

学生自报的错因（`reported_error_reason`）单独存在 `pilot_error_reports`：错题本里每次选、改选或取消错因，都调用 `Pilot.recordReason({ question_id, reason })`，加一行（`reason` 是 `english_comprehension` / `knowledge_gap` / `reasoning_mistake`（界面上叫「粗心」）/ `time_pressure`（需要 `setup.sql` 第 11 部分）；旧数据里还有 `other_unsure`；取消时为 null），`attempt_id` 自动对上这道题最近一次做错的作答。同一个人同一道题以最新一行为准，以前的选择保留。换设备登录时最新的错因会拉回 `sat-reasons-v1`。后台导出作答 CSV 时，`reported_error_reason` 一列按 `attempt_id` 补上；也可以单独导出全部错因记录。错因是学生自己的判断，不是诊断；和平行题结果是两种证据，分开分析。

### 第一次设置

1. Supabase → SQL Editor：把 `supabase/setup.sql` 整个再运行一次（不会删掉已有数据）。
2. Edge Functions → Deploy a new function → Via Editor，函数名填 `pilot-admin`，把 `supabase/functions/pilot-admin/index.ts` 整个粘贴进去，Deploy。保留默认的 JWT 验证。不需要另外加 Secrets。
3. Authentication → Sign In / Providers：确认 **Allow new users to sign up** 是关着的。
4. 打开 `admin.html` → 「试点学生」→ 新建 P01。把代号和密码交给学生。
5. 用 P01 在 `login.html` 登录做两道题，回后台看「最近的作答」里有没有。

学生代号对应的内部邮箱是 `p01@pilot.knowpathsat.com`（项目自己的域名 knowpathsat.com 下的子域名），只用来登录，不会发邮件，也不需要给这个子域名设置邮箱。如果第 4 步提示邮箱无效，把 `supabase-config.js` 的 `pilotEmailDomain` 和云函数 Secrets 里的 `PILOT_EMAIL_DOMAIN` 改成同一个别的域名，再新建。**账号建好后不要再改这个域名**，否则已有的学生会登录不上。

后台「试点学生」可以：新建账号、停用和恢复（停用后不能登录，也不能再上传；数据保留）、重置密码、查看每个学生的作答数和最近作答、导出全部作答为 CSV（只带代号，不带账号的内部编号）。

**不要**在后台备注里写学生的真实姓名、学校或联系方式；代号和真人的对应表自己线下保管。邀请学生前先完成未成年人隐私审查和家长同意。

### 测试

`dev-tests/system/system-e2e.js` 检查模考进度、换设备拉回的模考、错题本公式和做题页。不用假的 Supabase，在网站目录运行 `python3 -m http.server 8000` 后直接运行它。

`dev-tests/system/adaptive-e2e.js`：第 2 模块不随表现变化的模考，首页、导览、开考说明、成绩页都不能说它会变难或变易。

### 人工审核

诊断、模考、掌握验证和能力分析只用人工审核过的题（规则在 `js/data/eligibility.js`）。没审核的题只出现在普通练习里，标「草稿」。

- 审核名单是 `question-bank/reviews.json`。只有 Gary 明确批准的题才能加，AI 检查过不算：`node question-bank/approve.js --by Gary 题目id…`（审核时改过内容加 `--edited`，撤回用 `--revoke`）。它会改题目的 `status`、记下内容指纹、重新生成 `js/data/reviewed.js`。
- 批准以后又改了题，`node dev-tests/content/check-questions.js` 会报错，要重新审核。
- 一套诊断或模考里的题全部审核完才开放。后台发布的模考看每道题有没有勾「我已人工审核这道题」，勾了以后再改内容会自动取消。
- 测试：`node dev-tests/stats/mastery.js`、`dev-tests/system/eligibility-e2e.js`。其他测试用 `dev-tests/fixtures/approve-all.js` 假装全部审核过。

### 分析的门槛

按合格题数（人工审核过的不同题目，每道只看第一次作答，空白不算）决定写什么，都在 `js/data/stats.js` 的 `TIERS`：少于 5 道写数据不足；5–9 道只写答对几道；10–19 道写初步趋势；20 道以上再细分。这是暂行门槛，不是验证过的能力标准。网站不显示能力分、等级和预测分。测试：`dev-tests/stats/analytics-e2e.js`。

`node dev-tests/stats/plan.js` 检查今天的任务排序和「已掌握」的规则，不用浏览器，不到一秒。

`dev-tests/pilot/` 里有两套测试：

- `rls.sql`：在本地 PostgreSQL 上检查权限（学生只能写读自己的、不能改删、停用后不能写、重复上传被忽略、匿名用户读不到）。用法见文件开头。第 12、13 部分的新表用断言写，全部通过时最后打印 `ALL INTEGRITY RLS CHECKS PASSED`。
- `e2e.js` + `fake-supabase.js`：用 Playwright 在浏览器里走一遍登录、作答上传、断网补传、刷新、换人、换设备、后台建号和停用、导出 CSV。假的 Supabase 跑在本机，不连真实数据库。
- `sync-devices-e2e.js`：同一个试点账号两台设备：没进过队列的旧记录补传、切回标签页拉回新作答、清空单词释义也同步；管理员账号不上传。
- `review-sync-e2e.js`：同一个试点账号两台设备的复盘状态：旧记录补传、完成、改标、撤销（含断网时撤销）、验证掌握，另一个学生和访客看不到。
- `integrity-e2e.js`：数据完整性。两个独立账号各自做题、模考、存词、改设置，检查每个人只看得到自己的（本地和 API 都查）、冒充别人写入被拒绝；换新设备后全部恢复，并和云端原始记录逐条对比；请求中断、服务器收到但回应丢失、断网刷新后补传都不丢不重复；拒收记录不卡队列；存储满时拒绝换人登录。每套浏览器测试前都要重新启动 `fake-supabase.js`。
- `account-safety-e2e.js`：换账号的安全：另一个标签页换账号后旧标签页停下、不串号；登录信息被换掉时不上传；存储不够时两个人的数据都不丢；换到一半在每一步打断都能恢复。
- `scores-sync-e2e.js`（规则单测 `dev-tests/stats/scores.js`）：两台设备同时加成绩、断网加、删除不复活、读写之间被抢先、回应丢失后重试、两个标签页、旧格式。

## 学习语言偏好

三项分开设置，学生可以选英文界面、中文解析、双语单词：

| 设置 | 字段 | 选项 |
|---|---|---|
| 网站语言（菜单、按钮、导航） | `ui_language` | `en` / `zh` |
| 解析语言 | `explanation_language` | `en` / `zh` / `both` |
| 单词学习 | `vocabulary_language` | `en`（英文释义和例句）/ `both`（英文 + 中文意思）/ `zh`（中文意思 + 英文例句） |

**语言规则**：SAT 题目、选项、限时模考永远是英文（`practice.html`、`mock.html` 固定英文界面），设置只影响界面、解析、单词释义和反馈。

- **用到时再问**：第一次来，页面最上面有一行「网站语言」，不挡页面，不回答也能用。第一次看到解析时，在解析上面问一次解析语言（查单词跟着用）。第一次做题只出现一条小提示，第二条等下次来再说；第一次做错时写明错题在错题本里。每样只出现一次，以后在「设置」（`settings.html`）里改。以前设置过的人都不再问。测试：`dev-tests/pilot/prefs-e2e.js`。
- **访客**：存在浏览器 localStorage 的 `sat-prefs-v1`。
- **试点学生**：同时存在 Supabase 的 `user_preferences` 表（`setup.sql` 第 9 部分，RLS：只能读写自己那一行，不能删；管理员能看全部）。已经建好的账号没有这一行，第一次登录也会弹出设置。换设备登录时以云端为准，不会被新设备覆盖；第一次登录、云端还没有记录时，把这台设备上访客已经选好的设置带上去。离线时改的设置联网后上传，按 `updated_at` 判断哪边更新。
- **单题切换**：每道题的解析右上角有 `EN / 中文 / EN + 中`，只切换这一道，不改全局设置。题库里有 `explanation_en` 的题才能切换（格式见 `question-bank/FORMAT.md`），现在只有 4 道有英文解析，其余题选英文解析时会显示中文并提示。
- **使用记录**（只记试点学生，`pilot_language_events`，`setup.sql` 第 10 部分）：看解析时显示的语言（按偏好自动显示 `default`，自己切换 `toggle`）、查词时显示了哪种释义、首次设置是保存还是跳过。**只是辅助证据**：选中文、点开中文解析不代表英语不好，不进入能力判断。
- 设置时不问学生是不是英语母语者，让他们自己选学习方式。

## 本地预览

直接双击 index.html 打不开题库（浏览器不允许本地页面读文件），要起一个小服务器：

```
cd web
python3 -m http.server 8000
```

然后浏览器打开 http://localhost:8000 。

## 免费上线（GitHub Pages）

1. 在 GitHub 建一个仓库，把 web 文件夹里的文件放到仓库根目录。
2. 仓库 Settings → Pages → Source 选 "Deploy from a branch"，分支选 main，目录选 / (root)。
3. 等一两分钟，网址是 `https://你的用户名.github.io/仓库名/`。
4. 自己的域名：仓库根目录的 `CNAME` 文件写着 `knowpathsat.com`。在域名商那里加 DNS 记录（4 条 A 记录指向 185.199.108.153、185.199.109.153、185.199.110.153、185.199.111.153，www 加一条 CNAME 指向 `你的用户名.github.io`），再到 Settings → Pages 的 Custom domain 填 `knowpathsat.com`，等证书好了勾选 Enforce HTTPS。

## 上线前

把 `app.js` 第一行的 `SHOW_DRAFTS` 改成 `false`，网站就只显示审核过（status 为 reviewed）的题。

## Desmos 计算器

数学题的计算器用 Desmos API v1.12。密钥写在 `exam-tools.js` 开头的 `DESMOS_API_KEY`，是在 https://www.desmos.com/my-api 申请的正式密钥（这种密钥本来就会出现在网页代码里，可以公开）。Claude 的预览页面不允许加载 Desmos，上线后才能看到。
