#!/usr/bin/env node
/* Game-day checks: next game, on now, all games by time, phone tab bar, tab addresses,
   team links, honest "saved scores" notice.  Run: node tests/test-gameday.js            */
const fs = require("fs"), vm = require("vm"), path = require("path");
const { JSDOM } = require("jsdom");
const DIR = process.argv[2] || path.join(__dirname, "..");
const rd = f => fs.readFileSync(path.join(DIR, f), "utf8");
const PAGE = rd("index.html"), ENGINE = rd("engine.js"), GAMES = rd("data/games.csv"), TEAMS = rd("data/teams.csv");
const CODE = PAGE.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\nif\(window\.fetch\)\{[\s\S]*?\n\}\n/, "\n");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ❌ " + m); } };
const txt = el => (el ? el.textContent : "").replace(/\s+/g, " ").trim();
function boot(o) {
  o = o || {};
  const dom = new JSDOM(PAGE, { runScripts: "outside-only", url: "https://snf2027.netlify.app/" + (o.at || "") });
  const w = dom.window, document = w.document, P = w.HTMLMediaElement.prototype;
  P.play = () => Promise.resolve(); P.pause = () => {};
  if (o.lang !== null) w.localStorage.setItem("snfLang", o.lang || "en");
  Object.entries(o.store || {}).forEach(([k, v]) => w.localStorage.setItem(k, v));
  if (o.phone) Object.defineProperty(w.navigator, "languages", { configurable: true, get: () => [o.phone] });
  const sb = { window: w, document, console: { log() {}, warn() {}, error() {} }, setInterval: () => 0, clearInterval() {}, clearTimeout() {},
    setTimeout: f => { try { f(); } catch (e) {} return 0; }, fetch: o.fetch, location: w.location, localStorage: w.localStorage, navigator: w.navigator, history: w.history };
  if (o.fetch) w.fetch = o.fetch;
  vm.createContext(sb); vm.runInContext(ENGINE, sb); vm.runInContext("var SNFEngine=window.SNFEngine;", sb); vm.runInContext(CODE, sb);
  const run = s => vm.runInContext(s, sb);
  if (!o.empty) run("applyData(" + JSON.stringify(GAMES) + "," + JSON.stringify(TEAMS) + ",true);applyLang();");
  return { w, document, run, $: id => document.getElementById(id) };
}
const settle = () => new Promise(r => setTimeout(r, 30));

(async () => {
  /* the clock */
  {
    const { run } = boot();
    ok(run('startMs("FRI","8:00 AM")') === Date.parse("2027-06-11T08:00:00-05:00"), "FRI 8:00 AM is June 11, Chicago time");
    ok(run('startMs("THU","1:30 PM")') === Date.parse("2027-06-10T13:30:00-05:00") && run('startMs("SUN","9:00 AM")') === Date.parse("2027-06-13T09:00:00-05:00") && run('startMs("WED","6:00 PM")') === Date.parse("2027-06-09T18:00:00-05:00"), "Wednesday to Sunday land on the right dates");
    ok(run('startMs("FRI","")') === null, "a game with no time yet has no start");
  }
  /* before the first game */
  {
    const { $ } = boot({ at: "?rehearse=2027-06-10T20:00" });
    ok(/First games/.test(txt($("teamHead"))) && /8:00 AM/.test(txt($("teamHead"))) && /0–0 record\s?\d+ games/.test(txt($("teamHead"))), "the night before: the first games, no results: " + txt($("teamHead")).slice(0, 160));
    ok(!/Results/.test(txt($("teamView"))), "no Results fold before anything is played");
  }
  /* Friday 9:35 AM: next at 10:00 */
  for (const [lang, next, rel] of [["en", "Next games", "in 25 min"], ["sr-Latn", "Sledeće utakmice", "za 25 min"], ["sr-Cyrl", "Следеће утакмице", "за 25 мин"]]) {
    const { document, $, run } = boot({ lang, at: "?rehearse=2027-06-11T09:35" });
    const h = txt($("teamHead"));
    ok(h.includes(next) && h.includes(rel), "[" + lang + "] next start time with a countdown: " + h.slice(0,200));
    ok(!/undefined|NaN|null/.test(h + txt($("teamView"))), "[" + lang + "] clean text");
    run("setDiv('all')");
    ok(run("curDay") === "FRI" && document.querySelectorAll("#games .ag").length > 90, "[" + lang + "] All games opens on today");
    run("setDay('ALL',null)");
    const g = txt($("games"));
    ok(document.querySelectorAll("#games .ag").length === 167 && !/undefined|NaN/.test(g), "[" + lang + "] All games lists all 167");
    if (lang !== "en") ok(!/[0-9] ?[AP]M|teams TBD|On now|Find a/.test(g + $("allQ").placeholder), "[" + lang + "] All games fully translated");
  }
  /* on now, results fold, one division */
  {
    const { document, $, run } = boot({ at: "?rehearse=2027-06-11T10:20" });
    ok(/On now/.test(txt($("teamHead").querySelector(".nx.live"))) && /Tesla Cleveland/.test(txt($("teamHead").querySelector(".nx.live"))), "10:20 AM: the 10:00 games are on now");
    ok(/Next games/.test(txt($("teamHead"))) && /in 40 min/.test(txt($("teamHead"))), "and the 11:00 games come next");
    ok(/Results \(3\)/.test(txt($("teamView"))), "the three 8:00 results are folded under Results");
    run("setTDiv(slug('Jr Boys'))");
    ok(/2:?|Jr Boys/.test(txt($("teamHead"))) && !/40\+ MIDDLE/.test(txt($("teamView"))) && [...document.querySelectorAll("#teamView .tgs > span:first-child")].every(e => /^Jr Boys/.test(e.textContent)), "division chip leaves only that division");
    ok(run('localStorage.getItem("snfFollowDiv")') === "d-jr-boys", "and the phone remembers it");
    run('document.getElementById("teamPick").value="Plum Serbs";onTeamPick()');
    ok(run("TDIV") === "", "a new team starts with all its divisions");
    ok(run("curDiv") === "all" && run("curDay") === "FRI", "during the tournament Brackets opens on today's games");
    ok(document.querySelectorAll("#games .res.now").length > 0, "games on now are marked");
  }
  /* search and days */
  {
    const { document, $, run, w } = boot();
    run("setDiv('all')");
    $("allQ").value = "windsor"; $("allQ").dispatchEvent(new w.Event("input", { bubbles: true }));
    const rows = [...document.querySelectorAll("#games .ag")];
    ok(rows.length > 5 && rows.length < 60 && rows.every(r => /Windsor/.test(r.textContent)), "search finds one team's games (" + rows.length + ")");
    $("allQ").value = "zzz"; $("allQ").dispatchEvent(new w.Event("input", { bubbles: true }));
    ok(/No games match/.test(txt($("games"))), "search with no match says so");
    ok([...document.querySelectorAll("#dayChips button")].map(b => b.dataset.d).join() === "ALL,FRI,SAT", "day chips come from the sheet's days");
    ok($("viewChips").style.display === "none" && !$("findRow").hidden, "All games: search instead of the bracket switch");
    run("setDiv(DIVS[0].id)");
    ok($("viewChips").style.display === "" && $("findRow").hidden, "one division: the bracket switch is back");
  }
  /* bracket order: feeders sit in the order of the games they lead to */
  {
    const { document, run } = boot();
    const bad = run(`DIVS.filter(d=>!d.pool).filter(function(d){
      var g=d.games.filter(x=>["opening","winners","championship"].indexOf(x.stage)>=0),p=bracketOrder([{items:g}]);if(!p)return false;
      var by={};g.forEach(x=>by[x.id]=x);var kids={};g.forEach(x=>{if(by[x.wto])(kids[x.wto]=kids[x.wto]||[]).push(p[x.id]);});
      return g.some(x=>p[x.id]==null)||Object.keys(kids).some(k=>p[k]<Math.min.apply(null,kids[k])||p[k]>Math.max.apply(null,kids[k]));}).length`);
    ok(bad === 0, "every winner's game sits between the games that lead to it");
    run('setDiv(slug("40 & Over"))');
    const heads = [...document.querySelectorAll("#games .bcol")].map(c => c.querySelector(".bh").textContent + " " + c.querySelectorAll(".bx").length);
    ok(heads.join() === "Round of 16 1,Quarterfinals 4,Semifinals 2,Championship 1", "rounds counted back from the final: " + heads.join());
    run('setDiv(slug("Women"))');
    ok(/Pool play/.test(txt(document.getElementById("games"))) && /Standings/.test(txt(document.getElementById("games"))) && !/consolation side/.test(txt(document.getElementById("games"))), "round-robin divisions show standings, not the knockout note");
    run('setDiv(slug("Wee Wee"))');
    ok(/no bracket/.test(txt(document.getElementById("games"))) && !/championship game/.test(txt(document.getElementById("games"))), "Wee Wee: no standings or final promised");
    run('setDiv(slug("40 & Over"))');
    ok(document.querySelectorAll("#games .bx[data-next]").length > 0 && document.querySelector("#games .blines"), "boxes know where the winner goes, for the lines");
  }
  /* tab addresses and Back */
  {
    const { w, document, run, $ } = boot();
    run("goTab('sched')"); ok(w.location.hash === "#brackets" && document.body.classList.contains("inner"), "Brackets has its own address and drops the poster");
    run("goTab('rules')"); ok(w.location.hash === "#rules" && $("moreBtn").classList.contains("on"), "Rules lights up More on phones");
    w.history.back(); await new Promise(r => setTimeout(r, 250));
    ok(run("curTab()") === "ours" && w.location.hash === "", "Back goes Home");
    const b = boot({ at: "#finals" }); ok(b.run("curTab()") === "finals", "a link to #finals opens Finals");
    const c = boot({ at: "#main" }); ok(c.run("curTab()") === "ours", "an unknown address stays on Home");
  }
  /* More sheet */
  {
    const { run, $, document } = boot();
    run("openMore()"); ok(run("moreOpen()") && $("main").hasAttribute("inert"), "More opens over the page");
    run("moreGo('social')"); ok(!run("moreOpen()") && run("curTab()") === "social" && !$("main").hasAttribute("inert"), "and takes you to Picnic");
    ok(document.querySelectorAll(".tabs button").length === 7 && document.querySelectorAll(".tabs button.xtra").length === 3, "all seven tabs exist; three live under More on phones");
  }
  /* team links and first visit */
  {
    const a = boot({ at: "?team=Hamilton%20Eagles" });
    ok(/Hamilton Eagles/.test(txt(a.$("teamHead").querySelector("h3"))) && a.w.localStorage.getItem("snfFollow") === "Hamilton Eagles" && a.w.location.search === "", "a team link opens on that team, address cleaned");
    const b = boot({ at: "?team=Hamilton%20Eagles", store: { snfFollow: "Plum Serbs" } });
    ok(/Hamilton/.test(txt(b.$("teamHead").querySelector("h3"))) && b.w.localStorage.getItem("snfFollow") === "Plum Serbs", "it doesn't replace a team already picked");
    const c = boot({ at: "?team=%3Cimg%20src=x%20onerror=alert(1)%3E", empty: true });
    ok(!c.document.querySelector("#teamPick img, #teamHead img") && c.run("FOLLOW") === "HRSOC Chicago", "junk in a team link is ignored");
    const d = boot({ at: "?team=Nobody" }); ok(d.run("FOLLOW") === "HRSOC Chicago", "an unknown team falls back to the host");
    ok(!boot().$("pickHint").hidden && boot({ store: { snfFollow: "HRSOC Chicago" } }).$("pickHint").hidden, "first visit explains whose games these are, once");
    ok(boot({ lang: null, phone: "sr-RS" }).run("LANG") === "sr-Cyrl" && boot({ lang: null, phone: "sr-Latn-RS" }).run("LANG") === "sr-Latn" && boot({ lang: null, phone: "en-US" }).run("LANG") === "en" && boot({ lang: "en", phone: "sr-RS" }).run("LANG") === "en", "a Serbian phone starts in Serbian; a saved choice wins");
  }
  /* last year's games are labeled on every page that shows them */
  {
    const { document } = boot();
    const p = [...document.querySelectorAll(".pstrip")];
    ok(p.length === 2 && p.every(e => !e.hidden && /2026 games and results/.test(e.textContent)), "Brackets and Finals say these are the 2026 games");
    ok(/How 2026 ended/.test(txt(document.getElementById("teamHead"))) && /20–13/.test(txt(document.getElementById("teamHead"))), "Home's summary is labeled 2026");
  }
  /* saved scores are never called live */
  {
    const saved = new Date(Date.now() - 3 * 3600e3);
    const f = (hdr) => u => Promise.resolve({ ok: true, headers: { get: k => k === "X-SNF-Saved" ? hdr : null }, text: () => Promise.resolve(/Teams/.test(u) ? TEAMS : GAMES) });
    const a = boot({ fetch: f(saved.toUTCString()) }); a.run("syncNow()"); await settle();
    ok(!a.$("netWarn").hidden && /No connection to the live scores/.test(txt(a.$("netWarn"))) && !/Live from/.test(txt(a.document.querySelector(".syncline"))), "scores from the phone's saved copy: notice on top, never 'Live'");
    ok(Math.abs(a.run("+SYNCSTATE.when") - saved) < 2000, "with the time they were saved");
    const b = boot({ fetch: f(null) }); b.run("syncNow()"); await settle();
    ok(b.$("netWarn").hidden && /Live from/.test(txt(b.document.querySelector(".syncline"))), "real live scores: no notice");
  }
  /* sw.js: hanging Wi-Fi */
  {
    const L = {}, timers = [];
    class Res { constructor(t, o) { this.t = t; this.ok = true; this.h = (o || {}).headers || {}; this.headers = { get: k => this.h[k] || this.h[k.toLowerCase()] || null }; } text() { return Promise.resolve(this.t); } clone() { return this; } }
    let net;
    const cache = new Res("old scores", { headers: { date: "Fri, 11 Jun 2027 15:00:00 GMT" } });
    const sb = { self: { addEventListener: (t, f) => L[t] = f, location: { origin: "https://x" } }, caches: { open: async () => ({ put: async () => {} }), match: async k => (sb.none ? undefined : cache) }, fetch: () => net, Response: Res, Request: function () {}, URL, Promise, setTimeout: (f, ms) => { timers.push(f); }, console };
    vm.createContext(sb); vm.runInContext(rd("sw.js"), sb);
    const ask = () => { let p; L.fetch({ request: { method: "GET", url: "https://x/gs/Games", headers: { get: () => null } }, respondWith: r => p = r, waitUntil() {} }); return p; };
    net = Promise.resolve(new Res("new scores")); let r = await ask();
    ok(await r.text() === "new scores" && !r.headers.get("X-SNF-Saved"), "good Wi-Fi: live scores");
    net = new Promise(() => {}); timers.length = 0; const p = ask(); timers.forEach(f => f()); r = await p;
    ok(await r.text() === "old scores" && /Jun 2027/.test(r.headers.get("X-SNF-Saved")), "Wi-Fi that hangs: saved scores after a few seconds, marked as saved");
    net = Promise.reject(new Error("offline")); r = await ask();
    ok(await r.text() === "old scores" && r.headers.get("X-SNF-Saved"), "no connection: saved scores, marked");
    sb.none = true; net = Promise.reject(new Error("offline")); let threw = false; try { await ask(); } catch (e) { threw = true; }
    ok(threw, "nothing saved and no connection: a plain failure, so the page says so");
  }
  /* Netlify credits: the minute refresh */
  {
    const asked = [];
    const f = u => { asked.push(/Teams/.test(u) ? "T" : "G"); return Promise.resolve({ ok: true, headers: { get: () => null }, text: () => Promise.resolve(/Teams/.test(u) ? TEAMS : GAMES) }); };
    const a = boot({ fetch: f });
    let hidden = false; Object.defineProperty(a.document, "hidden", { configurable: true, get: () => hidden });
    const tick = async s => { asked.length = 0; a.run(s); await settle(); return asked.slice().sort().join(""); };
    ok(await tick("syncNow()") === "GT", "opening the page reads games and teams");
    ok(await tick("autoSync()") === "G", "a minute later only the games are read again");
    ok(await tick("autoSync()") === "", "coming back within the same minute doesn't read twice");
    hidden = true; ok(await tick("lastAuto=0;autoSync()") === "", "nothing is read while the page is out of sight");
    hidden = false; ok(await tick("autoSync()") === "G" && a.run("TOURN.games.length") === 167, "back on screen: games are read at once and all 167 are there");
    ok(await tick("lastAuto=0;TEAMSCSV.at=Date.now()-700000;autoSync()") === "GT", "the team list is read again after 10 minutes");
    ok(await tick("syncNow()") === "GT", "the Refresh button always reads both");
  }
  /* places in the reader's language, maps in English */
  {
    const a = boot({ lang: "sr-Cyrl" });
    ok(/Саборни храм Васкрсења Христовог/.test(txt(a.$("locList"))) && /Улаз: Простор за пикник и сала/.test(txt(a.$("locList"))) && /Саборни храм/.test(txt(a.$("qsel"))) && !/Picnic|Enter/.test(txt(a.$("tab-gyms"))), "[sr-Cyrl] the grounds are named in Serbian on Gyms");
    a.run("window.__GO=[];go=function(q){window.__GO.push(q);};qGo();");
    ok(/Holy Resurrection.*5701 N Redwood/.test(a.run("window.__GO[0]")), "directions still go to the English address");
    ok(txt(a.$("qsel").nextElementSibling) === "Крени", "the Go button is in Serbian");
  }
  /* search engines */
  {
    const { document: d } = boot();
    const quiet = el => !!(el && el.closest("[data-nosnippet]"));
    ok(quiet(d.getElementById("practiceTag")) && [...d.querySelectorAll(".pstrip")].every(quiet) && quiet(d.getElementById("netWarn")) && quiet(d.querySelector(".syncline")), "Google isn't given the practice, sync or no-connection notices to quote");
    ok(!d.getElementById("practiceTag").hidden, "visitors still see the practice notice");
    ok(d.title === d.querySelector('meta[property="og:title"]').content && d.title === d.querySelector('meta[name="twitter:title"]').content && /Basketball/.test(d.title) && d.title.length <= 60, "one title for search and shared links, short enough to show whole");
    const desc = d.querySelector('meta[name="description"]').content;
    ok(desc.length <= 165 && !/2026|[Pp]ractice/.test(desc), "description fits (" + desc.length + ") and says nothing about 2026 or practice");
    const canon = d.querySelector('link[rel="canonical"]').href, ld = JSON.parse(d.querySelector('script[type="application/ld+json"]').textContent);
    ok(rd("sitemap.xml").indexOf("<loc>" + canon + "</loc>") > 0 && rd("robots.txt").indexOf("Sitemap: " + canon + "sitemap.xml") > 0 && ld.url === canon, "page list, robots.txt and site name all use the page's own address");
    ok(/noindex/.test(rd("announce.html")) && !/announce/.test(rd("sitemap.xml").replace(/<!--[\s\S]*?-->/, "")), "the organizer page stays out of search");
  }
  ok(!/fonts\.googleapis|fonts\.gstatic/.test(PAGE), "no outside request holds up the page (fonts are our own)");
  console.log("\n" + (fail ? "❌ " : "✅ ") + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})();
