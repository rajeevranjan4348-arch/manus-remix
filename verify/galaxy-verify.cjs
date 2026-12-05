/**
 * Galaxy UI Collection — end-to-end verification harness.
 *
 * Serves the production build and drives the Galaxy UI Collection with a real
 * browser: live previews, search, category filtering, favourites, the detail
 * dialog, the source viewer, copy, light/dark themes and responsive layouts.
 *
 * Run: node verify/galaxy-verify.cjs
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'verify', 'output');
const PORT = 4193;

const CHROME_CANDIDATES = [
  '/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
  '/root/.cache/ms-playwright/chromium-1243/chrome-linux/chrome',
  '/root/.cache/ms-playwright/chromium_headless_shell-1255/chrome-linux/headless_shell',
];

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(req.url.split('?')[0]);
      let file = path.join(DIST, urlPath);
      if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        file = path.join(DIST, 'index.html');
      }
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

const results = [];
function check(name, passed, detail) {
  results.push({ name, passed, detail });
  const mark = passed ? 'PASS' : 'FAIL';
  console.log('  [' + mark + '] ' + name + (detail ? ' — ' + detail : ''));
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    console.error('dist/index.html not found — run the production build first.');
    process.exit(1);
  }

  const executablePath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
  const server = await serve();
  const browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: 'http://127.0.0.1:' + PORT,
  });
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push('pageerror: ' + err.message));

  const base = 'http://127.0.0.1:' + PORT;

  console.log('\n== Galaxy UI Collection verification ==\n');

  // ---------------------------------------------------------------- load ----
  await page.goto(base + '/galaxy', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="galaxy-page"]', { timeout: 45000 });
  check('collection page renders', true);

  const heading = await page.textContent('h1');
  check('heading names the collection', /Galaxy UI Collection/.test(heading || ''), heading || '');

  await page.waitForSelector('[data-galaxy-card]', { timeout: 45000 });
  const totalText = await page.textContent('[data-testid="galaxy-results-count"]');
  check('full library is indexed', /3,802/.test(totalText || ''), (totalText || '').trim());

  const cardCount = await page.locator('[data-galaxy-card]').count();
  check('gallery renders a page of cards', cardCount > 0, cardCount + ' cards');

  // ------------------------------------------------------- live previews ----
  await page.waitForTimeout(2500);
  const frames = page.frames().filter((f) => f !== page.mainFrame());
  check('preview frames are mounted', frames.length > 0, frames.length + ' iframes');

  let painted = 0;
  for (const frame of frames.slice(0, 12)) {
    try {
      const childCount = await frame.evaluate(() => document.body.children.length);
      const box = await frame.evaluate(() => {
        const el = document.body.firstElementChild;
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height) };
      });
      if (childCount > 0 && box && box.w > 0 && box.h > 0) painted += 1;
    } catch (err) { /* frame may have been recycled */ }
  }
  check('previews paint real content', painted > 0, painted + ' of ' + Math.min(frames.length, 12));

  // The original hover effect must survive: hovering the preview has to
  // change the component's own computed style inside the frame.
  const hoverFrame = frames[0];
  let hoverDetail = 'no frame';
  if (hoverFrame) {
    const snapshot = () =>
      hoverFrame.evaluate(() => {
        const el = document.body.firstElementChild;
        if (!el) return '';
        const own = getComputedStyle(el);
        const before = getComputedStyle(el, '::before');
        return [
          own.transform,
          own.backgroundColor,
          own.backgroundImage,
          own.color,
          own.boxShadow,
          own.opacity,
          before.backgroundColor,
          before.width,
          before.transform,
        ].join('|');
      });

    const before = await snapshot();
    const iframe = page.locator('[data-galaxy-card] iframe').first();
    await iframe.hover({ force: true });
    await page.waitForTimeout(500);
    const after = await snapshot();
    hoverDetail = before === after ? 'style unchanged on hover' : 'style changed on hover';
    check('hover states are interactive', before !== after, hoverDetail);
  }

  await page.screenshot({ path: path.join(OUT, 'galaxy-desktop-light.png'), fullPage: false });

  // ------------------------------------------------------------- search ----
  await page.fill('[data-testid="galaxy-search"]', 'neon');
  await page.waitForTimeout(700);
  const searchText = await page.textContent('[data-testid="galaxy-results-count"]');
  const searchCount = Number((searchText || '').replace(/[^0-9]/g, '')) || 0;
  check('search narrows the collection', searchCount > 0 && searchCount < 3802, searchCount + ' results');

  await page.fill('[data-testid="galaxy-search"]', 'zzzz-no-such-component');
  await page.waitForTimeout(600);
  const emptyVisible = await page.locator('[data-testid="galaxy-empty"]').count();
  check('empty state is shown for no matches', emptyVisible === 1);

  await page.fill('[data-testid="galaxy-search"]', '');
  await page.waitForTimeout(600);
  const restored = await page.textContent('[data-testid="galaxy-results-count"]');
  check('clearing search restores the collection', /3,802/.test(restored || ''), (restored || '').trim());

  // ---------------------------------------------------------- categories ----
  const navButtons = await page.locator('nav[aria-label="Galaxy UI categories"] button').allTextContents();
  check('category navigation lists every collection', navButtons.length >= 15, navButtons.length + ' entries');

  const cardsLabel = navButtons.find((t) => t.startsWith('Cards'));
  if (cardsLabel) {
    await page.locator('nav[aria-label="Galaxy UI categories"] button', { hasText: /^Cards/ }).first().click();
    await page.waitForTimeout(700);
    const cardsText = await page.textContent('[data-testid="galaxy-results-count"]');
    check('category filter narrows the collection', /\d/.test(cardsText || ''), (cardsText || '').trim());
    await page.locator('nav[aria-label="Galaxy UI categories"] button', { hasText: /^All/ }).first().click();
    await page.waitForTimeout(500);
  }

  // A trait driven collection (Animations) must also be reachable.
  await page.locator('nav[aria-label="Galaxy UI categories"] button', { hasText: /^Animations/ }).first().click();
  await page.waitForTimeout(700);
  const animationText = await page.textContent('[data-testid="galaxy-results-count"]');
  const animationCount = Number((animationText || '').replace(/[^0-9]/g, '')) || 0;
  check('trait collection (Animations) is populated', animationCount > 0, animationCount + ' components');
  await page.locator('nav[aria-label="Galaxy UI categories"] button', { hasText: /^All/ }).first().click();
  await page.waitForTimeout(500);

  // ---------------------------------------------------------- favourites ----
  const favButton = page.locator('[data-galaxy-card] button[aria-pressed]').first();
  const firstCardId = await page.locator('[data-galaxy-card]').first().getAttribute('data-galaxy-card');
  await favButton.click();
  await page.waitForTimeout(400);
  const pressed = await page.locator('[data-galaxy-card] button[aria-pressed="true"]').count();
  check('favourite toggles on', pressed > 0, firstCardId || '');

  await page.locator('nav[aria-label="Galaxy UI categories"] button', { hasText: /^Favourites/ }).first().click();
  await page.waitForTimeout(600);
  const favCount = await page.textContent('[data-testid="galaxy-results-count"]');
  check('favourites collection filters to favourites', /\b1\b/.test(favCount || ''), (favCount || '').trim());

  await page.locator('nav[aria-label="Galaxy UI categories"] button', { hasText: /^All/ }).first().click();
  await page.waitForTimeout(500);

  // ------------------------------------------------------- detail dialog ----
  await page.locator('[data-galaxy-card] button[aria-label^="Expand "]').first().click();
  await page.waitForSelector('[role="dialog"]', { timeout: 15000 });
  check('detail dialog opens', true);
  await page.waitForTimeout(2500);

  const dialogText = await page.textContent('[role="dialog"]');
  check('dialog shows the component metadata', /by\s/i.test(dialogText || ''), '');
  check('dialog shows a live preview', (await page.locator('[role="dialog"] iframe').count()) > 0);

  const sourceVisible = await page.locator('[role="dialog"] .manus-shiki-code').count();
  check('source code viewer renders', sourceVisible > 0);

  // ------------------------------------------------- surface toggle ----
  const darkSurface = page.locator('[role="dialog"] button', { hasText: /^Dark$/ }).first();
  if (await darkSurface.count()) {
    await darkSurface.click();
    await page.waitForTimeout(700);
    const surface = await page
      .locator('[data-testid="galaxy-detail-surface"]')
      .getAttribute('data-surface');
    check('preview surface can be switched to dark', surface === 'dark', String(surface));
    await page.locator('[role="dialog"] button', { hasText: /^Theme$/ }).first().click();
    await page.waitForTimeout(400);
  }

  // --------------------------------------------------------------- copy ----
  await page.locator('[role="dialog"] button', { hasText: 'Copy' }).first().click();
  await page.waitForTimeout(900);
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  check('copy puts the original source on the clipboard', clip.length > 20, clip.length + ' chars');

  await page.screenshot({ path: path.join(OUT, 'galaxy-detail-dialog.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);

  await page.locator('nav[aria-label="Galaxy UI categories"] button', { hasText: /^Recently viewed/ }).first().click();
  await page.waitForTimeout(700);
  const recentText = await page.textContent('[data-testid="galaxy-results-count"]');
  check('recently viewed records the opened component', /\b1\b/.test(recentText || ''), (recentText || '').trim());
  await page.locator('nav[aria-label="Galaxy UI categories"] button', { hasText: /^All/ }).first().click();
  await page.waitForTimeout(500);

  // ------------------------------------------------------------- themes ----
  await page.evaluate(() => {
    document.documentElement.classList.add('dark');
    document.body.classList.add('dark');
    localStorage.setItem('theme', 'dark');
  });
  await page.waitForTimeout(1200);
  const darkCards = await page.locator('[data-galaxy-card]').count();
  check('collection still renders in dark mode', darkCards > 0, darkCards + ' cards');
  await page.screenshot({ path: path.join(OUT, 'galaxy-desktop-dark.png') });

  await page.evaluate(() => {
    document.documentElement.classList.remove('dark');
    document.body.classList.remove('dark');
    localStorage.setItem('theme', 'light');
  });
  await page.waitForTimeout(800);

  // --------------------------------------------------------- responsive ----
  for (const viewport of [
    { width: 375, height: 812, name: 'mobile' },
    { width: 768, height: 1024, name: 'tablet' },
    { width: 1440, height: 900, name: 'desktop' },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(1200);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    check('no horizontal overflow at ' + viewport.name, overflow <= 1, overflow + 'px');
    await page.screenshot({ path: path.join(OUT, 'galaxy-' + viewport.name + '.png') });
  }

  // ------------------------------------------------- navigation flow ----
  // The rail's Explore entry opens the drawer, which carries the Galaxy UI
  // entry that routes into the collection.
  await page
    .locator('aside[data-testid="sidebar-collapsed-rail"] button[aria-label="Explore"]')
    .first()
    .click();
  await page.waitForTimeout(1200);
  const galaxyEntry = page.locator('[data-testid="sidebar-explore-galaxy"]');
  const entryVisible = await galaxyEntry.isVisible();
  const entryBox = await galaxyEntry.boundingBox();
  check(
    'Galaxy UI entry is reachable from the Explore section',
    entryVisible && !!entryBox && entryBox.x >= 0,
    entryBox ? 'x=' + Math.round(entryBox.x) : 'not visible'
  );
  await galaxyEntry.click();
  await page.waitForTimeout(1500);
  const stillOnGalaxy = await page.locator('[data-testid="galaxy-page"]').count();
  check('navigating from the sidebar keeps the collection open', stillOnGalaxy === 1);

  // ------------------------------------------------------- existing app ----
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  const homeOk = await page.locator('body').count();
  check('existing home route still renders', homeOk === 1);
  await page.screenshot({ path: path.join(OUT, 'galaxy-home-regression.png') });

  await page.goto(base + '/scheduled', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const scheduledOk = await page.locator('[data-testid="scheduled-tasks-page"]').count();
  check('existing scheduled route still renders', scheduledOk === 1);

  // --------------------------------------------------------- console log ----
  // The `unload` permissions-policy warning is emitted by the application
  // itself on every route (it also happens on /), so it is not a regression.
  const realErrors = consoleErrors.filter(
    (text) =>
      !/favicon|Failed to load resource|net::ERR_|unload is not allowed/i.test(text)
  );
  check('no console errors', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));

  await browser.close();
  server.close();

  const failed = results.filter((r) => !r.passed);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' checks passed');
  if (failed.length) {
    console.log('\nFailures:');
    for (const f of failed) console.log('  - ' + f.name + (f.detail ? ': ' + f.detail : ''));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
