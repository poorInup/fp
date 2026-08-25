const s = require('fs').readFileSync(require('path').join(__dirname, '../assets/js/dashboard.js'), 'utf8');
const paths = new Set();
for (const m of s.matchAll(/apiUrl\}\/((?:admin|owner)\/[a-zA-Z0-9_/-]+)/g)) {
  paths.add('/api/' + m[1].replace(/[`$].*/, ''));
}
console.log([...paths].sort().join('\n'));
