const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1200, height: 900 } });
  const html = `<html><body style="font-family:Georgia;padding:30px;width:1100px">
  <div style="color:#888">Question 7 of 22 &nbsp; Mark for Review</div>
  <p><b>7</b></p>
  <svg width="420" height="300" style="border:1px solid #999"><line x1="40" y1="260" x2="400" y2="260" stroke="#000"/><line x1="40" y1="20" x2="40" y2="260" stroke="#000"/><polyline points="40,240 120,200 200,150 280,110 360,60" fill="none" stroke="#06c" stroke-width="3"/><text x="180" y="290">Year</text></svg>
  <p>The graph shows the number of trees y planted x years after 2010. What is the slope of the line?</p>
  <p>A) 0.5 &nbsp; B) 1 &nbsp; C) 2 &nbsp; D) 4</p><p style="color:green">Correct Answer: C</p></body></html>`;
  await p.setContent(html); await p.screenshot({ path: 'shot.png' });
  await p.setContent('<html><body style="font-family:Georgia;padding:40px"><p>1.</p><p>If 3x + 5 = 20, what is the value of x?</p><p>A) 3</p><p>B) 5</p><p>C) 7</p><p>D) 15</p></body></html>');
  await p.pdf({ path: 'q.pdf', format: 'Letter' });
  await b.close();
})();
