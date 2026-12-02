
const fs=require('fs'),path=require('path'),http=require('http');
const { chromium } = require('playwright');
const ROOT=path.resolve(__dirname,'..'),DIST=path.join(ROOT,'dist'),VERIFY=path.join(ROOT,'verify'),PORT=4193;
const MIME={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
function serve(){return new Promise(r=>{const s=http.createServer((q,res)=>{let p=decodeURIComponent(q.url.split('?')[0]);let f=path.join(VERIFY,p);if(!f.startsWith(VERIFY)&&!f.startsWith(DIST)){res.writeHead(403);return res.end();}if(p==='/'||p==='/index.html')f=path.join(DIST,'index.html');else if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){const d=path.join(DIST,p);if(fs.existsSync(d)&&!fs.statSync(d).isDirectory())f=d;}if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){const fb=path.join(DIST,'index.html');if(fs.existsSync(fb))f=fb;else{res.writeHead(404);return res.end('nf');}}res.writeHead(200,{'Content-Type':MIME[path.extname(f).toLowerCase()]||'application/octet-stream'});fs.createReadStream(f).pipe(res);});s.listen(PORT,'127.0.0.1',()=>r(s));});}
(async()=>{
  const server=await serve();
  const exe=['/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome','/root/.cache/ms-playwright/chromium-1243/chrome-linux/chrome'].find(x=>fs.existsSync(x));
  const browser=await chromium.launch({executablePath:exe,args:['--no-sandbox','--disable-dev-shm-usage']});
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const page=await ctx.newPage();
  await page.goto('http://127.0.0.1:'+PORT+'/',{waitUntil:'domcontentloaded',timeout:45000});
  await page.waitForSelector('[role="radiogroup"]',{timeout:30000});
  await page.waitForTimeout(2500);
  const dump = async (label) => {
    const o = await page.evaluate(()=>{
      const sw = document.querySelector('[role="radiogroup"]');
      const pill = document.querySelector('[data-testid="home-mode-active-pill"]');
      const btns = Array.from(document.querySelectorAll('[data-testid^="home-mode-btn-"]'));
      const cs = pill ? getComputedStyle(pill) : null;
      const scs = sw ? getComputedStyle(sw) : null;
      return {
        switcherHTML: sw ? sw.outerHTML.slice(0, 900) : null,
        swClass: sw ? sw.className : null,
        swDisplay: scs ? scs.display : null,
        swW: sw ? Math.round(sw.getBoundingClientRect().width) : null,
        pillRect: pill ? (r=>({x:Math.round(r.x),w:Math.round(r.width),h:Math.round(r.height)}))(pill.getBoundingClientRect()) : null,
        pillW: cs ? cs.width : null,
        pillTransform: cs ? cs.transform : null,
        pillBg: cs ? cs.backgroundColor : null,
        btns: btns.map(b=>({id:b.getAttribute('data-testid'), text:(b.textContent||'').trim().slice(0,10), w:Math.round(b.getBoundingClientRect().width), h:Math.round(b.getBoundingClientRect().height), color:getComputedStyle(b).color, opacity:getComputedStyle(b).opacity, display:getComputedStyle(b).display})),
      };
    });
    console.log(label, JSON.stringify(o, null, 1));
  };
  await dump('CHAT');
  const radios = await page.$$('[role="radiogroup"] [role="radio"]');
  await radios[1].click();
  await page.waitForTimeout(1500);
  await dump('WORK');
  await browser.close(); server.close();
})().catch(e=>{console.error(e);process.exit(1);});
