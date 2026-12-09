# SAT 练习网站（第一版）

纯前端网站，没有服务器，也没有数据库。

- `index.html`：首页（导航）
- `section.html`：练习页，阅读和写作、数学两个科目在同一页，网址后加 `#reading-writing` 或 `#math` 跳到对应位置
- `mock.html`、`mock.js`、`mock.css`：模考（规则见下面「模考格式」）
- `admin.html`、`admin.js`、`admin.css`：管理员后台（登录、新建和编辑整套模考、从 PDF 导入题目、试做、发布）
- `supabase-config.js`：Supabase 网址和 publishable key（可以公开）。数据库设置脚本在 `supabase/setup.sql`
- `exam-tools.js`：做题页和模考共用的 Desmos 计算器、公式表、左右分栏拖动
- `practice.html`：做题页，网址后加 `#math`、`#reading-writing`、`#wrong` 或考点名（如 `#algebra`）可以直接进入对应内容
- `dashboard.html`、`dashboard.js`、`dashboard.css`：学习看板。考试倒计时（默认下一次官方考试，官方日期写在 `dashboard.js` 开头的 `OFFICIAL`，每年要按 College Board 日历更新一次）、成绩折线图、各题型正确率对比、分析建议和考前计划。做题页和模考会记录每道题的用时（`sat-answers-v1` 的 `sec`、模考成绩里的 `time`），看板用它分析答题节奏；能力分按题目难度加权（Rasch 模型，简单 -1、中等 0、难 +1）
- `skills.js`：College Board 的 30 个具体技能和每个技能的提高建议，看板、做题页（`practice.html#skill-words-in-context` 只练一个技能）和管理员后台共用。看板的技能详情里每个技能都有 Khan Academy 链接（Khan 的具体课程地址经常变，所以链到站内搜索；总课程是 https://www.khanacademy.org/digital-sat）
- `vocab.html`：查单词和单词本（中英切换、遮住一边自测）
- `words.js`：查词和单词本的公共代码
- `words.json`：SAT 常用词词库（单词、词性、英文释义、中文、例句）
- `mistakes.html`：错题本。网站练习的错题可以导出为 Word；也可以上传自己的 PDF，识别文字、加备注、保存、导出 Word（.docx）
- `vendor/`：第三方库（pdf.js 读 PDF，docx 生成 Word），放在本地是为了不依赖外部网站。扫描版 PDF 的文字识别用 Tesseract.js，需要联网时才从 jsdelivr 加载
- `goals.html`：每日和每周学习目标（可调整目标数、添加自定义目标）
- `goals.js`：学习记录和目标的公共代码（做题、复习错题、新单词、学习时间自动记录；学习时间按做题页和模考里的计时累计，离开页面时暂停）
- `i18n.js`、`i18n-en.js`：中英文切换。界面文字写中文，英文翻译放在 `i18n-en.js`；新增界面文字时要在那里加一行
- `style.css`：全站样式。开头的 `--font-ui`、`--font-serif` 和颜色变量参考 Bluebook（Roboto + Noto Serif，浅蓝顶栏、蓝色按钮）
- `exam.css`：做题页的考试界面布局（顶栏、左右分栏、题号栏、排除选项、题目导航、计算器面板）
- `app.js`：做题逻辑（筛选、判分、解析、错题记录；做错后可以「再来一道同类题」，优先同技能、还没做对过的题）
- `questions.json`：题库，格式见 `question-bank/FORMAT.md`

查词时先查 words.json，查不到再用免费的在线英英词典 dictionaryapi.dev（只有英文释义）。在 Claude 的预览页面里在线词典用不了，上线后才能用。

做题记录和单词本都存在学生自己浏览器的 localStorage 里，换电脑或清空浏览器就没了。账号和云端记录放在第 3 步做。

## 模考格式

模考放在 `tests/` 文件夹：`tests/index.json` 是列表，每套题一个 JSON 文件（参考 `tests/demo.json`）。

- `sections`：两个部分，`reading_writing` 和 `math`，按顺序考
- 每个部分有 `modules.m1`、`modules.m2_easier`、`modules.m2_harder`；第 1 模块答对比例 ≥ `route_threshold`（默认 0.6）进入难的第 2 模块
- 每个模块有 `time`（秒）和 `questions`（题目 id，引用 questions.json；或直接写完整题目）
- 正式规则：阅读和写作每模块 27 题、1920 秒（32 分钟）；数学每模块 22 题、2100 秒（35 分钟）；`break_seconds` 600（休息 10 分钟）
- `allow_early_submit`：默认允许时间没到就提前交卷（和 Bluebook 一样）；设成 false 就必须等时间用完
- 分数是估算（200–800 每科，总分 400–1600），不是官方算法

### 诊断测试（`tests/diagnostic-math.json`、`tests/diagnostic-rw.json`）

第一次来的同学先做这个，看板上也有入口（`mock.html#diagnostic-math`、`mock.html#diagnostic-rw` 直接打开说明页）。数学和阅读写作分开做，可以先做一科。

- `"type": "diagnostic"`，在 `tests/index.json` 里加 `"diagnostic": true`，列表会显示「Start here」和上次的分数
- 每个文件只有一个部分、一个模块，长度和正式考试的第 1 模块一样：数学 22 题 35 分钟，阅读和写作 27 题 32 分钟
- 各题型的题数按正式考试的比例：数学 代数 8、高级数学 8、数据分析 3、几何 3；阅读和写作 写作手法与结构 8、信息与观点 7、标准英语规范 7、观点表达 5。阅读和写作按正式考试的顺序排，数学从易到难
- `questions` 里每一项是一个「题位」：`{ "slot": "m-01", "domain": "...", "skill": "...", "difficulty": "easy", "question": null }`
  - `question` 填题目 id（引用 questions.json）或完整题目对象，就固定用这道题
  - `question` 为 null 时，从题库（questions.json 加上其他模考里写的完整题目）自动挑一道：先找同技能同难度，再同技能，再同题型同难度，最后同题型
  - 题库不够时会少几道，说明页会提示「X of 22 questions are available」
- 估分：这一科的能力分（Rasch 模型，和看板一样）换算成 200 + 6 × 能力分，取整到 10 分，误差大约 ±40。成绩里 `total` 是 null；两科都做过时，看板用各自最近一次合成一个预测总分
- 题目要原创或有授权，不能用真题，也不能改编真题

看板的题型占比（`dashboard.js` 里 `DOMAINS` 的 `w` 和 `qs`）来自 College Board 公布的考试结构。建议和每周计划按「离目标的差距 × 占比」排先练哪个题型，技能详情里会标出「先练第 1/2/3」。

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

## 上线前

把 `app.js` 第一行的 `SHOW_DRAFTS` 改成 `false`，网站就只显示审核过（status 为 reviewed）的题。

## Desmos 计算器

数学题的计算器用 Desmos API v1.12。密钥写在 `exam-tools.js` 开头的 `DESMOS_API_KEY`，是在 https://www.desmos.com/my-api 申请的正式密钥（这种密钥本来就会出现在网页代码里，可以公开）。Claude 的预览页面不允许加载 Desmos，上线后才能看到。
