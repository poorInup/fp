const s = require('fs').readFileSync(require('path').join(__dirname, '../assets/js/dashboard.js'), 'utf8');
const routes = [
  'admin/credit-self', 'admin/volume-override', 'admin/deal-counts-override',
  'owner/ban', 'owner/unban', 'owner/settings', 'owner/broadcast',
  'owner/whitelist/add', 'owner/resolve-user', 'owner/validate-chat',
  'owner/escrow-accounts/active',
  'owner/ban",',
];
for (const r of routes) {
  const i = s.indexOf(r);
  if (i < 0) continue;
  console.log('\n########', r);
  console.log(s.substring(i - 80, i + 450));
}
