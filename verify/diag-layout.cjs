
const fs=require('fs'),path=require('path'),http=require('http');
const { chromium } = require('playwright');
const ROOT=path.resolve(__dirname,'..'),DIST=path.join(ROOT,'dist'),VERIFY=path.join(ROOT,'verify'),PORT=4192;
const MIME={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
function serve(){return new Promise(r=>{const s=http.createServer((q,res)=>{let p=decodeURIComponent(q.url.split('?')[0]);let f=path.join(VERIFY,p);if(!f.startsWith(VERIFY)&&!f.startsWith(DIST)){res.writeHead(403);return res.end();}if(p==='/'||p==='/index.html')f=path.join(DIST,'index.html');else if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){const d=path.join(DIST,p);if(fs.existsSync(d)&&!fs.statSync(d).isDirectory())f=d;}if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){const fb=path.join(DIST,'index.html');if(fs.existsSync(fb))f=fb;else{res.writeHead(404);return res.end('nf');}}res.writeHead(200,{'Content-Type':MIME[path.extname(f).toLowerCase()]||'application/octet-stream'});fs.createReadStream(f).pipe(res);});s.listen(PORT,'127.0.0.1',()=>r(s));});}

const SNAP = () => {
  const cont = document.querySelector('[data-testid="home-scroll-container"]');
  const wrap = cont ? Array.from(cont.children).find(c => c.className.includes('max-w-4xl')) : null;
  const card = document.querySelector('[data-testid="manus-input-container"]');
  const sw = document.querySelector('[role="radiogroup"]');
  const chips = document.querySelector('[data-testid="home-action-chips"]');
  const cs = wrap ? getComputedStyle(wrap) : null;
  return {
    contClientH: cont ? cont.clientHeight : null,
    contScrollH: cont ? cont.scrollHeight : null,
    contPadT: cont ? getComputedStyle(cont).paddingTop : null,
    wrapMarginTop: cs ? cs.marginTop : null,
    wrapPadT: cs ? cs.paddingTop : null,
    wrapPadB: cs ? cs.paddingBottom : null,
    wrapOffsetTop: wrap ? wrap.offsetTop : null,
    wrapOffsetH: wrap ? wrap.offsetHeight : null,
    cardOffsetTop: card ? card.offsetTop : null,
    cardOffsetH: card ? card.offsetHeight : null,
    cardY: card ? Math.round(card.getBoundingClientRect().top) : null,
    swY: sw ? Math.round(sw.getBoundingClientRect().top) : null,
    chipsY: chips ? Math.round(chips.getBoundingClientRect().top) : null,
    chipsH: chips ? Math.round(chips.getBoundingClientRect().height) : null,
  };
};

(async()=>{
  const server=await serve();
  const exe=['/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome','/root/.cache/ms-playwright/chromium-1243/chrome-linux/chrome'].find(x=>fs.existsSync(x));
  const browser=await chromium.launch({executablePath:exe,args:['--no-sandbox','--disable-dev-shm-usage']});
  for (const vp of [{n:'mobile-390',w:390,h:844},{n:'desktop-1440',w:1440,h:900}]) {
    const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:vp.w,height:vp.h},deviceScaleFactor:1,isMobile:vp.w<768,hasTouch:vp.w<768});
    const page=await ctx.newPage();
    await page.goto('http://127.0.0.1:'+PORT+'/',{waitUntil:'domcontentloaded',timeout:45000});
    await page.waitForSelector('[role="radiogroup"]',{timeout:30000});
    await page.waitForTimeout(2500);
    console.log(vp.n+' CHAT ' + JSON.stringify(await page.evaluate(SNAP)));
    const radios = await page.$$('[role="radiogroup"] [role="radio"]');
    await radios[1].click();
    await page.waitForTimeout(1400);
    console.log(vp.n+' WORK ' + JSON.stringify(await page.evaluate(SNAP)));
    await ctx.close();
  }
  await browser.close(); server.close();
})().catch(e=>{console.error(e);process.exit(1);});
