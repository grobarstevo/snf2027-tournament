/* Verifies offline behavior without a browser:
   1. sw.js parses and declares the right caching strategies
   2. every file sw.js precaches actually exists in the deploy folder
   3. index.html registers the worker and handles online/offline
   4. the offline status line is translated                      */
const fs=require("fs"),path=require("path"),vm=require("vm");
const {JSDOM}=require("jsdom");
const dir=process.argv[2]||path.join(__dirname,"..");
let pass=0,fail=0; const ok=(c,m)=>{c?pass++:(fail++,console.log("  ❌ "+m));};
const sw=fs.readFileSync(path.join(dir,"sw.js"),"utf8");
const page=fs.readFileSync(path.join(dir,"index.html"),"utf8");

/* 1. sw.js parses + exercises its listeners in a fake SW global */
const listeners={};
const sb={self:{addEventListener:(t,f)=>listeners[t]=f,skipWaiting:()=>Promise.resolve(),
  clients:{claim:()=>Promise.resolve()},location:{origin:"https://snf2026.netlify.app"}},
  caches:{open:async()=>({add:async()=>{},put:async()=>{},match:async()=>null}),keys:async()=>["snf-cache-old"],delete:async()=>true,match:async()=>({cached:true})},
  fetch:async()=>({ok:true,clone:()=>({}) }),Request:function(u,o){this.url=u;this.o=o;},URL,console};
sb.self.addEventListener=(t,f)=>listeners[t]=f;
vm.createContext(sb);
try{vm.runInContext(sw,sb);ok(true);}catch(e){ok(false,"sw.js threw: "+e.message);}
["install","activate","fetch","message"].forEach(t=>ok(!!listeners[t],"sw.js registers '"+t+"' handler"));

/* 2. precached files exist */
const shell=(sw.match(/const SHELL\s*=\s*\[([\s\S]*?)\]/)||[])[1]||"";
const files=[...shell.matchAll(/'\.\/([^']+)'/g)].map(m=>m[1]).filter(Boolean);
ok(files.length>=5,"SHELL lists app files ("+files.length+")");
files.forEach(f=>ok(fs.existsSync(path.join(dir,f)),"precached file missing on disk: "+f));

/* 3. strategies present */
ok(/\/gs\//.test(sw),"live-score path handled");
ok(/navigate/.test(sw),"navigation (page) request handled");
ok(/caches\.delete/.test(sw),"old caches cleaned on activate");

/* 4. page registers SW + reacts to connection changes */
ok(/serviceWorker.*register\(["']sw\.js["']\)/s.test(page),"index.html registers sw.js");
ok(/addEventListener\("offline"/.test(page),"offline listener wired");
ok(/addEventListener\("online"/.test(page),"online listener wired");

/* 5. offline status line renders, and is translated */
let code=page.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\nif\(window\.fetch\)\{[\s\S]*?\n\}\n/,"\n");
["en","sr-Cyrl"].forEach(lang=>{
  const dom=new JSDOM(page,{runScripts:"outside-only",url:"https://x.netlify.app/"});
  /* jsdom has no video playback: a tiny stand-in that keeps play/pause state */
  (function(W){var P=W.HTMLMediaElement.prototype;Object.defineProperty(P,"paused",{configurable:true,get:function(){return this.__p!==false;}});P.play=function(){this.__p=false;this.dispatchEvent(new W.Event("play"));return Promise.resolve();};P.pause=function(){this.__p=true;this.dispatchEvent(new W.Event("pause"));};P.load=function(){};})(dom.window);
  const {window}=dom;window.localStorage.setItem("snfLang",lang);
  Object.defineProperty(window.navigator,"onLine",{value:false,configurable:true});
  const c={window,document:window.document,console,setInterval:()=>0,clearInterval:()=>{},setTimeout:()=>0,
    fetch:undefined,location:window.location,localStorage:window.localStorage,navigator:window.navigator};
  vm.createContext(c);vm.runInContext(code,c);
  vm.runInContext("applyLang();renderSyncStatus();",c);
  const t=window.document.querySelector(".syncline").textContent;
  ok(/Offline|Ван мреже|Van mreže/.test(t),"["+lang+"] offline line shown: «"+t.slice(0,48)+"»");
  if(lang==="sr-Cyrl")ok(!/Offline/.test(t),"[sr-Cyrl] offline line translated");
});

console.log("\n"+(fail?"❌ ":"✅ ")+pass+" passed, "+fail+" failed");
process.exit(fail?1:0);
