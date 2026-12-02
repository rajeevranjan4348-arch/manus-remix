/**
 * Deku AI — post-change verification harness.
 *
 * 1. Icon system: asserts every lucide size lands on the canonical scale,
 *    that control glyphs are uniform, and that stroke weight is optical.
 * 2. App: loads the built app at mobile + desktop widths, records console
 *    errors/warnings, detects horizontal overflow, and captures screenshots.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const VERIFY = path.join(ROOT, 'verify');
const OUT = path.join(ROOT, 'verify', 'output');
const PORT = 4183;

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.map': 'application/json',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let urlPath = decodeURIComponent(req.url.split('?')[0]);
      let file = path.join(VERIFY, urlPath);
      if (!file.startsWith(VERIFY) && !file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
      if (urlPath === '/' || urlPath === '/index.html') {
        file = path.join(DIST, 'index.html');
      } else if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        const inDist = path.join(DIST, urlPath);
        if (fs.existsSync(inDist) && !fs.statSync(inDist).isDirectory()) file = inDist;
      }
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        const fallback = path.join(DIST, 'index.html');
        if (fs.existsSync(fallback)) file = fallback;
        else { res.writeHead(404); return res.end('not found'); }
      }
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

// Canonical scale the CSS must produce.
const EXPECTED = {
  12: { px: 12, stroke: 2.1 },  14: { px: 14, stroke: 2.25 },
  16: { px: 16, stroke: 2.35 }, 18: { px: 18, stroke: 2.35 },
  20: { px: 20, stroke: 2.3 },  22: { px: 22, stroke: 2.25 },
  24: { px: 24, stroke: 2.2 },  28: { px: 28, stroke: 2.1 },
  32: { px: 32, stroke: 2.0 },  40: { px: 40, stroke: 1.9 },
  48: { px: 48, stroke: 1.85 },
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });

  // Copy the built stylesheet next to the harness so the icon-system page
  // measures the exact CSS the app ships.
  const assetsDir = path.join(DIST, 'assets');
  const cssName = fs.readdirSync(assetsDir).find((f) => /^index-.*\.css$/.test(f));
  if (!cssName) throw new Error('Built CSS not found in ' + assetsDir);
  fs.copyFileSync(path.join(assetsDir, cssName), path.join(VERIFY, 'app.css'));
  console.log('using stylesheet:', cssName);
  const server = await serve();
  const CHROME_CANDIDATES = [
    '/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
    '/root/.cache/ms-playwright/chromium-1243/chrome-linux/chrome',
    '/usr/local/bin/chromium',
    '/usr/local/bin/google-chrome',
  ];
  const exe = CHROME_CANDIDATES.find((x) => fs.existsSync(x));
  if (!exe) throw new Error('No chromium binary found');
  const browser = await chromium.launch({
    executablePath: exe,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const results = { icon: [], app: [], errors: [] };

  /* ── 1. Icon system ─────────────────────────────────────────── */
  {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto('http://127.0.0.1:' + PORT + '/icons.html', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__READY__ === true, { timeout: 15000 });

    const rows = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('svg.lucide').forEach((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        out.push({
          id: el.id,
          w: Math.round(r.width * 100) / 100,
          h: Math.round(r.height * 100) / 100,
          stroke: parseFloat(cs.strokeWidth),
          scale: cs.scale,
        });
      });
      return out;
    });

    for (const [sizeStr, exp] of Object.entries(EXPECTED)) {
      const size = Number(sizeStr);
      const bare = rows.find((r) => r.id === 'bare-' + size);
      const inBtn = rows.find((r) => r.id === 'btn-' + size);
      const util = rows.find((r) => r.id === 'util-' + size);
      const bareOk = bare && Math.abs(bare.w - exp.px) < 0.6 && Math.abs(bare.stroke - exp.stroke) < 0.02;
      const btnOk = inBtn && Math.abs(inBtn.w - 16) < 0.6;
      const utilOk = util && Math.abs(util.w - 24) < 0.6;
      results.icon.push({
        size, expected: exp.px, got: bare ? bare.w : null, stroke: bare ? bare.stroke : null,
        strokeExpected: exp.stroke, bareOk: !!bareOk, btnOk: !!btnOk, utilOk: !!utilOk,
        btnWidth: inBtn ? inBtn.w : null, utilWidth: util ? util.w : null,
      });
    }
    await page.screenshot({ path: path.join(OUT, 'icons.png'), fullPage: true });
    await ctx.close();
  }

  /* ── 2. App across viewports ────────────────────────────────── */
  const VIEWPORTS = [
    { name: 'mobile-320', width: 320, height: 720 },
    { name: 'mobile-390', width: 390, height: 844 },
    { name: 'mobile-414', width: 414, height: 896 },
    { name: 'tablet-768', width: 768, height: 1024 },
    { name: 'desktop-1440', width: 1440, height: 900 },
  ];

  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
      isMobile: vp.width < 768,
      hasTouch: vp.width < 768,
    });
    const page = await ctx.newPage();
    const logs = [];
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text());
    });
    page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));

    try {
      await page.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(6000);
    } catch (e) {
      logs.push('navigation: ' + e.message);
    }

    const overflow = await page.evaluate(() => {
      const de = document.documentElement;
      const offenders = [];
      document.querySelectorAll('*').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > de.clientWidth + 1.5) {
          offenders.push({
            tag: el.tagName.toLowerCase(),
            cls: (el.className && el.className.baseVal !== undefined ? el.className.baseVal : String(el.className || '')).slice(0, 90),
            right: Math.round(r.right),
            id: el.id || '',
          });
        }
      });
      return {
        scrollWidth: de.scrollWidth,
        clientWidth: de.clientWidth,
        hasHorizontalOverflow: de.scrollWidth > de.clientWidth + 1,
        offenders: offenders.slice(0, 12),
      };
    });

    const info = await page.evaluate(() => ({
      title: document.title,
      bodyText: (document.body.innerText || '').slice(0, 400),
      iconCount: document.querySelectorAll('svg.lucide').length,
      iconSizes: Array.from(document.querySelectorAll('svg.lucide')).slice(0, 200).map((el) => {
        const r = el.getBoundingClientRect();
        return Math.round(r.width * 10) / 10;
      }),
      rawIcons: Array.from(document.querySelectorAll('svg.lucide')).slice(0, 200).map((el) => el.getAttribute('width')),
    }));

    await page.screenshot({ path: path.join(OUT, vp.name + '.png'), fullPage: false });
    results.app.push({ viewport: vp.name, overflow, logs: logs.slice(0, 25), logCount: logs.length, info });
    await ctx.close();
  }

  await browser.close();
  server.close();

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(results, null, 2));

  /* ── Report ─────────────────────────────────────────────────── */
  console.log('\n═══ ICON SYSTEM ═══');
  let iconFail = 0;
  for (const r of results.icon) {
    const ok = r.bareOk && r.btnOk && r.utilOk;
    if (!ok) iconFail++;
    console.log(
      (ok ? '  PASS ' : '  FAIL ') +
      'size ' + String(r.size).padStart(2) +
      ' -> ' + String(r.got).padStart(5) + 'px (want ' + r.expected + ')' +
      '  stroke ' + String(r.stroke).padStart(5) + ' (want ' + r.strokeExpected + ')' +
      '  in-button ' + r.btnWidth + 'px' +
      '  utility ' + r.utilWidth + 'px'
    );
  }

  console.log('\n═══ APP ═══');
  for (const a of results.app) {
    console.log(
      '  ' + a.viewport.padEnd(14) +
      ' overflow=' + (a.overflow.hasHorizontalOverflow ? 'YES' : 'no') +
      ' (' + a.overflow.scrollWidth + ' vs ' + a.overflow.clientWidth + ')' +
      '  icons=' + a.info.iconCount +
      '  console=' + a.logCount
    );
    if (a.logCount) a.logs.slice(0, 6).forEach((l) => console.log('        ' + l.slice(0, 160)));
    if (a.overflow.offenders.length) {
      a.overflow.offenders.forEach((o) => console.log('        overflow: <' + o.tag + '> ' + o.cls + ' right=' + o.right));
    }
    const sizes = a.info.rawIcons;
    const nonCanon = sizes.filter((w) => w && !['12','14','16','18','20','22','24','28','32','40','48'].includes(String(w)));
    console.log('        raw width attrs not on canonical scale: ' + (nonCanon.length ? JSON.stringify(nonCanon.slice(0, 12)) : 'none'));
  }
  console.log('\nicon failures: ' + iconFail);
  console.log('screenshots + report.json in verify/output/');
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
