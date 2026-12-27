'use strict';
// GitHub reçoit les images en texte (base64), parfois découpé en morceaux (logo.jpg.b64.0, logo.jpg.b64.1…) :
// ce script recrée les vraies images avant le démarrage du site. Lancé par Render pendant la construction
// (voir buildCommand dans render.yaml).
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'public');
const parts = {};
for (const f of fs.readdirSync(dir)) {
  const m = f.match(/^(.+)\.b64(?:\.(\d+))?$/);
  if (m) (parts[m[1]] ||= []).push({ f, n: Number(m[2] || 0) });
}
for (const [name, list] of Object.entries(parts)) {
  const out = path.join(dir, name);
  if (fs.existsSync(out)) continue;
  const text = list.sort((a, b) => a.n - b.n).map(p => fs.readFileSync(path.join(dir, p.f), 'utf8')).join('');
  fs.writeFileSync(out, Buffer.from(text.replace(/\s+/g, ''), 'base64'));
  console.log(`Image recréée : public/${name}`);
}
