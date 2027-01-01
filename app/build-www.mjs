// Builds app/www from the web arcade one folder up: runs the Vite build (base "./"), copies dist/ here and
// trims the page for a store app: no service worker, no install screen, no web manifest, no social preview
// image; native.js is added before the game bundle for haptics, pause/resume, the back button, share and links.
//
//   node build-www.mjs               build the web arcade, then copy it
//   node build-www.mjs --from DIR    copy an already built site (used for local tests)
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, '..');
const out = join(here, 'www');
const fromArg = process.argv.indexOf('--from');
let src = fromArg > 0 ? process.argv[fromArg + 1] : join(web, 'dist');

if (fromArg < 0) {
  console.log('▸ web build (npm run build in ' + web + ')');
  execSync('npm run build', { cwd: web, stdio: 'inherit' });
}
if (!existsSync(join(src, 'index.html'))) throw new Error('no index.html in ' + src);

// Files the app does not need: the service worker (assets are bundled), the browser install screen,
// the web manifest and the large social preview image.
const SKIP = new Set(['sw.js', 'welcome.js', 'manifest.webmanifest', 'icons/og.jpg', 'og.jpg']);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(src, out, {
  recursive: true,
  filter: (p) => !SKIP.has(relative(src, p).split('\\').join('/')),
});
cpSync(join(here, 'native.js'), join(out, 'native.js'));

let html = readFileSync(join(out, 'index.html'), 'utf8');
const cut = (re, what) => {
  if (!re.test(html)) throw new Error('index.html changed, could not remove: ' + what);
  html = html.replace(re, '');
};
cut(/[ \t]*<link rel="manifest"[^>]*>\n?/, 'manifest');
cut(/[ \t]*<script src="\.\/welcome\.js"><\/script>\n?/, 'welcome.js');
html = html.replace(/[ \t]*<meta name="apple-mobile-web-app-[^>]*>\n?/g, '').replace(/[ \t]*<meta name="mobile-web-app-capable"[^>]*>\n?/g, '');
// native.js is a classic script in <head>, so it runs before the module bundle (modules are deferred).
if (!/<\/title>/.test(html)) throw new Error('index.html has no <title>');
html = html.replace(/<\/title>/, '</title>\n    <script src="./native.js"></script>');
// The store app is "Meydan"; the web title carries the author's name for search engines.
html = html.replace(/<title>[^<]*<\/title>/, '<title>Meydan</title>');
writeFileSync(join(out, 'index.html'), html);

// size report and a check that nothing is loaded from the network at start
let bytes = 0, files = 0;
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); const s = statSync(p); if (s.isDirectory()) walk(p); else { bytes += s.size; files++; } } };
walk(out);
const remote = [...html.matchAll(/<(?:script|link rel="stylesheet"|img)[^>]*(?:src|href)="(https?:[^"]+)"/g)].map((m) => m[1]);
if (remote.length) throw new Error('the app page must not load anything from the network at start: ' + remote.join(', '));
console.log(`www ready: ${files} files, ${(bytes / 1048576).toFixed(2)} MB`);
