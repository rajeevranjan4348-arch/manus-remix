import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const vendorRoot = path.join(rootDir, 'dist', 'assets', 'vendor');

/**
 * Copies an ESM file from `srcDir` to `destDir` and recursively copies
 * any relative `./*.mjs` imports referenced by that file (used for Shiki
 * grammars that embed sub-grammars like html -> css/javascript or cpp -> cpp-macro).
 */
function copyEsmWithRelativeDeps(fileName, srcDir, destDir, visited) {
  if (visited.has(fileName)) return;
  visited.add(fileName);

  const srcPath = path.join(srcDir, fileName);
  if (!fs.existsSync(srcPath)) return;

  const content = fs.readFileSync(srcPath, 'utf8');
  fs.mkdirSync(destDir, { recursive: true });
  fs.writeFileSync(path.join(destDir, fileName), content, 'utf8');

  const relImportRegex = /(?:import|export)\s+[\s\S]*?\s+from\s+['"]\.\/([^'"]+\.mjs)['"]/g;
  let match;
  while ((match = relImportRegex.exec(content)) !== null) {
    copyEsmWithRelativeDeps(match[1], srcDir, destDir, visited);
  }
}

async function buildVendorBundles() {
  fs.mkdirSync(vendorRoot, { recursive: true });
  const startedAt = Date.now();

  // 1. Pre-bundle Three.js + JSM addons with code splitting so addons share one core Three chunk
  await esbuild.build({
    entryPoints: {
      three: path.join(rootDir, 'node_modules/three/build/three.module.js'),
      OrbitControls: path.join(rootDir, 'node_modules/three/examples/jsm/controls/OrbitControls.js'),
      RoomEnvironment: path.join(rootDir, 'node_modules/three/examples/jsm/environments/RoomEnvironment.js'),
      RectAreaLightUniformsLib: path.join(rootDir, 'node_modules/three/examples/jsm/lights/RectAreaLightUniformsLib.js'),
    },
    outdir: path.join(vendorRoot, 'three'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    splitting: true,
    minify: true,
    format: 'esm',
    target: 'es2020',
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  // 2. Pre-bundle Firebase Web SDK subpaths together with splitting so @firebase/app stays a single shared instance
  await esbuild.build({
    entryPoints: {
      app: path.join(rootDir, 'node_modules/firebase/app/dist/esm/index.esm.js'),
      auth: path.join(rootDir, 'node_modules/firebase/auth/dist/esm/index.esm.js'),
      firestore: path.join(rootDir, 'node_modules/firebase/firestore/dist/esm/index.esm.js'),
    },
    outdir: path.join(vendorRoot, 'firebase'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    splitting: true,
    minify: true,
    format: 'esm',
    target: 'es2020',
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  // 3. Pre-bundle D3 into a single minified ESM module.
  // Resolve through the package entry instead of a hardcoded source path:
  // d3 7.9.1+ no longer ships src/index.js to npm, while bun.lock may pin an
  // older version that does. `exports["."]` maps to dist/d3.mjs in every
  // supported version, so package resolution is stable across lockfiles.
  await esbuild.build({
    entryPoints: {
      d3: path.join(rootDir, 'node_modules/d3/dist/d3.mjs'),
    },
    outdir: path.join(vendorRoot, 'd3'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    minify: true,
    format: 'esm',
    target: 'es2020',
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  // 4. Pre-bundle GSAP into a single minified ESM module
  await esbuild.build({
    entryPoints: {
      gsap: path.join(rootDir, 'node_modules/gsap/index.js'),
    },
    outdir: path.join(vendorRoot, 'gsap'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    minify: true,
    format: 'esm',
    target: 'es2020',
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  // 5. Pre-bundle Shiki core, JS regex engine, and transformers into vendor/shiki
  await esbuild.build({
    entryPoints: {
      core: path.join(rootDir, 'node_modules/shiki/dist/core.mjs'),
      'engine-javascript': path.join(rootDir, 'node_modules/shiki/dist/engine-javascript.mjs'),
      transformers: path.join(rootDir, 'node_modules/@shikijs/transformers/dist/index.mjs'),
    },
    outdir: path.join(vendorRoot, 'shiki'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    splitting: true,
    minify: true,
    format: 'esm',
    target: 'es2020',
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  // 6. Pre-bundle Blink SDK (pure ESM package)
  await esbuild.build({
    entryPoints: {
      'blink-sdk': path.join(rootDir, 'node_modules/@blinkdotnew/sdk/dist/index.mjs'),
    },
    outdir: path.join(vendorRoot, 'blink'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    minify: true,
    format: 'esm',
    target: 'es2020',
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  // 7. Copy referenced pre-built Shiki languages & themes (and their embedded sub-grammars)
  const shikiHighlighterSrc = fs.readFileSync(
    path.join(rootDir, 'src', 'lib', 'shikiHighlighter.ts'),
    'utf8'
  );

  const langDir = path.join(rootDir, 'node_modules/@shikijs/langs/dist');
  const langOutDir = path.join(vendorRoot, 'shiki-langs');
  const langVisited = new Set();
  for (const m of shikiHighlighterSrc.matchAll(/@shikijs\/langs\/([a-z0-9_-]+)/gi)) {
    copyEsmWithRelativeDeps(`${m[1]}.mjs`, langDir, langOutDir, langVisited);
  }

  const themeDir = path.join(rootDir, 'node_modules/@shikijs/themes/dist');
  const themeOutDir = path.join(vendorRoot, 'shiki-themes');
  const themeVisited = new Set();
  for (const m of shikiHighlighterSrc.matchAll(/@shikijs\/themes\/([a-z0-9_-]+)/gi)) {
    copyEsmWithRelativeDeps(`${m[1]}.mjs`, themeDir, themeOutDir, themeVisited);
  }

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
  console.log(
    `Vendor bundles built in ${elapsed}s (three, firebase, d3, gsap, shiki, blink, ${langVisited.size} shiki langs, ${themeVisited.size} shiki themes)`
  );
}

buildVendorBundles().catch((err) => {
  console.error('[build-vendor] Failed to build vendor bundles:', err);
  process.exit(1);
});
