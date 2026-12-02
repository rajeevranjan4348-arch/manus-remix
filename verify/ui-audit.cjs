/**
 * Deku AI — comprehensive runtime UI audit.
 *
 * Measures, at every target viewport and in both themes:
 *   A. console errors / warnings / page errors
 *   B. horizontal overflow (document + offending elements)
 *   C. click interception — does the element actually under a tap receive it?
 *   D. touch target size on coarse-pointer devices
 *   E. overlapping interactive elements (two clickable things in the same place)
 *   F. composer visibility / anchoring
 *   G. duplicate test ids
 *   H. full-viewport overlays that are not pointer-events:none
 *
 * Then drives the real interactions:
 *   I.  Chat <-> Work switching (composer must not move, indicator must move)
 *   J.  dropdown / overflow / plus-menu open + close
 *   K.  theme switch must not change geometry
 *   L.  virtual-keyboard simulation via --app-viewport-height
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'verify', 'output');
const PORT = 4184;

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let urlPath = decodeURIComponent(req.url.split('?')[0]);
      let file = path.join(DIST, urlPath);
      if (urlPath === '/' || urlPath === '/index.html') file = path.join(DIST, 'index.html');
      else if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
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

const VIEWPORTS = [
  { name: 'small-320',   width: 320, height: 568,  touch: true  },
  { name: 'android-360', width: 360, height: 740,  touch: true  },
  { name: 'android-390', width: 390, height: 844,  touch: true  },
  { name: 'android-412', width: 412, height: 915,  touch: true  },
  { name: 'tablet-768',  width: 768, height: 1024, touch: true  },
  { name: 'tablet-ls-1024', width: 1024, height: 768, touch: false },
  { name: 'desktop-1440', width: 1440, height: 900, touch: false },
  { name: 'desktop-1920', width: 1920, height: 1080, touch: false },
];

/* ── in-page probes ─────────────────────────────────────────── */
const PROBE = () => {
  const de = document.documentElement;
  const vw = de.clientWidth;
  const vh = de.clientHeight;

  const label = (el) => {
    const cls = (el.className && el.className.baseVal !== undefined ? el.className.baseVal : String(el.className || ''));
    return el.tagName.toLowerCase() +
      (el.id ? '#' + el.id : '') +
      (el.getAttribute('data-testid') ? '[' + el.getAttribute('data-testid') + ']' : '') +
      (cls ? '.' + cls.trim().split(/\s+/).slice(0, 3).join('.') : '');
  };

  const isVisible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    if (cs.pointerEvents === 'none') return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    if (el.classList && el.classList.contains('sr-only')) return false;
    return true;
  };

  const INTERACTIVE = 'button, a[href], [role="button"], [role="radio"], [role="tab"], [role="menuitem"], [role="option"], input:not([type="hidden"]), textarea, select, [role="switch"], [role="tabpanel"]';

  /* A/B — overflow */
  const overflowOffenders = [];
  document.querySelectorAll('body *').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.right > vw + 1.5) {
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed' || cs.position === 'absolute') return;
      overflowOffenders.push({ el: label(el), right: Math.round(r.right), width: Math.round(r.width) });
    }
  });

  /* C — click interception */
  const intercept = [];
  const interactive = Array.from(document.querySelectorAll(INTERACTIVE)).filter(isVisible);
  interactive.forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.left < 0 || r.bottom > vh || r.right > vw) return; // offscreen
    if (r.width < 4 || r.height < 4) return;
    const cx = Math.round(r.left + r.width / 2);
    const cy = Math.round(r.top + r.height / 2);
    if (cx < 0 || cy < 0 || cx > vw || cy > vh) return;
    const hit = document.elementFromPoint(cx, cy);
    if (!hit) { intercept.push({ el: label(el), reason: 'no-hit-target', x: cx, y: cy }); return; }
    if (hit === el || el.contains(hit) || hit.contains(el)) return;
    intercept.push({
      el: label(el),
      coveredBy: label(hit),
      x: cx, y: cy,
      coverZ: getComputedStyle(hit).zIndex,
      coverPos: getComputedStyle(hit).position,
    });
  });

  /* D — touch target size */
  const smallTargets = [];
  if (window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) {
    interactive.forEach((el) => {
      if (el.hasAttribute('data-size')) return;
      if (el.closest('[data-allow-small-target="true"]')) return;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return;
      const isInline = getComputedStyle(el).display === 'inline';
      const exemptInline = isInline && r.height < 44; // inline text links are exempt
      if (!exemptInline && (r.width < 44 || r.height < 44)) {
        smallTargets.push({
          el: label(el),
          w: Math.round(r.width * 10) / 10,
          h: Math.round(r.height * 10) / 10,
          text: (el.textContent || '').trim().slice(0, 24),
        });
      }
    });
  }

  /* E — overlapping interactive elements */
  const overlaps = [];
  for (let i = 0; i < interactive.length; i++) {
    for (let j = i + 1; j < interactive.length; j++) {
      const a = interactive[i], b = interactive[j];
      if (a.contains(b) || b.contains(a)) continue;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      const ix = Math.max(0, Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left));
      const iy = Math.max(0, Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top));
      const inter = ix * iy;
      if (inter <= 0) continue;
      const smaller = Math.min(ra.width * ra.height, rb.width * rb.height);
      if (smaller > 0 && inter / smaller > 0.35) {
        overlaps.push({
          a: label(a), b: label(b),
          ratio: Math.round((inter / smaller) * 100) / 100,
        });
      }
    }
  }

  /* H — big overlays that still swallow pointer events */
  const overlays = [];
  document.querySelectorAll('body *').forEach((el) => {
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'absolute') return;
    if (cs.pointerEvents === 'none') return;
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return;
    const r = el.getBoundingClientRect();
    if (r.width < vw * 0.6 || r.height < vh * 0.6) return;
    overlays.push({
      el: label(el), z: cs.zIndex, pos: cs.position,
      w: Math.round(r.width), h: Math.round(r.height),
      bg: cs.backgroundColor,
    });
  });

  /* G — duplicate test ids */
  const seen = {};
  const dupTestIds = [];
  document.querySelectorAll('[data-testid]').forEach((el) => {
    const id = el.getAttribute('data-testid');
    seen[id] = (seen[id] || 0) + 1;
    if (seen[id] === 2) dupTestIds.push(id);
  });

  /* F — composer */
  const ta = document.querySelector('textarea');
  let composer = null;
  if (ta) {
    const r = ta.getBoundingClientRect();
    composer = {
      x: Math.round(r.left), y: Math.round(r.top),
      w: Math.round(r.width), h: Math.round(r.height),
      visibleInViewport: r.bottom <= vh + 1 && r.top >= -1 && r.width > 0,
      bottomGap: Math.round(vh - r.bottom),
    };
  }

  /* mode switch geometry */
  let modeSwitch = null;
  const group = document.querySelector('[role="radiogroup"]');
  if (group) {
    const radios = Array.from(group.querySelectorAll('[role="radio"]'));
    modeSwitch = {
      groupRect: (() => { const r = group.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; })(),
      radios: radios.map((el) => {
        const r = el.getBoundingClientRect();
        return {
          label: (el.textContent || '').trim().slice(0, 12),
          checked: el.getAttribute('aria-checked'),
          x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height),
        };
      }),
    };
  }

  return {
    vw, vh,
    docScrollWidth: de.scrollWidth,
    docScrollHeight: de.scrollHeight,
    bodyScrollWidth: document.body.scrollWidth,
    hasHorizontalOverflow: de.scrollWidth > vw + 1,
    overflowOffenders: overflowOffenders.slice(0, 15),
    intercept: intercept.slice(0, 25),
    interceptCount: intercept.length,
    smallTargets: smallTargets.slice(0, 25),
    smallTargetCount: smallTargets.length,
    overlaps: overlaps.slice(0, 15),
    overlays: overlays.slice(0, 10),
    dupTestIds,
    composer,
    modeSwitch,
    interactiveCount: interactive.length,
    theme: de.classList.contains('dark') ? 'dark' : 'light',
    appViewportHeight: getComputedStyle(de).getPropertyValue('--app-viewport-height').trim(),
    keyboardInset: getComputedStyle(de).getPropertyValue('--keyboard-inset-height').trim(),
  };
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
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

  const results = { viewports: [], interactions: {}, errors: [] };

  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
      isMobile: vp.touch,
      hasTouch: vp.touch,
    });
    const page = await ctx.newPage();
    const logs = [];
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text().slice(0, 220));
    });
    page.on('pageerror', (e) => logs.push('pageerror: ' + String(e.message).slice(0, 220)));

    try {
      await page.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(7000);
    } catch (e) {
      logs.push('navigation: ' + e.message.slice(0, 200));
    }

    const light = await page.evaluate(PROBE);
    await page.screenshot({ path: path.join(OUT, 'audit-' + vp.name + '-light.png'), fullPage: false });

    // dark theme
    await page.evaluate(() => {
      localStorage.setItem('theme', 'dark');
      document.documentElement.classList.add('dark');
      document.body.classList.add('dark');
      document.documentElement.dataset.theme = 'dark';
    });
    await page.waitForTimeout(900);
    const dark = await page.evaluate(PROBE);
    await page.screenshot({ path: path.join(OUT, 'audit-' + vp.name + '-dark.png'), fullPage: false });
    await page.evaluate(() => {
      localStorage.setItem('theme', 'light');
      document.documentElement.classList.remove('dark');
      document.body.classList.remove('dark');
      document.documentElement.dataset.theme = 'light';
    });
    await page.waitForTimeout(500);

    // keyboard simulation: shrink the app viewport the way the visualViewport sync does
    await page.evaluate(() => {
      const h = Math.round(window.innerHeight * 0.55);
      document.documentElement.style.setProperty('--app-viewport-height', h + 'px');
    });
    await page.waitForTimeout(800);
    const kbd = await page.evaluate(PROBE);
    await page.evaluate(() => document.documentElement.style.removeProperty('--app-viewport-height'));
    await page.waitForTimeout(400);

    results.viewports.push({ vp: vp.name, width: vp.width, height: vp.height, light, dark, kbd, logs });
    await ctx.close();
  }

  /* ── interaction suite (desktop + mobile) ─────────────────── */
  async function interactionRun(name, width, height, touch) {
    const ctx = await browser.newContext({
      ignoreHTTPSErrors: true, viewport: { width, height },
      deviceScaleFactor: 1, isMobile: touch, hasTouch: touch,
    });
    const page = await ctx.newPage();
    const logs = [];
    page.on('console', (m) => { if (m.type() === 'error') logs.push('error: ' + m.text().slice(0, 200)); });
    page.on('pageerror', (e) => logs.push('pageerror: ' + String(e.message).slice(0, 200)));
    await page.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(7000);

    const out = { logs, modeSwitch: [], menus: {}, theme: {}, keyboard: {} };

    /* I — Chat/Work switching */
    const group = await page.$('[role="radiogroup"]');
    if (group) {
      const radios = await group.$$('[role="radio"]');
      if (radios.length >= 2) {
        for (let i = 0; i < 5; i++) {
          const before = await page.evaluate(() => {
            const ta = document.querySelector('textarea');
            const g = document.querySelector('[role="radiogroup"]');
            const gr = g ? g.getBoundingClientRect() : null;
            const tr = ta ? ta.getBoundingClientRect() : null;
            return {
              composer: tr ? { x: Math.round(tr.left), y: Math.round(tr.top), w: Math.round(tr.width) } : null,
              group: gr ? { x: Math.round(gr.left), y: Math.round(gr.top), w: Math.round(gr.width) } : null,
              checked: Array.from(document.querySelectorAll('[role="radio"]')).map((e) => e.getAttribute('aria-checked')),
            };
          });
          await radios[i % 2].click();
          await page.waitForTimeout(650);
          const after = await page.evaluate(() => {
            const ta = document.querySelector('textarea');
            const g = document.querySelector('[role="radiogroup"]');
            const gr = g ? g.getBoundingClientRect() : null;
            const tr = ta ? ta.getBoundingClientRect() : null;
            return {
              composer: tr ? { x: Math.round(tr.left), y: Math.round(tr.top), w: Math.round(tr.width) } : null,
              group: gr ? { x: Math.round(gr.left), y: Math.round(gr.top), w: Math.round(gr.width) } : null,
              checked: Array.from(document.querySelectorAll('[role="radio"]')).map((e) => e.getAttribute('aria-checked')),
              mode: localStorage.getItem('manus_chat_work_mode'),
            };
          });
          out.modeSwitch.push({
            iteration: i + 1,
            checkedBefore: before.checked, checkedAfter: after.checked,
            mode: after.mode,
            composerMoved: before.composer && after.composer
              ? { dx: after.composer.x - before.composer.x, dy: after.composer.y - before.composer.y, dw: after.composer.w - before.composer.w }
              : null,
            groupMoved: before.group && after.group
              ? { dx: after.group.x - before.group.x, dy: after.group.y - before.group.y, dw: after.group.w - before.group.w }
              : null,
          });
        }
      }
    }

    /* J — dropdowns / menus */
    async function openClose(name2, selector) {
      try {
        const el = await page.$(selector);
        if (!el) { out.menus[name2] = { found: false }; return; }
        await el.click();
        await page.waitForTimeout(600);
        const opened = await page.evaluate(() => {
          const menus = Array.from(document.querySelectorAll('[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],[data-testid="attachment-menu-content"]'));
          const visible = menus.filter((m) => {
            const cs = getComputedStyle(m); const r = m.getBoundingClientRect();
            return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
          });
          return { visibleMenus: visible.length };
        });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
        const closed = await page.evaluate(() => {
          const menus = Array.from(document.querySelectorAll('[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],[data-testid="attachment-menu-content"]'));
          const visible = menus.filter((m) => {
            const cs = getComputedStyle(m); const r = m.getBoundingClientRect();
            return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
          });
          return { visibleMenus: visible.length };
        });
        out.menus[name2] = { found: true, opened, closed };
      } catch (e) {
        out.menus[name2] = { found: true, error: e.message.slice(0, 160) };
      }
    }
    await openClose('plusMenu', '[data-testid="composer-plus-button"]');
    await openClose('modelSelector', 'header button[aria-haspopup="menu"]');
    await openClose('overflowMenu', 'header button[aria-label="Chat options"]');

    /* K — theme must not change geometry */
    const geoBefore = await page.evaluate(() => {
      const pick = () => Array.from(document.querySelectorAll('header, textarea, [role="radiogroup"], nav, aside')).map((el) => {
        const r = el.getBoundingClientRect();
        return [el.tagName, Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join('|');
      });
      return pick();
    });
    await page.evaluate(() => {
      document.documentElement.classList.add('dark'); document.body.classList.add('dark');
      document.documentElement.dataset.theme = 'dark';
    });
    await page.waitForTimeout(900);
    const geoAfter = await page.evaluate(() => {
      const pick = () => Array.from(document.querySelectorAll('header, textarea, [role="radiogroup"], nav, aside')).map((el) => {
        const r = el.getBoundingClientRect();
        return [el.tagName, Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join('|');
      });
      return pick();
    });
    out.theme = {
      same: JSON.stringify(geoBefore) === JSON.stringify(geoAfter),
      before: geoBefore, after: geoAfter,
    };
    await page.evaluate(() => {
      document.documentElement.classList.remove('dark'); document.body.classList.remove('dark');
      document.documentElement.dataset.theme = 'light';
    });
    await page.waitForTimeout(400);

    /* L — keyboard simulation */
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--app-viewport-height', Math.round(window.innerHeight * 0.55) + 'px');
    });
    await page.waitForTimeout(800);
    out.keyboard = await page.evaluate(() => {
      const ta = document.querySelector('textarea');
      const r = ta ? ta.getBoundingClientRect() : null;
      const de = document.documentElement;
      return {
        composerVisible: r ? (r.bottom <= de.clientHeight + 2 && r.top >= -2) : null,
        composerBottom: r ? Math.round(r.bottom) : null,
        viewportH: de.clientHeight,
        horizontalOverflow: de.scrollWidth > de.clientWidth + 1,
      };
    });
    await page.evaluate(() => document.documentElement.style.removeProperty('--app-viewport-height'));

    await page.screenshot({ path: path.join(OUT, 'interaction-' + name + '.png'), fullPage: false });
    await ctx.close();
    return out;
  }

  results.interactions.mobile = await interactionRun('mobile-390', 390, 844, true);
  results.interactions.desktop = await interactionRun('desktop-1440', 1440, 900, false);

  await browser.close();
  server.close();
  fs.writeFileSync(path.join(OUT, 'ui-audit.json'), JSON.stringify(results, null, 2));

  /* ── report ───────────────────────────────────────────────── */
  console.log('\n═══ PER-VIEWPORT SUMMARY ═══');
  for (const v of results.viewports) {
    const L = v.light, D = v.dark, K = v.kbd;
    console.log(
      v.vp.padEnd(16) +
      ' ovf=' + (L.hasHorizontalOverflow ? 'YES' : 'no') +
      '  intercept=' + L.interceptCount +
      '  smallTargets=' + L.smallTargetCount +
      '  overlaps=' + L.overlaps.length +
      '  dupIds=' + L.dupTestIds.length +
      '  console=' + v.logs.length +
      ' | dark: ovf=' + (D.hasHorizontalOverflow ? 'YES' : 'no') +
      ' intercept=' + D.interceptCount +
      ' small=' + D.smallTargetCount +
      ' | kbd: composerVisible=' + K.composer.visibleInViewport +
      ' ovf=' + K.hasHorizontalOverflow
    );
  }
  console.log('\n═══ DETAIL ═══');
  for (const v of results.viewports) {
    console.log('\n--- ' + v.vp + ' (light) ---');
    if (v.logs.length) v.logs.slice(0, 5).forEach((l) => console.log('   log: ' + l.slice(0, 180)));
    v.light.overflowOffenders.forEach((o) => console.log('   overflow: ' + o.el + ' right=' + o.right));
    v.light.intercept.forEach((i) => console.log('   INTERCEPT: ' + i.el + '  <- covered by ' + (i.coveredBy || i.reason)));
    v.light.smallTargets.slice(0, 10).forEach((s) => console.log('   small-target: ' + s.el + ' ' + s.w + 'x' + s.h + ' "' + s.text + '"'));
    v.light.overlaps.slice(0, 6).forEach((o) => console.log('   overlap: ' + o.a + '  <>  ' + o.b + '  (' + o.ratio + ')'));
    v.light.overlays.forEach((o) => console.log('   overlay: ' + o.el + ' z=' + o.z + ' ' + o.w + 'x' + o.h));
    if (v.light.dupTestIds.length) console.log('   dup testids: ' + v.light.dupTestIds.join(', '));
    if (!v.light.composer) console.log('   NO COMPOSER FOUND');
    console.log('--- ' + v.vp + ' (dark) ---');
    v.dark.intercept.slice(0, 8).forEach((i) => console.log('   INTERCEPT: ' + i.el + '  <- covered by ' + (i.coveredBy || i.reason)));
    v.dark.smallTargets.slice(0, 6).forEach((s) => console.log('   small-target: ' + s.el + ' ' + s.w + 'x' + s.h));
    v.dark.overlaps.slice(0, 4).forEach((o) => console.log('   overlap: ' + o.a + '  <>  ' + o.b + '  (' + o.ratio + ')'));
    if (v.dark.hasHorizontalOverflow) v.dark.overflowOffenders.slice(0, 6).forEach((o) => console.log('   overflow: ' + o.el + ' right=' + o.right));
  }
  console.log('\n═══ INTERACTIONS (mobile 390) ═══');
  console.log(JSON.stringify(results.interactions.mobile.modeSwitch, null, 1));
  console.log('menus:', JSON.stringify(results.interactions.mobile.menus));
  console.log('theme same-geometry:', results.interactions.mobile.theme.same);
  console.log('keyboard:', JSON.stringify(results.interactions.mobile.keyboard));
  console.log('\n═══ INTERACTIONS (desktop 1440) ═══');
  console.log(JSON.stringify(results.interactions.desktop.modeSwitch, null, 1));
  console.log('menus:', JSON.stringify(results.interactions.desktop.menus));
  console.log('theme same-geometry:', results.interactions.desktop.theme.same);
  console.log('keyboard:', JSON.stringify(results.interactions.desktop.keyboard));
  console.log('\nreport: ' + path.join(OUT, 'ui-audit.json'));
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
