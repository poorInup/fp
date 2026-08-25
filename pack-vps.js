/**
 * Собирает папку deploy/vps-bundle/ для копирования на Windows VPS.
 * Запуск: node scripts/pack-vps.js
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'deploy', 'vps-bundle');

const COPY_DIRS = ['lib', 'assets', 'vendor'];
const COPY_FILES = [
  'server.js',
  'package.json',
  'package-lock.json',
  'index.html',
  'tonconnect-manifest.json',
  'welcome_vid1eo.mp4',
];

function rmrf(dir) {
  if (!fs.existsSync(dir)) return;
  fs.rmSync(dir, { recursive: true, force: true });
}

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

rmrf(out);
fs.mkdirSync(out, { recursive: true });

for (const dir of COPY_DIRS) {
  copyDir(path.join(root, dir), path.join(out, dir));
}
for (const file of COPY_FILES) {
  const src = path.join(root, file);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(out, file));
}

const deployDir = path.join(out, 'deploy');
fs.mkdirSync(deployDir, { recursive: true });
const caddy = path.join(root, 'Caddyfile');
if (fs.existsSync(caddy)) fs.copyFileSync(caddy, path.join(deployDir, 'Caddyfile'));
const envEx = path.join(root, 'deploy', 'env.vps.example');
if (fs.existsSync(envEx)) fs.copyFileSync(envEx, path.join(out, '.env.example'));

const readme = path.join(root, 'deploy', 'DEPLOY-VPS.md');
if (fs.existsSync(readme)) fs.copyFileSync(readme, path.join(out, 'DEPLOY-VPS.md'));

console.log('OK:', out);
console.log('Скопируйте всю папку vps-bundle на сервер (ZIP / RDP / scp).');
