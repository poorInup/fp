const s = require('fs').readFileSync(require('path').join(__dirname, '../assets/js/dashboard.js'), 'utf8');
const chunks = s.split('admin/').slice(1).concat(s.split('owner/').slice(1));
const seen = new Set();
for (const c of chunks.slice(0, 80)) {
  const path = c.match(/^[a-z0-9_-]+/);
  if (!path) continue;
  const key = path[0];
  if (seen.has(key)) continue;
  const idx = s.indexOf(path[0].startsWith('me') ? `admin/${key}` : `owner/${key}`);
  if (idx < 0) continue;
  seen.add(key);
  console.log('\n===', key, '===');
  console.log(s.substring(idx, idx + 350));
}
