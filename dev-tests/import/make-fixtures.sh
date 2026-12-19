#!/bin/sh
# 生成 ai-import-e2e.js 用的测试文件：shot.png（带折线图的截图）、q.pdf（文字版 PDF）、test.docx（带下划线、图片、表格）
# 用法：sh dev-tests/import/make-fixtures.sh /tmp/impt
set -e
OUT="${1:-/tmp/impt}"; mkdir -p "$OUT"
HERE="$(cd "$(dirname "$0")" && pwd)"
(cd "$OUT" && node "$HERE/make-fixtures.js")
python3 - "$OUT" <<'PY'
import sys, docx
out = sys.argv[1]
d = docx.Document()
d.add_paragraph('Reading and Writing Module 1')
p = d.add_paragraph('Botanist Ada Lin argues that the plant\u2019s growth is ')
r = p.add_run('conspicuous'); r.underline = True
p.add_run(' only in spring.')
d.add_paragraph('As used in the text, what does the word \u201cconspicuous\u201d most nearly mean?')
for c in ['A) Noticeable', 'B) Hidden', 'C) Brief', 'D) Costly']: d.add_paragraph(c)
d.add_picture(out + '/shot.png')
t = d.add_table(rows=2, cols=2); t.cell(0, 0).text = 'Year'; t.cell(0, 1).text = 'Trees'; t.cell(1, 0).text = '2010'; t.cell(1, 1).text = '40'
d.save(out + '/test.docx')
PY
echo "done: $OUT"
