const path=require('path');const puppeteer=require('../../../../ent-ad/styles10/code/node_modules/puppeteer-core');
const CH=process.env.USERPROFILE+'/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
(async()=>{const b=await puppeteer.launch({executablePath:CH,headless:'new'});const g=await b.newPage();
await g.emulateMediaFeatures([{name:'prefers-color-scheme',value:'light'}]);await g.setViewport({width:540,height:1000,deviceScaleFactor:2});
await g.goto('file:///'+path.resolve('../../../../startups/kk/index.html').split(path.sep).join('/'),{waitUntil:'networkidle0'});await new Promise(r=>setTimeout(r,500));
const h=await g.evaluate(()=>document.documentElement.scrollHeight);console.log('h',h);
await g.screenshot({path:'page.jpg',type:'jpeg',quality:88,clip:{x:0,y:0,width:540,height:Math.min(h,4200)}});
const ids=await g.evaluate(()=>[...document.querySelectorAll('h2')].map(x=>[x.textContent.trim().slice(0,40),Math.round(x.getBoundingClientRect().top+scrollY)]));console.log(JSON.stringify(ids));
await b.close();})();
