import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const swEntry = path.join(rootDir, 'src', 'sw.ts');
const swOutFile = path.join(distDir, 'sw.js');

const MAX_FILE_SIZE_BYTES = 8 * 1024 * 1024;
const ALLOWED_EXTS = new Set([
  '.js',
  '.mjs',
  '.css',
  '.html',
  '.ico',
  '.png',
  '.svg',
  '.woff',
  '.woff2',
  '.json',
]);

function shouldIgnore(relPosix) {
  if (relPosix === 'sw.js' || relPosix === 'sw.mjs') return true;
  if (relPosix.startsWith('workbox-')) return true;
  if (relPosix.includes('assets/aistudio/')) return true;
  if (relPosix.includes('assets/vendor/shiki-langs/')) return true;
  if (relPosix.includes('assets/vendor/shiki-themes/')) return true;
  // The Galaxy UI Collection ships ~3,800 component source files. They are
  // fetched on demand by the collection page, so precaching them would add
  // ~20 MB to the service worker install. Only the metadata index is precached.
  if (relPosix.startsWith('galaxy/') && relPosix !== 'galaxy/manifest.json') return true;
  if (/(?:^|\/)(?:shiki-lang-|vendor-syntax)[^/]*\.js$/.test(relPosix)) return true;
  return false;
}

function collectPrecacheManifest(dir, baseDir) {
  const entries = [];
  if (!fs.existsSync(dir)) return entries;

  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    for (const dirent of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, dirent.name);
      if (dirent.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!dirent.isFile()) continue;

      const relPosix = path.relative(baseDir, fullPath).split(path.sep).join('/');
      if (shouldIgnore(relPosix)) continue;

      const ext = path.extname(dirent.name).toLowerCase();
      if (!ALLOWED_EXTS.has(ext)) continue;

      const stat = fs.statSync(fullPath);
      if (stat.size > MAX_FILE_SIZE_BYTES) continue;

      // Assets built by Vite already include a content hash in their filename
      const hasContentHash = /^assets\/.+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/i.test(relPosix);
      const revision = hasContentHash
        ? null
        : crypto.createHash('md5').update(fs.readFileSync(fullPath)).digest('hex');

      entries.push({ url: relPosix, revision });
    }
  }

  entries.sort((a, b) => a.url.localeCompare(b.url));
  return entries;
}

async function buildServiceWorker() {
  if (!fs.existsSync(distDir)) {
    throw new Error(`dist directory not found at ${distDir}; run vite build first.`);
  }

  const manifestEntries = collectPrecacheManifest(distDir, distDir);

  const result = await esbuild.build({
    entryPoints: [swEntry],
    bundle: true,
    minify: true,
    format: 'iife',
    target: 'es2020',
    write: false,
    legalComments: 'none',
  });

  if (!result.outputFiles || result.outputFiles.length === 0) {
    throw new Error('esbuild produced no service worker output.');
  }

  const rawCode = result.outputFiles[0].text;
  const manifestJson = JSON.stringify(manifestEntries);
  const injectedCode = rawCode.replace(/self\.__WB_MANIFEST/g, manifestJson);

  fs.writeFileSync(swOutFile, injectedCode, 'utf8');
  const sizeKb = (Buffer.byteLength(injectedCode, 'utf8') / 1024).toFixed(2);
  console.log(`SW built: dist/sw.js (${sizeKb} kB, ${manifestEntries.length} precache entries)`);
}

buildServiceWorker().catch((err) => {
  console.error('[build-sw] Failed to build service worker:', err);
  process.exit(1);
});
