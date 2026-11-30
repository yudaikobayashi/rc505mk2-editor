// node tools/build.mjs: copies what the page needs into dist/ (the folder Cloudflare serves):
// index.html, favicon.svg, LICENSE and src/. Tests, tools and local/ stay out.
import fs from 'node:fs';
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist');
for (const f of ['index.html', 'favicon.svg', 'LICENSE']) fs.copyFileSync(f, `dist/${f}`);
fs.cpSync('src', 'dist/src', { recursive: true });
console.log('dist/ ready');
