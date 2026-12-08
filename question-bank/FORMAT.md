# 题库格式说明（第 1 版）

所有题目存在一个 JSON 文件里：`{ "version": 1, "questions": [ ... ] }`。示例见 `questions.sample.json`。

## 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 唯一编号，如 `rw-cs-0001`（科目-大类-序号） |
| `section` | 是 | `reading_writing` 或 `math` |
| `domain` | 是 | 大类，见下表 |
| `skill` | 是 | 具体考点，如 `words_in_context`、`boundaries` |
| `difficulty` | 是 | `easy` / `medium` / `hard` |
| `type` | 是 | `multiple_choice`（选择题）或 `student_produced_response`（数学填空题） |
| `passage` | 否 | 阅读文章或题干短文；数学题一般为 `null` |
| `question` | 是 | 问题。数学公式用 `\\( ... \\)` 包起来（LaTeX，JSON 里反斜杠要写两次），美元符号 `$` 可以直接写，网页上用 KaTeX 显示 |
| `choices` | 选择题必填 | `[{ "label": "A", "text": "..." }]`，填空题为 `null` |
| `answer` | 是 | 选择题填字母；填空题填标准答案 |
| `acceptable_answers` | 填空题必填 | 所有算对的写法，如 `["0.5", "1/2"]` |
| `explanation` | 是 | 正确答案的解析（中文） |
| `choice_explanations` | 否 | 每个错误选项为什么错，学生最需要这部分 |
| `tags` | 否 | 自由标签，方便以后做错题分类 |
| `source` | 是 | `original`（原创）或 `licensed`（有授权）。网站只收这两种 |
| `author` | 是 | 出题人 |
| `status` | 是 | `draft`（草稿）→ `reviewed`（已审）。网站只显示 `reviewed` |

## 大类（domain）

按 College Board 公开的 Digital SAT 考试说明：

- 阅读和写作：`information_and_ideas`、`craft_and_structure`、`expression_of_ideas`、`standard_english_conventions`
- 数学：`algebra`、`advanced_math`、`problem_solving_data_analysis`、`geometry_trigonometry`
