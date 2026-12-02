const fs=require('fs'),path=require('path'),http=require('http');
const { chromium } = require('playwright');
const ROOT=path.resolve(__dirname,'..'),DIST=path.join(ROOT,'dist'),VERIFY=path.join(ROOT,'verify'),PORT=4191;
const MIME={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
function serve(){return new Promise(r=>{const s=http.createServer((q,res)=>{let p=decodeURIComponent(q.url.split('?')[0]);let f=path.join(VERIFY,p);if(!f.startsWith(VERIFY)&&!f.startsWith(DIST)){res.writeHead(403);return res.end();}if(p==='/'||p==='/index.html')f=path.join(DIST,'index.html');else if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){const d=path.join(DIST,p);if(fs.existsSync(d)&&!fs.statSync(d).isDirectory())f=d;}if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){const fb=path.join(DIST,'index.html');if(fs.existsSync(fb))f=fb;else{res.writeHead(404);return res.end('nf');}}res.writeHead(200,{'Content-Type':MIME[path.extname(f).toLowerCase()]||'application/octet-stream'});fs.createReadStream(f).pipe(res);});s.listen(PORT,'127.0.0.1',()=>r(s));});}

const PROBE = () => {
  const vis = (sel) => Array.from(document.querySelectorAll(sel)).filter((e) => {
    const cs = getComputedStyle(e); const r = e.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0 && r.width > 0 && r.height > 0;
  });
  const headerBtn = (label) => Array.from(document.querySelectorAll('header button')).find((b) => b.textContent.trim() === label);
  return {
    dropdownItems: vis('header div.absolute button').length,
    maxModelVisible: !!headerBtn('Deku 1.6 Max'),
    plusMenuVisible: vis('[data-testid="attachment-menu-content"]').length,
    plusFeatures: vis('[data-testid^="plus-menu-feature-"]').length,
    plusMenuRect: (() => { const e = document.querySelector('[data-testid="attachment-menu-content"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height), inViewport: r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight + 1 && r.right <= window.innerWidth + 1 }; })(),
  };
};

(async () => {
  const server = await serve();
  const exe = ['/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome','/root/.cache/ms-playwright/chromium-1243/chrome-linux/chrome'].find((x) => fs.existsSync(x));
  const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox','--disable-dev-shm-usage'] });
  for (const vp of [{ n:'mobile-390', w:390, h:844, m:true }, { n:'desktop-1440', w:1440, h:900, m:false }]) {
    const ctx = await browser.newContext({ ignoreHTTPSErrors:true, viewport:{ width:vp.w, height:vp.h }, deviceScaleFactor:1, isMobile:vp.m, hasTouch:vp.m });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(String(e.message).slice(0,140)));
    await page.goto('http://127.0.0.1:'+PORT+'/', { waitUntil:'domcontentloaded', timeout:45000 });
    await page.waitForSelector('[role="radiogroup"]', { timeout:30000 });
    await page.waitForTimeout(2500);
    const out = {};
    out.before = await page.evaluate(PROBE);
    await page.click('header button[aria-haspopup="menu"]');
    await page.waitForTimeout(700);
    out.modelOpen = await page.evaluate(PROBE);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    out.modelClosed = await page.evaluate(PROBE);
    await page.click('[data-testid="composer-plus-button"]');
    await page.waitForTimeout(800);
    out.plusOpen = await page.evaluate(PROBE);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    out.plusClosed = await page.evaluate(PROBE);
    await page.click('[data-testid="composer-plus-button"]');
    await page.waitForTimeout(600);
    await page.click('[data-testid="composer-plus-button"]');
    await page.waitForTimeout(800);
    out.plusToggled = await page.evaluate(PROBE);
    out.pageErrors = errs;
    console.log(vp.n, JSON.stringify(out, null, 1));
    await ctx.close();
  }
  await browser.close(); server.close();
})().catch((e) => { console.error(e); process.exit(1); });
