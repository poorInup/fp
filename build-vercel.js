/**
 * Builds static frontend into dist/ for Vercel.
 * Set API_PUBLIC_URL in Vercel (e.g. https://animenftstars.online).
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, ent.name);
    const to = path.join(dest, ent.name);
    if (ent.isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

function normalizeApiUrl(raw) {
  const base = String(raw || 'https://api.example.com').trim().replace(/\/+$/, '');
  return base.endsWith('/api') ? base : `${base}/api`;
}

const apiUrl = normalizeApiUrl(process.env.API_PUBLIC_URL);
const frontUrl = String(process.env.FRONTEND_PUBLIC_URL || process.env.VERCEL_URL || '')
  .trim()
  .replace(/\/+$/, '');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

for (const dir of ['assets', 'vendor']) {
  copyDir(path.join(root, dir), path.join(dist, dir));
}

const iconDst = path.join(dist, 'assets', 'tonconnect-icon.png');
const iconSrc = path.join(root, 'assets', 'tonconnect-icon.png');
const imageSrc = path.join(root, 'image.png');
if (!fs.existsSync(iconDst)) {
  if (fs.existsSync(iconSrc)) fs.copyFileSync(iconSrc, iconDst);
  else if (fs.existsSync(imageSrc)) fs.copyFileSync(imageSrc, iconDst);
}

fs.copyFileSync(path.join(root, 'index.html'), path.join(dist, 'index.html'));

const manifestPath = path.join(root, 'tonconnect-manifest.json');
if (fs.existsSync(manifestPath)) {
  let manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (frontUrl) {
    manifest.url = frontUrl;
    manifest.name = manifest.name || 'Funpay OTC';
    manifest.iconUrl = `${frontUrl}/assets/tonconnect-icon.png`;
  }
  fs.writeFileSync(path.join(dist, 'tonconnect-manifest.json'), JSON.stringify(manifest, null, 2));
}

const configLines = [`window.FP_API_URL=${JSON.stringify(apiUrl)};`];
if (frontUrl) {
  configLines.push(`window.FP_TONCONNECT_URL=${JSON.stringify(frontUrl)};`);
  configLines.push('window.FP_TONCONNECT_NAME="Funpay OTC";');
  configLines.push(
    `window.FP_TONCONNECT_ICON=${JSON.stringify(`${frontUrl}/assets/tonconnect-icon.png`)};`,
  );
}
fs.writeFileSync(path.join(dist, 'config.js'), `${configLines.join('\n')}\n`);

console.log('Vercel build OK');
console.log('  API:', apiUrl);
if (frontUrl) console.log('  Frontend:', frontUrl);
