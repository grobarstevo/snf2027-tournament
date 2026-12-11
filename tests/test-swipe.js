/* Swipe-between-tabs behavior, simulated with synthetic touch events. */
const fs=require("fs"),path=require("path"),vm=require("vm");
const {JSDOM}=require("jsdom");
const dir=process.argv[2]||path.join(__dirname,"..");
const page=fs.readFileSync(path.join(dir,"index.html"),"utf8");
let pass=0,fail=0;const ok=(c,m)=>{c?pass++:(fail++,console.log("  ❌ "+m));};
let code=page.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\nif\(window\.fetch\)\{[\s\S]*?\n\}\n/,"\n");

function boot(){
  const dom=new JSDOM(page,{runScripts:"outside-only",url:"https://x.netlify.app/",pretendToBeVisual:true});
  /* jsdom has no video playback: a tiny stand-in that keeps play/pause state */
  (function(W){var P=W.HTMLMediaElement.prototype;Object.defineProperty(P,"paused",{configurable:true,get:function(){return this.__p!==false;}});P.play=function(){this.__p=false;this.dispatchEvent(new W.Event("play"));return Promise.resolve();};P.pause=function(){this.__p=true;this.dispatchEvent(new W.Event("pause"));};P.load=function(){};})(dom.window);
  const {window}=dom;const document=window.document;
  const sb={window,document,console,setInterval:()=>0,clearInterval:()=>{},setTimeout:(f)=>{try{f()}catch(e){};return 0},
    fetch:undefined,location:window.location,localStorage:window.localStorage,navigator:window.navigator,Date};
  vm.createContext(sb);vm.runInContext(code,sb);
  vm.runInContext("applyLang();window.__showTab=showTab;",sb);
  /* jsdom does not execute inline onclick="" attributes, so wire them manually
     — this mirrors what a real browser does when the swipe calls .click() */
  document.querySelectorAll(".tabs button").forEach(function(b){
    const m=(b.getAttribute("onclick")||"").match(/showTab\('([^']+)'/);
    if(m)b.addEventListener("click",function(){window.__showTab(m[1],b);});
  });
  return {window,document};
}
function swipe(window,document,target,dx,dy,ms){
  const T=(x,y)=>({clientX:x,clientY:y,target});
  const mk=(type,list,changed)=>{
    const e=new window.Event(type,{bubbles:true});
    e.touches=list;e.changedTouches=changed||list;
    Object.defineProperty(e,"target",{value:target,configurable:true});
    return e;
  };
  target.dispatchEvent(mk("touchstart",[T(200,300)]));
  const end=mk("touchend",[],[T(200+dx,300+dy)]);
  if(ms){const t=Date.now();while(Date.now()-t<ms);}
  target.dispatchEvent(end);
}
function active(document){const b=document.querySelector(".tabs button.on");return b?b.getAttribute("onclick"):null;}

/* 1. swipe left advances a tab, right goes back */
{
  const {window,document}=boot();
  const body=document.body;
  ok(/ours/.test(active(document)),"starts on Home");
  swipe(window,document,body,-120,5);
  ok(/sched/.test(active(document)),"swipe left -> Brackets (got "+active(document)+")");
  swipe(window,document,body,-120,5);
  ok(/finals/.test(active(document)),"swipe left -> Finals");
  swipe(window,document,body,120,5);
  ok(/sched/.test(active(document)),"swipe right -> back to Brackets");
}
/* 2. guards: short, vertical, and end-of-list swipes do nothing */
{
  const {window,document}=boot();
  const body=document.body;
  swipe(window,document,body,-30,0);
  ok(/ours/.test(active(document)),"short swipe ignored");
  swipe(window,document,body,-120,200);
  ok(/ours/.test(active(document)),"vertical scroll ignored");
  swipe(window,document,body,120,0);
  ok(/ours/.test(active(document)),"swipe right on first tab stays (no wrap)");
  for(let i=0;i<10;i++)swipe(window,document,body,-120,0);
  ok(/rules/.test(active(document)),"stops on last tab (no wrap), got "+active(document));
}
/* 3. a swipe starting inside a sideways-scrolling box is left alone */
{
  const {window,document}=boot();
  const box=document.createElement("div");
  document.body.appendChild(box);
  Object.defineProperty(box,"scrollWidth",{value:1200,configurable:true});
  Object.defineProperty(box,"clientWidth",{value:400,configurable:true});
  box.scrollLeft=0;                        // can still scroll right
  swipe(window,document,box,-120,0);
  ok(/ours/.test(active(document)),"swipe inside scrollable bracket ignored");
  box.scrollLeft=800;                      // fully scrolled -> tab swipe allowed
  swipe(window,document,box,-120,0);
  ok(/sched/.test(active(document)),"at end of scroller, swipe changes tab");
}
/* 4. swipe ignored while the directions dialog is open, and over form controls */
{
  const {window,document}=boot();
  document.getElementById("sheet").classList.add("on");
  swipe(window,document,document.body,-120,0);
  ok(/ours/.test(active(document)),"swipe ignored while directions sheet open");
  document.getElementById("sheet").classList.remove("on");
  const sel=document.getElementById("teamPick")||document.createElement("select");
  if(!sel.parentElement)document.body.appendChild(sel);
  swipe(window,document,sel,-120,0);
  ok(/ours/.test(active(document)),"swipe on the team dropdown ignored");
}

/* 5. directional slide transition */
{
  const {window,document}=boot();
  const body=document.body;
  swipe(window,document,body,-120,0);                       // forward
  let el=document.getElementById("tab-sched");
  ok(el.classList.contains("slide-next"),"forward swipe adds slide-next");
  ok(!el.classList.contains("slide-prev"),"no conflicting class");
  swipe(window,document,body,120,0);                        // back
  el=document.getElementById("tab-ours");
  ok(el.classList.contains("slide-prev"),"back swipe adds slide-prev");
  // tapping a tab chip also animates, in the right direction
  const btns=[...document.querySelectorAll(".tabs button")];
  btns[3].click();                                          // Home -> Gyms (forward)
  ok(document.getElementById("tab-gyms").classList.contains("slide-next"),"tapping a later tab slides next");
  btns[1].click();                                          // Gyms -> Brackets (back)
  ok(document.getElementById("tab-sched").classList.contains("slide-prev"),"tapping an earlier tab slides prev");
  // only the visible tab carries a slide class
  const stray=[...document.querySelectorAll("section.tab")].filter(s=>!s.classList.contains("on")&&(s.classList.contains("slide-next")||s.classList.contains("slide-prev")));
  ok(stray.length===0,"stale slide classes cleared ("+stray.length+")");
}


/* 6. desktop: left/right arrow keys change tabs */
{
  const {window,document}=boot();
  function key(k,target){
    const e=new window.KeyboardEvent("keydown",{key:k,bubbles:true,cancelable:true});
    (target||document.body).dispatchEvent(e);return e;
  }
  ok(/ours/.test(active(document)),"arrows: starts on Home");
  key("ArrowRight");
  ok(/sched/.test(active(document)),"ArrowRight -> Brackets (got "+active(document)+")");
  key("ArrowRight");
  ok(/finals/.test(active(document)),"ArrowRight -> Finals");
  key("ArrowLeft");
  ok(/sched/.test(active(document)),"ArrowLeft -> back to Brackets");
  ok(document.getElementById("tab-sched").classList.contains("slide-prev"),"arrow key animates too");
  key("ArrowLeft");key("ArrowLeft");
  ok(/ours/.test(active(document)),"ArrowLeft stops at first tab");
  // guards
  const sel=document.getElementById("teamPick");
  if(sel){key("ArrowRight",sel);ok(/ours/.test(active(document)),"arrows ignored inside dropdown");}
  document.getElementById("sheet").classList.add("on");
  key("ArrowRight");
  ok(/ours/.test(active(document)),"arrows ignored while directions sheet open");
  document.getElementById("sheet").classList.remove("on");
  const e=new window.KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true,cancelable:true,ctrlKey:true});
  document.body.dispatchEvent(e);
  ok(/ours/.test(active(document)),"Ctrl+Arrow left to the browser");
}

console.log("\n"+(fail?"❌ ":"✅ ")+pass+" passed, "+fail+" failed");
process.exit(fail?1:0);
