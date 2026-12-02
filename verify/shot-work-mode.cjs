const fs = require('fs'); const path = require('path'); const http = require('http');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..'); const DIST = path.join(ROOT,'dist'); const VERIFY = path.join(ROOT,'verify');
const PORT = 4190;
const MIME = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
function serve(){return new Promise(resolve=>{const s=http.createServer((req,res)=>{let p=decodeURIComponent(req.url.split('?')[0]);let f=path.join(VERIFY,p);if(!f.startsWith(VERIFY)&&!f.startsWith(DIST)){res.writeHead(403);return res.end();}if(p==='/'||p==='/index.html')f=path.join(DIST,'index.html');else if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){const d=path.join(DIST,p);if(fs.existsSync(d)&&!fs.statSync(d).isDirectory())f=d;}if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){const fb=path.join(DIST,'index.html');if(fs.existsSync(fb))f=fb;else{res.writeHead(404);return res.end('nf');}}res.writeHead(200,{'Content-Type':MIME[path.extname(f).toLowerCase()]||'application/octet-stream'});fs.createReadStream(f).pipe(res);});s.listen(PORT,'127.0.0.1',()=>resolve(s));});}
(async()=>{
  const server = await serve();
  const exe = ['/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome','/root/.cache/ms-playwright/chromium-1243/chrome-linux/chrome'].find(x=>fs.existsSync(x));
  const browser = await chromium.launch({executablePath: exe, args:['--no-sandbox','--disable-dev-shm-usage']});
  for (const vp of [{n:'mobile-390',w:390,h:844},{n:'desktop-1440',w:1440,h:900}]) {
    const ctx = await browser.newContext({ignoreHTTPSErrors:true, viewport:{width:vp.w,height:vp.h}, deviceScaleFactor:1, isMobile:vp.w<768, hasTouch:vp.w<768});
    const page = await ctx.newPage();
    await page.goto('http://127.0.0.1:'+PORT+'/', {waitUntil:'domcontentloaded', timeout:45000});
    await page.waitForSelector('[role="radiogroup"] [role="radio"]', {timeout:30000});
    await page.waitForTimeout(2500);
    const radios = await page.$$('[role="radiogroup"] [role="radio"]');
    await radios[1].click();
    await page.waitForTimeout(1500);
    const info = await page.evaluate(()=>{
      const ta = document.querySelector('textarea');
      const g = document.querySelector('[role="radiogroup"]');
      const home = document.querySelector('div.relative.w-full.h-full.overflow-y-auto');
      const heads = Array.from(document.querySelectorAll('h3')).map(h=>({t:h.textContent.trim().slice(0,40), y:Math.round(h.getBoundingClientRect().top)}));
      return {
        composerY: ta?Math.round(ta.getBoundingClientRect().top):null,
        switchY: g?Math.round(g.getBoundingClientRect().top):null,
        scrollTop: home?home.scrollTop:null,
        scrollH: home?home.scrollHeight:null,
        clientH: home?home.clientHeight:null,
        headings: heads,
      };
    });
    console.log(vp.n, JSON.stringify(info));
    await page.screenshot({path: path.join(VERIFY,'output','work-'+vp.n+'.png'), fullPage:false});
    await ctx.close();
  }
  await browser.close(); server.close();
})().catch(e=>{console.error(e);process.exit(1);});
