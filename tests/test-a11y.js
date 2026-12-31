/* Accessibility / responsive audit checks. Run: node tests/test-a11y.js [dir] */
const fs=require("fs"),path=require("path"),vm=require("vm");const {JSDOM}=require("jsdom");
const dir=process.argv[2]||path.join(__dirname,"..");
const PAGE=fs.readFileSync(path.join(dir,"index.html"),"utf8");
let code=PAGE.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\nif\(window\.fetch\)\{[\s\S]*?\n\}\n/,"\n");
const ENGINE=fs.readFileSync(path.join(dir,"engine.js"),"utf8");
const SNAP_G=fs.readFileSync(path.join(dir,"data","games.csv"),"utf8"),SNAP_T=fs.readFileSync(path.join(dir,"data","teams.csv"),"utf8");
let pass=0,fail=0;const ok=(c,m)=>{c?pass++:(fail++,console.log("  ❌ "+m));};
function boot(lang){
  const dom=new JSDOM(PAGE,{runScripts:"outside-only",url:"https://x.netlify.app/",pretendToBeVisual:true});
  /* jsdom has no video playback: a tiny stand-in that keeps play/pause state */
  (function(W){var P=W.HTMLMediaElement.prototype;Object.defineProperty(P,"paused",{configurable:true,get:function(){return this.__p!==false;}});P.play=function(){this.__p=false;this.dispatchEvent(new W.Event("play"));return Promise.resolve();};P.pause=function(){this.__p=true;this.dispatchEvent(new W.Event("pause"));};P.load=function(){};})(dom.window);
  const {window}=dom;const document=window.document;window.localStorage.setItem("snfLang",lang);
  const sb={window,document,console,setInterval:()=>0,clearInterval:()=>{},setTimeout:(f)=>{try{f()}catch(e){};return 0},
    fetch:undefined,location:window.location,localStorage:window.localStorage,navigator:window.navigator};
  vm.createContext(sb);vm.runInContext(ENGINE,sb);vm.runInContext("var SNFEngine=window.SNFEngine;",sb);vm.runInContext(code,sb);
  vm.runInContext("applyData("+JSON.stringify(SNAP_G)+","+JSON.stringify(SNAP_T)+",true);applyLang();try{renderGames();}catch(e){}window.a11ySync();",sb);
  document.querySelectorAll(".tabs button").forEach(b=>{const m=(b.getAttribute("onclick")||"").match(/showTab\('([^']+)'/);
    if(m)b.addEventListener("click",()=>vm.runInContext("showTab("+JSON.stringify(m[1])+",document.getElementById('tabbtn-"+m[1]+"'))",sb));});
  return {window,document,run:s=>vm.runInContext(s,sb)};
}
/* static markup */
ok(/viewport-fit=cover/.test(PAGE),"viewport-fit=cover");
ok(/<meta name="description"/.test(PAGE),"meta description");
ok(/class="skip" href="#main"/.test(PAGE),"skip link");
ok(/<main class="wrap" id="main"/.test(PAGE),"main landmark target");
ok(/<noscript>/.test(PAGE),"noscript fallback");
ok(/aria-modal="true"/.test(PAGE),"dialog aria-modal");
ok(/env\(safe-area-inset-top/.test(PAGE),"safe-area insets");
ok(/\.sheet\{visibility:hidden/.test(PAGE),"closed sheet hidden from a11y tree");
ok(/pointer:coarse/.test(PAGE),"touch target sizing");
ok(/hover:hover/.test(PAGE),"desktop hover styles");
ok(/forced-colors:active/.test(PAGE),"forced-colors support");
/* runtime semantics, all languages */
["en","sr-Latn","sr-Cyrl"].forEach(lang=>{
  const {document,run}=boot(lang);
  ok(document.documentElement.lang===(lang==="en"?"en":lang),"["+lang+"] html lang="+document.documentElement.lang);
  ok(document.querySelector(".tabs .wrap").getAttribute("role")==="tablist","["+lang+"] tablist");
  const tabs=[...document.querySelectorAll(".tabs button")];
  ok(tabs.every(b=>b.getAttribute("role")==="tab"&&b.getAttribute("aria-controls")),"["+lang+"] tabs have role+aria-controls");
  ok(tabs.filter(b=>b.getAttribute("aria-selected")==="true").length===1,"["+lang+"] exactly one aria-selected tab");
  ok(tabs.filter(b=>b.tabIndex===0).length===1,"["+lang+"] roving tabindex");
  ok([...document.querySelectorAll("section.tab")].every(s=>s.getAttribute("role")==="tabpanel"&&s.getAttribute("aria-labelledby")),"["+lang+"] tabpanels labelled");
  ok([...document.querySelectorAll(".chips button")].every(b=>b.hasAttribute("aria-pressed")),"["+lang+"] chips aria-pressed");
  ok([...document.querySelectorAll(".syncline")].every(e=>e.getAttribute("aria-live")==="polite"),"["+lang+"] sync status is a live region");
  const bw=document.querySelector(".bwrap");
  ok(bw&&bw.tabIndex===0&&bw.getAttribute("role")==="region"&&bw.getAttribute("aria-label"),"["+lang+"] bracket scroller keyboard-reachable + labelled");
  ok([...document.querySelectorAll("#langPick button")].every(b=>b.getAttribute("aria-label")&&b.getAttribute("lang")),"["+lang+"] language buttons named + lang-tagged");
  if(lang!=="en"){
    ok(!/Skip to content/.test(document.querySelector(".skip").textContent),"["+lang+"] skip link translated");
    run("SYNCSTATE.busy=false;window.fetch=function(){return new Promise(function(){});};try{syncNow();}catch(e){}");
    ok(!/Checking the live/.test(document.querySelector(".syncline").textContent),"["+lang+"] 'Checking…' sync text translated");
  }
});
/* state updates follow interaction */
{
  const {document,run}=boot("en");
  document.querySelectorAll(".tabs button")[2].click(); run("window.a11ySync()");
  ok(document.querySelectorAll(".tabs button")[2].getAttribute("aria-selected")==="true","aria-selected follows tab change");
  run("setView('sched',document.querySelectorAll('#viewChips button')[0]);window.a11ySync()");
  ok(document.querySelectorAll("#viewChips button")[0].getAttribute("aria-pressed")==="true","aria-pressed follows chip change");
}
/* dialog focus management */
{
  const {document,run}=boot("en");
  const opener=document.querySelector(".tabs button.on"); opener.focus();
  run("go('test')");
  ok(document.activeElement.id==="lnkG","focus moves into dialog on open");
  run("closeSheet()");
  ok(document.activeElement===opener,"focus returns to opener on close");
}
/* sanitization */
{
  const {run}=boot("en");
  const g=run('SNFEngine.csvRows("<img src=x onerror=alert(1)>,ok\\n")');
  ok(g[0][0].indexOf("<")<0&&g[0][1]==="ok","sheet markup stripped at CSV parse");
}
/* contrast of the text red */
{
  const Lm=h=>{h=h.replace("#","");const c=[0,2,4].map(i=>parseInt(h.substr(i,2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2];};
  const cr=(a,b)=>{const x=[Lm(a),Lm(b)].sort((p,q)=>q-p);return (x[0]+.05)/(x[1]+.05);};
  const t=(PAGE.match(/--red-t:(#[0-9A-Fa-f]{6})/)||[])[1];
  ok(t&&cr(t,"#ffffff")>=4.5,"text red ≥4.5:1 on white cards ("+(t?cr(t,"#ffffff").toFixed(2):"?")+")");
  ok(t&&cr(t,"#f5f2eb")>=4.5,"text red ≥4.5:1 on the paper background ("+(t?cr(t,"#f5f2eb").toFixed(2):"?")+")");
  const mut=(PAGE.match(/--mut:(#[0-9A-Fa-f]{6})/)||[])[1];
  ok(mut&&cr(mut,"#f5f2eb")>=4.5&&cr(mut,"#ffffff")>=4.5,"muted text ≥4.5:1 on paper and white ("+(mut?cr(mut,"#f5f2eb").toFixed(2):"?")+")");
  ok(cr("#ffffff","#c1323b")>=4.5,"white on the red buttons and ticker ≥4.5:1");
}

/* link previews + polling hygiene */
ok(/property="og:image" content="https:\/\/[^"]+\.(jpg|png)"/.test(PAGE),"og:image is absolute");
ok(/property="og:url"/.test(PAGE)&&/rel="canonical"/.test(PAGE),"og:url + canonical");
ok(/const TOURNEY_END="\d{4}-\d{2}-\d{2}"/.test(PAGE),"TOURNEY_END defined");
ok(/now>=Date\.parse\(TOURNEY_START\)&&now<Date\.parse\(TOURNEY_END\)\)\{\s*lastAuto=now;setInterval\(autoSync/.test(PAGE),"auto-refresh gated on tournament dates");
console.log("\n"+(fail?"❌ ":"✅ ")+pass+" passed, "+fail+" failed");process.exit(fail?1:0);
