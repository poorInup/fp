const s = require('fs').readFileSync(require('path').join(__dirname, '../assets/js/dashboard.js'), 'utf8');
const parts = s.split('CONFIG.apiUrl}/');
for (let i = 1; i < parts.length; i++) {
  const route = parts[i].match(/^(admin|owner)\/[a-z0-9_/-]+/);
  if (!route) continue;
  const ctx = parts[i].slice(0, 500);
  const method = ctx.includes("method:'POST'") || ctx.includes('method:"POST"') ? 'POST' : 'GET';
  console.log(method, route[0]);
}
