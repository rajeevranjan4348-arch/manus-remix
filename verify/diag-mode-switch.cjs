
const fs = require('fs'); const path = require('path'); const http = require('http');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..'); const DIST = path.join(ROOT,'dist'); const VERIFY = path.join(ROOT,'verify');
const PORT = 4188;
const MIME = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
function serve(){return new Promise(resolve=>{const s=http.createServer((req,res)=>{let p=decodeURIComponent(req.url.split('?')[0]);let f=path.join(VERIFY,p);if(!f.startsWith(VERIFY)&&!f.startsWith(DIST)){res.writeHead(403);return res.end();}if(p==='/'||p==='/index.html')f=path.join(DIST,'index.html');else if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){const d=path.join(DIST,p);if(fs.existsSync(d)&&!fs.statSync(d).isDirectory())f=d;}if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){const fb=path.join(DIST,'index.html');if(fs.existsSync(fb))f=fb;else{res.writeHead(404);return res.end('nf');}}res.writeHead(200,{'Content-Type':MIME[path.extname(f).toLowerCase()]||'application/octet-stream'});fs.createReadStream(f).pipe(res);});s.listen(PORT,'127.0.0.1',()=>resolve(s));});}

const SNAP = () => {
  const q = (sel) => document.querySelector(sel);
  const box = (el) => { if(!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return {top: Math.round(r.top), h: Math.round(r.height), mt: cs.marginTop, mb: cs.marginBottom}; };
  const home = q('div.relative.w-full.h-full.overflow-y-auto');
  const wrapper = home ? Array.from(home.children).find(c => c.className.includes('my-auto')) : null;
  const hero = q('div.flex.flex-col.items-center.animate-on-load');
  const composer = q('[data-testid="manus-input-container"]');
  const sw = q('[role="radiogroup"]');
  const chips = sw ? sw.closest('div').parentElement : null;
  const gal = document.querySelector('[data-testid="home-work-gallery"], .grid.grid-cols-1.md\\:grid-cols-2');
  return {
    home: box(home), homeScrollH: home ? home.scrollHeight : null, homeClientH: home ? home.clientHeight : null,
    wrapper: box(wrapper),
    hero: box(hero), composer: box(composer), switch: box(sw),
    chipsRow: box(chips), gallery: box(gal),
    childCount: home ? home.children.length : null,
    childClasses: home ? Array.from(home.children).map(c=>String(c.className).slice(0,44)) : null,
  };
};

(async()=>{
  const server = await serve();
  const exe = ['/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome','/root/.cache/ms-playwright/chromium-1243/chrome-linux/chrome'].find(x=>fs.existsSync(x));
  const browser = await chromium.launch({executablePath: exe, args:['--no-sandbox','--disable-dev-shm-usage']});
  const ctx = await browser.newContext({ignoreHTTPSErrors:true, viewport:{width:390,height:844}, deviceScaleFactor:1, isMobile:true, hasTouch:true});
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:'+PORT+'/', {waitUntil:'domcontentloaded', timeout:45000});
  await page.waitForTimeout(9000);
  console.log('BEFORE ' + JSON.stringify(await page.evaluate(SNAP), null, 1));
  const radios = await page.$$('[role="radio"]');
  await radios[1].click({force:true});
  await page.waitForTimeout(1400);
  console.log('AFTER  ' + JSON.stringify(await page.evaluate(SNAP), null, 1));
  await browser.close(); server.close();
})().catch(e=>{console.error(e);process.exit(1);});
