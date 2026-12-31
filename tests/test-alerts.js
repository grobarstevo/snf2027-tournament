#!/usr/bin/env node
/* SNF 2027 score alerts + install button, in the page.  Run: node tests/test-alerts.js
   Needs jsdom. The browser's push parts (service worker, PushManager,
   Notification) and the /api/push server are small stand-ins here.           */
const fs = require("fs"), vm = require("vm"), path = require("path");
const { JSDOM } = require("jsdom");
const DIR = path.join(__dirname, "..");
const rd = f => fs.readFileSync(path.join(DIR, f), "utf8");
const PAGE = rd("index.html"), ENGINE = rd("engine.js");
const GAMES = rd("data/games.csv"), TEAMS = rd("data/teams.csv");
const CODE = PAGE.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\nif\(window\.fetch\)\{[\s\S]*?\n\}\n/, "\n");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ❌ " + m); } };
const txt = el => (el ? el.textContent : "").replace(/\s+/g, " ").trim();
const tick = () => new Promise(r => setImmediate(r));
async function settle() { for (let i = 0; i < 30; i++) await tick(); }

const UA = {
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  insta: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0"
};
const KEY = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";

function boot(opts) {
  opts = opts || {};
  const dom = new JSDOM(PAGE, { runScripts: "outside-only", url: "https://snf2027.netlify.app/" + (opts.query || "") });
  const w = dom.window, document = w.document;
  w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); }; w.HTMLMediaElement.prototype.load = function () {};
  w.localStorage.setItem("snfLang", opts.lang || "en");
  if (opts.prefs) w.localStorage.setItem("snfPush", JSON.stringify(opts.prefs));
  Object.defineProperty(w.navigator, "userAgent", { configurable: true, get: () => opts.ua || UA.android });
  w.matchMedia = q => ({ matches: !!opts.standalone && /standalone/.test(q), media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  const calls = [], subs = { cur: opts.existingSub || null };
  const mkSub = () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/abc" + calls.length, options: { applicationServerKey: null },
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "x", auth: "y" } }; }, unsubscribe() { calls.push(["unsubscribe-browser"]); subs.cur = null; return Promise.resolve(true); } });
  const reg = { pushManager: {
    getSubscription: () => Promise.resolve(subs.cur),
    subscribe: o => { calls.push(["subscribe-browser", o]); subs.cur = mkSub(); subs.cur.options.applicationServerKey = o.applicationServerKey.buffer; return Promise.resolve(subs.cur); } } };
  const perm = { v: opts.perm || "default", answer: opts.answer || "granted" };
  if (opts.push !== false) {
    Object.defineProperty(w.navigator, "serviceWorker", { configurable: true, value: {
      getRegistration: () => Promise.resolve(reg), register: () => Promise.resolve(reg), ready: Promise.resolve(reg),
      addEventListener() {} } });
    w.PushManager = function () {};
    w.Notification = { get permission() { return perm.v; }, requestPermission: () => { calls.push(["ask"]); perm.v = perm.answer; return Promise.resolve(perm.v); } };
  }
  const fetchFn = (u, o) => {
    const body = o && o.body ? JSON.parse(o.body) : null;
    calls.push([String(u), body]);
    let res = { ok: true };
    if (/\/api\/push\/key/.test(u)) res = { publicKey: KEY };
    if (/\/api\/push\/test/.test(u) && opts.testStatus) return Promise.resolve({ status: opts.testStatus, json: () => Promise.resolve({ ok: false }) });
    if (/\/api\/push\/status/.test(u)) res = opts.statusRes || { ok: true, known: true, dead: false };
    if (/\/api\/push\/subscribe/.test(u) && opts.subFail) return Promise.resolve({ status: 503, ok: false, json: () => Promise.resolve({ ok: false }) });
    if (/\/api\/push\/subscribe/.test(u) && opts.goneOnce && !opts._gone) { opts._gone = 1; return Promise.resolve({ status: 410, ok: false, json: () => Promise.resolve({ ok: false, error: "gone" }) }); }
    return Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(res) });
  };
  const sb = { window: w, document, console: { log() {}, warn() {}, error() {} }, setInterval: () => 0, clearInterval: () => {},
    setTimeout: f => { try { f(); } catch (e) {} return 0; }, clearTimeout: () => {}, fetch: fetchFn, location: w.location,
    localStorage: w.localStorage, navigator: w.navigator, history: w.history, atob: w.atob, Notification: w.Notification };
  w.fetch = fetchFn;
  vm.createContext(sb);
  vm.runInContext(ENGINE, sb); vm.runInContext("var SNFEngine=window.SNFEngine;", sb);
  vm.runInContext(CODE, sb);
  const run = s => vm.runInContext(s, sb);
  run("applyData(" + JSON.stringify(GAMES) + "," + JSON.stringify(TEAMS) + ",true);SYNCSTATE.when=new Date();applyLang();");
  return { w, document, run, calls, subs, perm };
}
const posts = (calls, a) => calls.filter(c => c[0] === "/api/push/" + a);

(async () => {
  /* 1. the service worker shows alerts, opens the guide, and never caches the API */
  const sw = rd("sw.js");
  ok(/addEventListener\('push'/.test(sw) && /showNotification/.test(sw), "service worker shows push alerts");
  ok(/addEventListener\('notificationclick'/.test(sw) && /openWindow/.test(sw), "tapping an alert opens the guide");
  ok(/url\.pathname\.indexOf\('\/api\/'\) === 0\) return/.test(sw), "service worker leaves /api/ alone");
  ok(/const VER\s*=\s*'snf27-v22'/.test(sw), "service worker version bumped");
  ok(/small bell in the address bar/.test(rd("index.html")) && /if\(!asked\)return;/.test(rd("index.html")), "a permission question that never comes doesn't leave the button stuck");

  /* 2. Home card: Install button + Score alerts */
  {
    const { document, run } = boot();
    const card = document.getElementById("appCard");
    ok(card && /Install the app/.test(txt(card)) && /Score alerts/.test(txt(card)), "Home shows Install the app and Score alerts");
    ok(card.previousElementSibling && card.previousElementSibling.id === "teamHead" && card.nextElementSibling.id === "teamView", "the card sits between the team's next game and its list");
    /* Android/desktop: the browser's own prompt, in one tap */
    let prompted = 0;
    run("INST.evt={prompt:function(){window.__p=1;},userChoice:Promise.resolve({outcome:'accepted'})};");
    run("installTap()"); prompted = run("window.__p");
    ok(prompted === 1, "Install the app opens the browser's install prompt in one tap");
    ok(!run("instOpen()"), "no extra sheet when the one-tap prompt is there");
    await settle();
    run("renderAppCard()");
    ok(!/Install the app/.test(txt(document.getElementById("appCard"))), "Install button goes away once installed");
  }
  {
    const { run, document } = boot({ ua: UA.iphone });
    run("installTap()");
    ok(run("instOpen()") && /Add to Home Screen/.test(txt(document.getElementById("instBody"))), "iPhone: Install opens the 3-tap guide");
    ok(/Score alerts/.test(txt(document.getElementById("instBody"))), "iPhone guide says alerts come after installing");
  }
  {
    const { document } = boot({ standalone: true });
    const card = document.getElementById("appCard");
    ok(!/Install the app/.test(txt(card)) && /Score alerts for your teams/.test(txt(card)), "installed app: no Install button, alerts first");
  }

  /* 3. Android: pick teams, turn on, send, change, turn off */
  {
    const { document, run, calls, w } = boot();
    run("openAlerts()");
    ok(run("alrOpen()"), "Score alerts sheet opens");
    ok(document.getElementById("alrGo") && /Turn on alerts/.test(txt(document.getElementById("alrGo"))), "Turn on alerts button");
    const divs = document.querySelectorAll("#alrList details.alrdiv").length;
    const boxes = document.querySelectorAll("#alrList input[data-k]").length;
    ok(divs === 12, "teams grouped in all 12 divisions (" + divs + ")");
    const expTeams = run("teamsByDiv().reduce((n,g)=>n+g.teams.length,0)");
    ok(boxes === expTeams && boxes > 50, "a checkbox for every team (" + boxes + ")");
    ok(document.querySelectorAll("#alrPick input[data-topic]").length === 6, "six topics");
    ok(document.querySelectorAll("#alrPick input[data-topic]:checked").length === 6, "all six topics on by default");
    /* tick 3 teams in 3 different divisions */
    const picks = Array.from(document.querySelectorAll("#alrList details.alrdiv")).slice(0, 3).map(d => d.querySelector("input[data-k]"));
    picks.forEach(b => { b.checked = true; b.dispatchEvent(new w.Event("change", { bubbles: true })); });
    const saved = JSON.parse(w.localStorage.getItem("snfPush"));
    ok(saved.follows.length === 3 && saved.follows.every(f => f.indexOf("|") > 0), "ticked teams saved on the phone as Division|Team");
    ok(/My teams · 3/.test(txt(document.getElementById("alrCount"))), "count shows 3");
    ok(posts(calls, "subscribe").length === 0, "nothing sent before alerts are on");
    /* turn on */
    run("turnOnAlerts()"); await settle();
    ok(calls.some(c => c[0] === "ask"), "asks the phone for permission");
    ok(calls.some(c => /\/api\/push\/key/.test(c[0])), "fetches the server key");
    const sub = posts(calls, "subscribe")[0];
    ok(sub && sub[1].follows.length === 3 && sub[1].lang === "en" && sub[1].topics.results === true, "subscribe sends teams, topics and language");
    ok(posts(calls, "test").length === 1, "a test alert is sent right away");
    ok(run("alertsOn()") && /Alerts are on/.test(txt(document.getElementById("alrState"))), "sheet says alerts are on");
    ok(/My alerts/.test(txt(document.getElementById("appCard"))), "Home card shows My alerts");
    /* untick a topic -> saved to the server */
    const n0 = posts(calls, "subscribe").length;
    const tp = document.querySelector('#alrPick input[data-topic="news"]'); tp.checked = false; tp.dispatchEvent(new w.Event("change", { bubbles: true }));
    await settle();
    const last = posts(calls, "subscribe").slice(-1)[0];
    ok(posts(calls, "subscribe").length === n0 + 1 && last[1].topics.news === false, "changing a topic saves it");
    /* quick add: every team of the club picked under Follow a team */
    run("followClub()"); await settle();
    const hr = run("PP.follows.filter(f=>clubOf(f.split('|')[1])===FOLLOW).length");
    const hrAll = run("teamsByDiv().reduce((n,g)=>n+g.teams.filter(t=>clubOf(t)===FOLLOW).length,0)");
    ok(hr === hrAll && hr > 1, "All HRSOC Chicago teams adds every one (" + hr + ")");
    /* search */
    const q = document.getElementById("alrQ"); q.value = "elijah"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
    const shown = Array.from(document.querySelectorAll("#alrList input[data-k]")).map(b => b.getAttribute("data-k"));
    ok(shown.length > 0 && shown.every(k => /elijah/i.test(k)), "search narrows the list (" + shown.length + ")");
    /* Serbian: the language goes to the server */
    run("setLang('sr-Latn')"); await settle();
    ok(posts(calls, "subscribe").slice(-1)[0][1].lang === "sr-Latn", "switching language updates the server");
    /* send a test */
    run("sendTestAlert()"); await settle();
    ok(/Probno obaveštenje je poslato/.test(txt(document.getElementById("alrMsg"))), "Send a test reports it went");
    /* turn off */
    run("turnOffAlerts()"); await settle();
    ok(posts(calls, "unsubscribe").length === 1 && calls.some(c => c[0] === "unsubscribe-browser"), "Turn off removes the phone everywhere");
    ok(!run("alertsOn()") && run("PP.follows.length") > 3, "teams stay ticked after turning off");
    run("closeAlerts()");
    ok(!run("alrOpen()") && !document.documentElement.classList.contains("noscroll"), "sheet closes cleanly");
  }

  /* 3b. no team picked: turning alerts on still works, with every topic on */
  {
    const { document, run, calls } = boot();
    run("openAlerts()"); run("turnOnAlerts()"); await settle();
    const sub = posts(calls, "subscribe")[0];
    ok(sub && sub[1].follows.length === 0 && Object.keys(sub[1].topics).length === 6 && Object.values(sub[1].topics).every(Boolean), "no team picked: signs up with all six topics on");
    ok(posts(calls, "test").length === 1 && run("alertsOn()") && /Alerts are on/.test(txt(document.getElementById("alrState"))), "and the test alert goes, alerts say on");
  }

  /* 3c. a tapped update shows its whole text, from the phone's own cache, never from the address */
  {
    const { document, run } = boot();
    run("openNote('🏀 Game day!', 'English text.\\n\\nSrpski tekst.')");
    const np = document.getElementById("notePop");
    ok(np && !np.hidden && txt(document.getElementById("noteTitle")) === "🏀 Game day!" && /English text\.[\s\S]*Srpski tekst\./.test(txt(document.getElementById("noteBody"))), "a tapped update opens with its whole text");
    run("closeNote()");
    ok(np.hidden, "and closes");
    ok(/caches\.open\("snf-notes"\)/.test(fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8")) && !/[?&]b=/.test(fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8")), "the text comes from the phone's own list, not the address");
  }

  /* 3d. the bell's number and this phone's list (sw.js keeps it, the guide shows it) */
  {
    const store = {}, shown = [], told = [], badge = [];
    let L = {};
    class Res { constructor(t) { this.t = t; } json() { return Promise.resolve(JSON.parse(this.t)); } }
    const cacheObj = { match: async k => (store[k] ? new Res(store[k]) : undefined), put: async (k, r) => { store[k] = r.t; } };
    const sb = { self: { addEventListener: (t, f) => L[t] = f, location: { origin: "https://x" }, navigator: { setAppBadge: async n => badge.push(n), clearAppBadge: async () => badge.push(0) },
        registration: { showNotification: async (t, o) => shown.push({ t, o }) },
        clients: { matchAll: async () => [{ url: "https://x/", focus: () => 1, postMessage: m => told.push(m) }], openWindow: async u => told.push({ open: u }) } },
      caches: { open: async () => cacheObj }, Response: function (t) { this.t = t; }, URL, Promise, console, setTimeout, fetch: async () => ({}) };
    vm.createContext(sb); vm.runInContext(sw, sb);
    const push = d => { let p; L.push({ data: { json: () => d }, waitUntil: x => p = x }); return p; };
    await push({ title: "🏀 Final · 40 & Over", body: "HRSOC 43, Tesla 36", tag: "r-1", url: "/?from=push" });
    await push({ title: "Game day!", body: "Good luck.\n\nSrećno.", tag: "news-1", url: "/?from=push&note=1" });
    let ib = JSON.parse(store["./__inbox"]);
    ok(ib.items.length === 2 && ib.items[0].t === "Game day!" && badge[badge.length - 1] === 2 && shown[1].o.data.i === 2, "each alert goes in this phone's list, newest first; the icon shows 2");
    await push({ title: "✏️ Score corrected", body: "HRSOC 44, Tesla 36", tag: "r-1", url: "/?from=push" });
    ib = JSON.parse(store["./__inbox"]);
    ok(ib.items.length === 2 && ib.items[0].t === "✏️ Score corrected" && !ib.items.some(x => x.b === "HRSOC 43, Tesla 36"), "a corrected score takes the old one's place");
    let p; L.notificationclick({ notification: { close() {}, data: { url: "/?from=push&note=1", i: 2 } }, waitUntil: x => p = x }); await p;
    ib = JSON.parse(store["./__inbox"]);
    ok(ib.items.find(x => x.i === 2).r === 1 && badge[badge.length - 1] === 1 && told.some(m => m.i === 2 && m.inbox), "tapping an alert on the phone's screen marks it read; the icon shows 1");
    ok(!L.notificationclose, "swiping an alert away doesn't mark it read");
    /* the guide's bell and list */
    const { document, run } = boot();
    run("IB=" + JSON.stringify(ib) + ";ibDraw()");
    const bub = document.querySelector("#bellBtn .nbub");
    ok(bub && txt(bub) === "1" && /1 unread/.test(document.getElementById("bellBtn").getAttribute("aria-label")), "the bell shows 1, and says so to screen readers");
    run("openAlerts()");
    const items = document.querySelectorAll("#ibx .ibi");
    ok(items.length === 2 && items[0].classList.contains("new") && !items[1].classList.contains("new") && /Mark all read/.test(txt(document.getElementById("ibx"))), "the alerts sheet lists them, unread first in bold, with Mark all read");
    run("ibOpen(" + ib.items[0].i + ")");
    ok(!document.querySelector("#bellBtn .nbub") && run("ibUnread()") === 0, "opening one from the list clears it");
    run("IB.items.forEach(function(x){x.r=0});ibDraw();ibReadAll()");
    ok(run("ibUnread()") === 0 && /Nothing unread/.test(txt(document.getElementById("ibx"))), "Mark all read clears the rest");
    run("closeNote();closeAlerts();ibShow(IB.items[1])");
    ok(!document.getElementById("notePop").hidden && /Srećno/.test(txt(document.getElementById("noteBody"))), "an update opens with its whole text, both languages");
    run("closeNote();setLang('sr-Latn');IB.items[0].r=0;ibDraw()");
    ok(/Nepročitano: 1/.test(document.getElementById("bellBtn").getAttribute("aria-label")), "the bell's words follow the language picked");
    run("setLang('en')");
  }

  /* 4. the other phones and answers */
  {
    const { document, run } = boot({ ua: UA.iphone });
    run("openAlerts()");
    ok(/only in the installed app/.test(txt(document.getElementById("alrState"))), "iPhone in Safari: install first");
    ok(document.getElementById("alrPick").hidden, "iPhone in Safari: no checklist until installed");
    run("alertsToInstall()");
    ok(run("instOpen()") && !run("alrOpen()"), "Show me how opens the install guide");
  }
  {
    const { document, run } = boot({ ua: UA.iphone, standalone: true });
    run("openAlerts()");
    ok(document.getElementById("alrGo") && !document.getElementById("alrPick").hidden, "installed iPhone app: Turn on and checklist");
  }
  {
    const { document, run } = boot({ ua: UA.insta });
    run("openAlerts()");
    ok(/inside another app/.test(txt(document.getElementById("alrState"))), "Instagram browser: open in the real browser first");
  }
  {
    const { document, run } = boot({ perm: "denied" });
    run("openAlerts()");
    ok(/blocked/.test(txt(document.getElementById("alrState"))) && !document.getElementById("alrGo"), "blocked: says how to allow");
  }
  {
    const { document, run } = boot({ answer: "default" });
    run("openAlerts()"); run("turnOnAlerts()"); await settle();
    ok(/until you tap Allow/.test(txt(document.getElementById("alrMsg"))) && !run("alertsOn()"), "dismissed prompt: stays off, says why");
  }
  {
    const { document, run } = boot({ push: false, ua: "Mozilla/5.0 (X11; Linux x86_64) Firefox/120" });
    run("openAlerts()");
    ok(/can't show alerts/.test(txt(document.getElementById("alrState"))), "unsupported browser: says so");
  }
  /* 5. coming back: the phone re-registers itself with the server */
  {
    const { run, calls, subs } = boot({ perm: "granted", prefs: { follows: ["40 & Over|X"], on: true, ep: "https://fcm.googleapis.com/fcm/send/old", lang: "en" } });
    subs.cur = null;
    run("PUSH.checked=false;checkAlertSub()"); await settle();
    const s = posts(calls, "subscribe").slice(-1)[0];
    ok(s && s[1].oldEndpoint === "https://fcm.googleapis.com/fcm/send/old", "a changed push address replaces the old one on the server");
  }
  {
    const { run } = boot({ perm: "denied", prefs: { follows: [], on: true, ep: "x" } });
    run("PUSH.checked=false;checkAlertSub()");
    ok(!run("PP.on"), "permission taken away: alerts marked off");
  }

  /* 5b. the HRSOC fix: the bell says on only when the server really has this phone */
  const ON = { follows: ["40 & Over|X"], on: true, ep: "https://fcm.googleapis.com/fcm/send/live", lang: "en", sync: Date.now() };
  const liveSub = (calls, subs) => ({ endpoint: ON.ep, options: { applicationServerKey: null }, toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "x", auth: "y" } }; },
    unsubscribe() { calls.push(["unsubscribe-browser"]); subs.cur = null; return Promise.resolve(true); } });
  {
    const b = boot({ perm: "granted", prefs: ON });
    await settle(); b.subs.cur = liveSub(b.calls, b.subs); b.calls.length = 0;
    b.run("PP.ep=" + JSON.stringify(ON.ep) + ";PUSH.checked=false;PUSH.retried=0;PUSH.pfail=false;checkAlertSub()"); await settle();
    ok(posts(b.calls, "status").length === 1 && posts(b.calls, "subscribe").length === 0 && !b.run("PUSH.pfail"), "server has this phone: checked once, nothing resent");
    ok(/My alerts/.test(txt(b.document.getElementById("appCard"))), "and the card says alerts are on");
  }
  {
    const b = boot({ perm: "granted", prefs: ON, statusRes: { ok: false, known: false, dead: true } });
    await settle(); b.subs.cur = liveSub(b.calls, b.subs); b.calls.length = 0;
    b.run("PP.ep=" + JSON.stringify(ON.ep) + ";PUSH.checked=false;PUSH.retried=0;PUSH.pfail=false;checkAlertSub()"); await settle();
    const s2 = posts(b.calls, "subscribe").slice(-1)[0];
    ok(b.calls.some(c => c[0] === "unsubscribe-browser") && b.calls.some(c => c[0] === "subscribe-browser") && s2 && s2[1].subscription.endpoint !== ON.ep && s2[1].oldEndpoint === ON.ep,
      "push address gone: a brand-new one is made and the teams move to it");
  }
  {
    const b = boot({ perm: "granted", prefs: ON, statusRes: { ok: false, known: false, dead: false } });
    await settle(); b.subs.cur = liveSub(b.calls, b.subs); b.calls.length = 0;
    b.run("PP.ep=" + JSON.stringify(ON.ep) + ";PUSH.checked=false;PUSH.retried=0;PUSH.pfail=false;checkAlertSub()"); await settle();
    ok(posts(b.calls, "subscribe").length === 1 && posts(b.calls, "subscribe")[0][1].subscription.endpoint === ON.ep && posts(b.calls, "subscribe")[0][1].dev === "Android", "server forgot this phone: signed up again, with its device label");
  }
  {
    const o = { perm: "granted", prefs: ON, goneOnce: true, statusRes: { ok: false, known: false, dead: false } }, b = boot(o);
    await settle(); o._gone = 0;
    await settle(); b.subs.cur = liveSub(b.calls, b.subs); b.calls.length = 0;
    b.run("PP.ep=" + JSON.stringify(ON.ep) + ";PUSH.checked=false;PUSH.retried=0;PUSH.pfail=false;checkAlertSub()"); await settle();
    const ss = posts(b.calls, "subscribe");
    ok(ss.length === 2 && ss[1][1].subscription.endpoint !== ON.ep && !b.run("PUSH.pfail"), "server answers 'gone' to a sign-up: a new address is made at once");
  }
  {
    const b = boot({ perm: "granted", prefs: ON, subFail: true, statusRes: { ok: false, known: false, dead: false } });
    await settle(); b.subs.cur = liveSub(b.calls, b.subs); b.calls.length = 0;
    b.run("PP.ep=" + JSON.stringify(ON.ep) + ";PUSH.checked=false;PUSH.retried=0;PUSH.pfail=false;checkAlertSub()"); await settle();
    ok(b.run("PUSH.pfail") && /stopped reaching this phone/.test(txt(b.document.getElementById("appCard"))), "sign-up fails: the card says alerts stopped, not on");
    b.run("openAlerts()");
    ok(/stopped reaching this phone/.test(txt(b.document.getElementById("alrState"))) && /Turn alerts on again/.test(txt(b.document.getElementById("alrGo"))), "and the sheet offers Turn alerts on again");
  }
  {
    const b = boot({ perm: "default", prefs: ON });
    b.run("PUSH.checked=false;checkAlertSub()"); b.run("openAlerts()");
    ok(!b.run("PP.on") && /no longer allows notifications/.test(txt(b.document.getElementById("alrState"))) && /stopped/.test(txt(b.document.getElementById("appCard"))), "permission taken back: says alerts stopped and why");
  }
  {
    const b = boot({ query: "?from=push&game=PA-21&dir=Test%20Boys%20Club%2C%20200%20Test%20St" });
    ok(b.document.getElementById("sheet").classList.contains("on") && /200%20Test%20St/.test(b.document.getElementById("lnkG").href) && !/dir=/.test(b.w.location.search), "tapping a reminder opens the directions choice for that gym");
  }
  ok(/addEventListener\('pushsubscriptionchange'/.test(sw) && /\/api\/push\/move/.test(sw), "service worker moves the teams when the browser changes the push address");

  /* 5c. the Places tab adds the 2027 gyms to the Gyms page too */
  {
    const b = boot();
    const n = b.run(`applyPlaces('"Code","Name","Address","Entrance","Name (Serbian)","Entrance (Serbian)"\\n"WHS","Test High School","100 Test Ave, Chicago, IL 60631","Door 8","",""\\n"EAST","Test East","TBD","","",""\\n"X\\'Y","Bad code","1 A St","","",""')`);
    ok(n === 2 && b.run("LOC_ORDER[0]") === "WHS" && !b.run("!!LOCS.EAST") && b.run("!!LOCS.XY"), "Places tab: gyms added, a 'TBD' address left out, odd codes cleaned");
    ok(/Test High School/.test(txt(b.document.getElementById("locList"))) && /Door 8/.test(txt(b.document.getElementById("locList"))), "and shown on the Gyms page");
    ok(b.run(`applyPlaces('"Game","Division"\\n"40-01","40 & Over"')`) === 0, "a missing Places tab changes nothing");
  }

  /* 6. all three languages show the same items, in proper Serbian */
  const counts = {};
  for (const lang of ["en", "sr-Latn", "sr-Cyrl"]) {
    const { document, run } = boot({ lang });
    run("openAlerts()");
    const box = document.getElementById("alertPop"), t = txt(box);
    counts[lang] = [box.querySelectorAll("input").length, box.querySelectorAll("button").length, document.querySelectorAll("#appCard button").length];
    ok(!/undefined|NaN|\[object/.test(t), "[" + lang + "] no broken text");
    if (lang === "sr-Latn") ok(/Obaveštenja o rezultatima/.test(t) && /Uključi obaveštenja/.test(t) && /Konačni rezultati mojih ekipa/.test(t) && /Moje ekipe/.test(t), "[sr-Latn] Serbian wording");
    if (lang === "sr-Cyrl") ok(/Обавештења о резултатима/.test(t) && /Укључи обавештења/.test(t) && !/[A-Za-z]{4,}/.test(txt(document.getElementById("alrState"))), "[sr-Cyrl] Cyrillic wording");
    if (lang !== "en") ok(!/Turn on|Score alerts|My teams|Search teams|Done\b/.test(t + txt(document.getElementById("appCard"))), "[" + lang + "] no English left");
  }
  ok(JSON.stringify(counts.en) === JSON.stringify(counts["sr-Latn"]) && JSON.stringify(counts.en) === JSON.stringify(counts["sr-Cyrl"]), "same items in every language " + JSON.stringify(counts));

  console.log((fail ? "❌ " : "✅ ") + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})();
