#!/usr/bin/env node
/* SNF 2027 site tests: the page fed by engine.js.  Run: node tests/test-site.js
   Needs jsdom (npm install jsdom). Uses data/ (the saved copy) as the sheet.   */
const fs = require("fs"), vm = require("vm"), path = require("path");
const { JSDOM } = require("jsdom");
const DIR = process.argv[2] || path.join(__dirname, "..");
const rd = f => fs.readFileSync(path.join(DIR, f), "utf8");
const PAGE = rd("index.html"), ENGINE = rd("engine.js");
const GAMES = rd("data/games.csv"), TEAMS = rd("data/teams.csv");
const CODE = PAGE.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\nif\(window\.fetch\)\{[\s\S]*?\n\}\n/,"\n");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ❌ " + m); } };
const txt = el => (el ? el.textContent : "").replace(/\s+/g, " ").trim();

function boot(lang, opts) {
  opts = opts || {};
  const dom = new JSDOM(PAGE, { runScripts: "outside-only", url: "https://snf2027.netlify.app/" + (opts.query || "") });
  /* jsdom has no video playback: a tiny stand-in that keeps play/pause state */
  (function(W){var P=W.HTMLMediaElement.prototype;Object.defineProperty(P,"paused",{configurable:true,get:function(){return this.__p!==false;}});P.play=function(){this.__p=false;this.dispatchEvent(new W.Event("play"));return Promise.resolve();};P.pause=function(){this.__p=true;this.dispatchEvent(new W.Event("pause"));};P.load=function(){};})(dom.window);
  const w = dom.window, document = w.document;
  w.localStorage.setItem("snfLang", lang || "en");
  if (opts.fetch) w.fetch = opts.fetch;
  if (opts.blockAutoplay) { const P = w.HTMLMediaElement.prototype, play = P.play; P.play = function () { return w.__gesture ? play.call(this) : Promise.reject(new Error("NotAllowedError")); }; }
  if (opts.ua) Object.defineProperty(w.navigator, "userAgent", { configurable: true, get: () => opts.ua });
  if (opts.standalone) w.matchMedia = q => ({ matches: /standalone/.test(q), media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  if (opts.reducedMotion) w.matchMedia = q => ({ matches: /reduce/.test(q), media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  const sb = { window: w, document, console: { log() {}, warn() {}, error() {} }, setInterval: () => 0, clearInterval: () => {},
    setTimeout: (f) => { try { f(); } catch (e) {} return 0; }, fetch: opts.fetch, location: w.location, localStorage: w.localStorage, navigator: w.navigator, history: w.history };
  vm.createContext(sb);
  vm.runInContext(ENGINE, sb); vm.runInContext("var SNFEngine=window.SNFEngine;", sb);
  vm.runInContext(CODE, sb);
  const run = s => vm.runInContext(s, sb);
  const load = (g, t) => run("applyData(" + JSON.stringify(g || GAMES) + "," + JSON.stringify(t || TEAMS) + ",true);applyLang();");
  return { w, document, run, load, sb };
}
const tick = () => new Promise(r => setImmediate(r));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }

(async () => {
  /* 1. wiring */
  ok(!/loadSnapshot\(\)\.then/.test(CODE) && /function loadSnapshot/.test(CODE), "test harness strips only the page's start-up block");
  ok(/<script src="engine\.js"><\/script>\s*<script>/.test(PAGE), "engine.js loads before the page script");
  try { new Function(CODE); ok(true); } catch (e) { ok(false, "page script parses: " + e.message); }
  const sheetId = (PAGE.match(/const SHEET_ID="([^"]+)"/) || [])[1];
  ok(sheetId && rd("_redirects").indexOf(sheetId) >= 0, "_redirects relays the same sheet as SHEET_ID");
  const sw = rd("sw.js");
  ["engine.js", "data/games.csv", "data/teams.csv"].forEach(f => ok(sw.indexOf("'./" + f + "'") >= 0, "service worker saves " + f + " for offline"));
  ok(JSON.parse(rd("site.webmanifest")).short_name === "SNF 27", "home-screen name SNF 27");

  /* 2. before any data: a message, not a blank or a crash */
  {
    const { document } = boot("en");
    ok(/Loading the schedule/.test(txt(document.getElementById("games"))), "brackets say Loading before data");
    ok(/Loading the schedule/.test(txt(document.getElementById("teamView"))), "home says Loading before data");
    ok(/once the schedule is set/.test(txt(document.getElementById("finalsList"))), "finals explain they appear later");
  }

  /* 3. the saved copy renders every division and game */
  const exp = JSON.parse(rd("tests/fixtures/2026-expected.json"));
  const rows = (() => { const E = require(path.join(DIR, "engine.js")); return E.csvRows(GAMES); })();
  const H = rows[0], ix = n => H.indexOf(n);
  const finals = rows.slice(1).filter(r => /champion/i.test(r[ix("Winner goes to")]));
  for (const lang of ["en", "sr-Latn", "sr-Cyrl"]) {
    const { document, run, load } = boot(lang);
    load();
    const ids = run("DIVS.map(d=>d.id)");
    ok(ids.length === 12, "[" + lang + "] 12 divisions");
    let boxes = 0, cards = 0, leaks = [];
    for (const id of ids) for (const v of ["bracket", "sched"]) for (const sd of ["champ", "consol"]) {
      try { run('curDiv=' + JSON.stringify(id) + ';curView="' + v + '";curSide="' + sd + '";renderGames();'); }
      catch (e) { ok(false, "[" + lang + "] " + id + " " + v + " threw " + e.message); }
      const h = document.getElementById("games").innerHTML;
      if (v === "bracket" && sd === "champ") boxes += (h.match(/class="bx/g) || []).length;
      if (v === "bracket" && sd === "consol") boxes += (h.match(/class="bx/g) || []).length;
      if (v === "sched" && sd === "champ") cards += (h.match(/class="game/g) || []).length;
      const t = txt(document.getElementById("games"));
      if (/undefined|NaN|\[object/.test(t)) leaks.push(id + " " + v);
      if (lang !== "en" && /\b\d{1,2}:\d{2}\s*[AP]M\b/.test(t)) leaks.push(id + " 12h time");
    }
    /* pool divisions show their games once (no consolation side) */
    ok(boxes === 167, "[" + lang + "] every game appears once across the bracket views (" + boxes + ")");
    ok(cards === 167, "[" + lang + "] every game appears in the schedule view (" + cards + ")");
    ok(leaks.length === 0, "[" + lang + "] clean text: " + leaks.slice(0, 3).join(", "));

    /* champions and consolation champions = the 2026 results */
    let wrong = [];
    for (const r of finals) {
      const id = r[0], d = run('DIVS.find(x=>x.div===' + JSON.stringify(r[ix("Division")]) + ').id');
      const want = exp[id].winner;
      const got = /consolation/i.test(r[ix("Winner goes to")]) ? run('(consoFinalOf(' + JSON.stringify(d) + ')||{}).champ') : run('championOf(' + JSON.stringify(d) + ').champ');
      if (got !== want) wrong.push(id + " got " + got + " want " + want);
    }
    ok(wrong.length === 0, "[" + lang + "] all " + finals.length + " finals match 2026: " + wrong.slice(0, 3).join(" | "));
    ok(document.querySelectorAll("#finalsList .frow").length === 11, "[" + lang + "] 11 championship games on Finals");
    ok(document.querySelectorAll("#consoChamps .conso-row").length === 6, "[" + lang + "] 6 consolation finals");
    if (lang === "sr-Cyrl") ok(/Pee Wee B/.test(txt(document.getElementById("finalsList"))), "[sr-Cyrl] division names stay Latin on Finals");

    /* home: follow a team */
    ok(document.body.classList.contains("nogyms"), "gym-chip hints hidden on Brackets/Finals while no gyms are listed");
    const tv = txt(document.getElementById("hrsocView"));
    ok(/HRSOC Chicago/.test(tv) && /35 /.test(tv) && /20–13/.test(tv), "[" + lang + "] HRSOC Chicago: 35 games, 20–13, as on the 2026 site");
  }

  /* 4. scores, the Plum Serbs correction, W/L without a score */
  {
    const { document, run, load } = boot("en"); load();
    run('curDiv=DIVS.find(x=>x.div==="Sr Men").id;curView="sched";renderGames();');
    const card = [...document.querySelectorAll("#games .game")].find(g => /United Serbs/.test(g.textContent) && /Plum Serbs/.test(g.textContent) && /5:00 PM/.test(g.textContent));
    ok(card && /41/.test(card.textContent) && /48/.test(card.textContent), "Plum Serbs 48–41 shows on its card");
    run('curView="bracket";curSide="champ";renderGames();');
    ok(/>W</.test(document.getElementById("games").innerHTML), "games won without a score show W/L in the bracket");
    const t = run('TOURN.byId["40-06"]');
    ok(t.status === "final-no-score" && t.winner === "St George – Canton", "Winner (no score) decides 40-06");
  }

  /* 5. sheet check page */
  {
    const a = boot("en"); a.load();
    ok(txt(a.document.getElementById("sheetCheck")) === "", "no sheet check without ?check");
    const b = boot("en", { query: "?check" });
    b.load(GAMES.replace('"40-02","40 & Over","Fri","11:00 AM","WHS 1","Hamilton Eagles 1"', '"40-02","40 & Over","Fri","11:00 AM","WHS 1","Hamiltn Eagles"'));
    const c = txt(b.document.getElementById("sheetCheck"));
    ok(/1 to fix/.test(c) && /40-02/.test(c) && /not on the Teams tab/.test(c), "?check lists a misspelled team: " + c.slice(0, 90));
  }

  /* 6. live sync: the sheet replaces the saved copy; a failure keeps it */
  {
    const live = GAMES.replace('"40-10","40 & Over","Sat","12:00 PM","WHS AUX","Slivoliers","Orthodox BB United","47","36"', '"40-10","40 & Over","Sat","12:00 PM","WHS AUX","Slivoliers","Orthodox BB United","50","52"');
    ok(live !== GAMES, "test edit applied");
    const urls = [];
    const fetch = u => { urls.push(u); return Promise.resolve({ ok: true, text: () => Promise.resolve(/Teams/.test(u) ? TEAMS : live) }); };
    const { document, run, load } = boot("en", { fetch });
    load(); run("syncNow()"); await settle();
    ok(urls.some(u => u === "/gs/Games") && urls.some(u => u === "/gs/Teams"), "reads Games and Teams through the /gs/ relay");
    ok(run("SYNCSTATE.snapshot") === false && run("!!SYNCSTATE.when"), "live data replaces the saved copy");
    ok(/Live from the official SNF sheet/.test(txt(document.querySelector(".syncline"))), "status says live");
    ok(!/Live from the official sheet/.test(txt(document.getElementById("teamView"))), "team card has no second live line (the status lives at the bottom)");
    ok(run('championOf(DIVS.find(x=>x.div==="40 & Over").id).champ') === "Orthodox BB United", "a changed score flips the 40 & Over title");
    const bad = () => Promise.resolve({ ok: false, text: () => Promise.resolve("") });
    const f = boot("en", { fetch: bad });
    f.load(); f.run("syncNow()"); await settle();
    ok(f.run("SYNCSTATE.fail") === true && f.run("TOURN.games.length") === 167, "a failed sync keeps the saved games");
    ok(/unavailable/.test(txt(f.document.querySelector(".syncline"))), "status says live scores unavailable");

    /* Google blanks number-column headers when asked with headers=0: the site must never lose its scores to that */
    const blanked = GAMES.replace('"Score A","Score B"', '"",""');
    ok(blanked !== GAMES, "blank-header edit applied");
    const g = boot("en", { fetch: u => Promise.resolve({ ok: true, text: () => Promise.resolve(/Teams/.test(u) ? TEAMS : blanked) }), query: "?check" });
    g.load(); g.run("syncNow()"); await settle();
    ok(g.run('TOURN.byId["40-01"].sa') === 36 && g.run("SYNCSTATE.fail") === true, "a sheet missing its Score headers keeps the last good scores");
    const ck = txt(g.document.getElementById("sheetCheck"));
    ok(/missing Games: Score A, Games: Score B/.test(ck), "?check names the missing header columns: " + ck.slice(0, 80));
  }
  {
    ok(/headers=1/.test(rd("_redirects")) && !/headers=0/.test(rd("_redirects")), "_redirects asks Google for headers=1");
    ok(/gviz\/tq\?tqx=out:csv&headers=1&sheet=/.test(PAGE), "direct sheet read also uses headers=1");
  }

  /* 7. SNF 27 in Chicago: no 2026 logistics left in the page furniture */
  for (const lang of ["en", "sr-Latn", "sr-Cyrl"]) {
    const { document, load } = boot(lang); load();
    const furniture = ["header.hero", "#tab-gyms", "#tab-social", "#tab-shuttle", "footer", "#tab-finals h2"].map(q => txt(document.querySelector(q))).join(" | ");
    ok(!/Canton|Massillon|Kanton|Кантон|86th|86\.|6\/1[1-4]|1[1-4]\.6\.|St\. George Serbian/.test(furniture), "[" + lang + "] no 2026 venue/dates in the page: " + (furniture.match(/Canton|Massillon|Kanton|Кантон|86th|86\.|6\/1[1-4]/) || [""])[0]);
    ok(/27/.test(txt(document.querySelector("h1"))), "[" + lang + "] title says SNF 27");
    ok(/Chicago|Čikag|Чикаг/.test(txt(document.querySelector("header.hero"))), "[" + lang + "] header says Chicago");
    ok(/5701 N Redwood/.test(txt(document.getElementById("tab-social"))), "[" + lang + "] grounds at 5701 N Redwood Dr");
    ok(document.querySelector('#tab-shuttle a[href="https://snfchicago.com/lodging/"]') && txt(document.getElementById("routes")) === "", "[" + lang + "] shuttles point to snfchicago.com/lodging until routes are set");
  }

  /* 8. directions: the grounds navigate; courts without a 2027 gym show no dead button */
  {
    const { document, run, load } = boot("en"); load();
    run("window.__GO=[];go=function(q){window.__GO.push(q);};nav('GROUNDS');");
    ok(/5701 N Redwood Dr, Chicago/.test(run("window.__GO[0]||''")), "grounds directions go to the Cathedral");
    run('curDiv=DIVS[0].id;curView="sched";renderGames();');
    const chips = document.querySelectorAll("#games .chip");
    ok(chips.length > 0 && [...chips].every(c => !c.getAttribute("onclick")), "court chips have no directions until their gym is listed");
    ok(document.querySelectorAll("#locList .loc").length === 1, "Gyms tab lists only the grounds for now");
    ok(document.body.classList.contains("nogyms"), "gym-chip hints hidden on Brackets/Finals while no gyms are listed");
    const tv = txt(document.getElementById("teamView"));
    ok(!/saved schedule|official sheet/.test(tv) && !/gym chip/.test(tv), "team card: no source line, no gym-chip hint while no gyms are listed");
    run('LOCS.REC={name:"Test Rec Center",addr:"1 Test St, Chicago, IL",door:"Main door"};renderOurs();curView="bracket";curSide="champ";renderGames();');
    ok(/Tap a gym chip/.test(txt(document.getElementById("hrsocView"))), "gym-chip hint appears once a gym is listed");
    run("rerender()"); ok(!document.body.classList.contains("nogyms"), "gym-chip hints return once a gym is listed");
    ok(document.querySelectorAll('#teamView .chip[onclick*="REC"]').length > 0, "listed gym turns its court chips into direction buttons");
    ok(document.getElementById("practiceTag").hidden === false && /Practice mode/.test(txt(document.getElementById("practiceTag"))), "practice-mode tag shows while PRACTICE is on");
  }

  /* 9. follow a team: clubs come from the Teams tab */
  {
    const { document, run, load } = boot("en"); load();
    const opts = [...document.querySelectorAll("#teamPick option")].map(o => o.value);
    ok(opts.includes("St. Elijah Merrillville") && opts.includes("HRSOC Chicago"), "picker uses the Club column");
    ok(document.getElementById("teamPick").value === "HRSOC Chicago", "HRSOC Chicago followed by default");
    run('document.getElementById("teamPick").value="Plum Serbs";onTeamPick();');
    ok(run('localStorage.getItem("snfFollow")') === "Plum Serbs" && /Plum Serbs/.test(txt(document.getElementById("teamHead"))), "switching team persists and redraws");
  }

  /* 10. SNF Chicago look: countdown, hero video, footer, icons (from snfchicago.com) */
  {
    ok(/const COUNTDOWN_AT="2027-06-10T00:00:00-05:00"/.test(PAGE), "countdown targets midnight June 10 2027, Chicago time (same as snfchicago.com)");
    ok(/const TOURNEY_START="2027-06-09"/.test(PAGE) && /const TOURNEY_END="2027-06-14"/.test(PAGE), "auto-refresh window is the tournament week");
    const { document, run } = boot("en");
    const cd = () => txt(document.getElementById("cdown"));
    run('renderCountdown(Date.parse("2026-12-10T21:00:00-06:00"))');
    ok(/Tournament starts in/.test(cd()) && document.querySelectorAll("#cdown .cdcell").length === 4, "before: Days / Hours / Minutes / Seconds");
    ok(document.querySelector('#cdown [data-cd="d"]').textContent === "181", "Dec 10 2026, 9 PM → 181 days to go");
    run('renderCountdown(Date.parse("2027-06-09T22:58:30-05:00"))');
    ok(["d", "h", "m", "s"].map(k => document.querySelector('#cdown [data-cd="' + k + '"]').textContent).join(":") === "0:01:01:30", "the night before: 0 days 01:01:30");
    ok(/starts in 0 days/.test(document.getElementById("cdown").getAttribute("aria-label")), "countdown has a readable label for screen readers");
    run('renderCountdown(Date.parse("2027-06-11T15:00:00-05:00"))');
    ok(/SNF 2027 is on · Day 2 of 4/.test(cd()) && document.querySelector("#cdown .cta"), "June 11: live banner, Day 2 of 4, with a jump to live scores");
    ok(/goTab\('sched'\)/.test(document.querySelector("#cdown .cta").getAttribute("onclick")), "live banner button calls goTab('sched')");
    run("goTab('sched')");
    ok(document.getElementById("tabbtn-sched").classList.contains("on"), "the live-scores jump opens Brackets");
    run('renderCountdown(Date.parse("2027-06-13T23:59:00-05:00"))');
    ok(/Day 4 of 4/.test(cd()), "Sunday night is still Day 4");
    run('renderCountdown(Date.parse("2027-06-14T09:00:00-05:00"))');
    ok(/See you at SNF 2028/.test(cd()) && !document.querySelector("#cdown .cdcell"), "after the tournament: thank-you line, no numbers");
    const sr = boot("sr-Latn"); sr.run('renderCountdown(Date.parse("2026-12-10T21:00:00-06:00"))');
    ok(/Turnir počinje za/.test(txt(sr.document.getElementById("cdown"))) && /Dana/.test(txt(sr.document.getElementById("cdown"))), "[sr-Latn] countdown in Serbian");
    const cy = boot("sr-Cyrl"); cy.run('renderCountdown(Date.parse("2027-06-11T15:00:00-05:00"))');
    ok(/у току/.test(txt(cy.document.getElementById("cdown"))) && /2\. дан од 4/.test(txt(cy.document.getElementById("cdown"))), "[sr-Cyrl] live banner in Cyrillic");
    ok(/snfchicago\.com/.test(cy.run('toCyrillic(I18N.lodge_btn.sr)')) && /snflodge223@gmail\.com/.test(cy.run('toCyrillic(I18N.aw3.sr)')) && /Pee Wee B Girls/.test(cy.run('toCyrillic(I18N.r_balls_2.sr)')), "[sr-Cyrl] web addresses, emails and division names stay Latin");
    ok(/Српски народни савез/.test(cy.run('toCyrillic(I18N.hero_eyebrow.sr)')) && /Шема/.test(cy.run('toCyrillic(I18N.nav_brackets.sr)')), "[sr-Cyrl] federation name and bracket term");
    ok(/СНФ Чикаго/.test(txt(cy.document.querySelector("h1"))) && /10–13\. јун 2027/.test(txt(cy.document.querySelector(".topstrip"))), "[sr-Cyrl] title and dates in Cyrillic");

    /* hero video */
    const v = document.getElementById("heroVid");
    ok(v && v.hasAttribute("muted") && v.hasAttribute("playsinline") && v.getAttribute("poster") === "media/hero-poster.jpg", "hero video: muted, inline, poster photo");
    ok(fs.existsSync(path.join(DIR, "media/hero.mp4")) && fs.statSync(path.join(DIR, "media/hero.mp4")).size < 3e6, "hero video is self-hosted and under 3 MB");
    ok(!v.paused && /Pause video/.test(txt(document.getElementById("vidBtn"))), "video plays by default, with a Pause button");
    run("toggleVid()");
    ok(v.paused && /Play video/.test(txt(document.getElementById("vidBtn"))) && document.getElementById("vidBtn").getAttribute("aria-pressed") === "true", "Pause stops it and the button says Play video");
    run("toggleVid()");
    ok(!v.paused, "Play starts it again");
    ok(v.hasAttribute("autoplay") && v.getAttribute("preload") === "auto", "video set to autoplay as the page opens");
    const rm = boot("en", { reducedMotion: true });
    ok(!rm.document.getElementById("heroVid").paused, "plays by default for everyone, reduced-motion phones included");
    const blk = boot("en", { blockAutoplay: true }); await settle();
    const bv = blk.document.getElementById("heroVid");
    ok(bv.paused && /Play video/.test(txt(blk.document.getElementById("vidBtn"))), "autoplay blocked (iPhone Low Power Mode): shows Play video");
    blk.w.__gesture = true; blk.document.body.dispatchEvent(new blk.w.Event("touchend", { bubbles: true })); await settle();
    ok(!bv.paused && /Pause video/.test(txt(blk.document.getElementById("vidBtn"))), "…and starts on the first tap anywhere");
    const pz = boot("en"); pz.run("toggleVid()");
    pz.document.dispatchEvent(new pz.w.Event("visibilitychange")); pz.document.body.dispatchEvent(new pz.w.Event("click", { bubbles: true })); await settle();
    ok(pz.document.getElementById("heroVid").paused, "once paused it stays paused (returning to the app or tapping elsewhere doesn't restart it)");
    ok(/Pusti video|Pauziraj video/.test(txt(boot("sr-Latn").document.getElementById("vidBtn"))), "[sr-Latn] video button translated");
    /* reopening the app: the button must follow what the video is really doing */
    {
      const fr = boot("en"), fv = fr.document.getElementById("heroVid"), fb = () => txt(fr.document.getElementById("vidBtn"));
      const setHidden = h => Object.defineProperty(fr.document, "hidden", { configurable: true, get: () => h });
      Object.defineProperty(fv, "readyState", { configurable: true, get: () => 4 });
      setHidden(false);
      /* iPhone freeze: still "playing" (paused is false) but the picture hasn't moved since the app was closed */
      fv.__p = false; fr.run("VID.grace=0;VID.seen=0;vidUI()");
      ok(!fv.paused && /Play video/.test(fb()) && fr.document.getElementById("vidBtn").getAttribute("aria-pressed") === "true", "frozen video after reopening: button says Play video, not Pause");
      fr.run("toggleVid()");
      ok(!fv.paused && /Pause video/.test(fb()), "…and tapping it restarts the video instead of pausing it");
      fr.run("VID.t=vidEl().currentTime;VID.grace=0;VID.seen=0;VID.kicks=0;vidWatch()");
      ok(!fv.paused && /Pause video/.test(fb()) && fr.run("VID.kicks") === 1, "a frozen video on screen gets restarted by itself");
      fr.run("VID.grace=0;VID.seen=0;vidWatch();VID.grace=0;VID.seen=0;vidWatch()");
      ok(fv.paused && /Play video/.test(fb()), "if it still won't move, it is stopped so the button honestly says Play video");
      fr.run("VID.user=null;VID.kicks=0;playVid()");
      setHidden(true); fr.document.dispatchEvent(new fr.w.Event("visibilitychange"));
      ok(fv.paused, "closing the app pauses the video (no frozen 'playing' state left behind)");
      setHidden(false); fr.document.dispatchEvent(new fr.w.Event("visibilitychange")); await settle();
      ok(!fv.paused && /Pause video/.test(fb()), "reopening the app plays it again and the button says Pause video");
      fv.__p = false; fr.run("VID.grace=0;VID.seen=0");
      fr.w.dispatchEvent(new fr.w.Event("pageshow")); await settle();
      ok(!fv.paused && /Pause video/.test(fb()) && fr.run("VID.grace") > Date.now(), "restored from memory (pageshow): a frozen video is restarted");
      fr.run("toggleVid()"); setHidden(true); fr.document.dispatchEvent(new fr.w.Event("visibilitychange"));
      setHidden(false); fr.document.dispatchEvent(new fr.w.Event("visibilitychange")); fr.w.dispatchEvent(new fr.w.Event("pageshow")); fr.run("vidWatch()"); await settle();
      ok(fv.paused && /Play video/.test(fb()), "paused by the person: stays paused after reopening, button says Play video");
    }
    const sw = rd("sw.js");
    ok(/headers\.get\('range'\)/.test(sw) && !/'\.\/media\/hero\.mp4'/.test(sw), "service worker leaves the video alone (iPhone range requests)");
    ["media/hero-poster.jpg", "media/snf-logo-160.png", "fonts/oswald-latin.woff2", "fonts/oswald-cyrillic.woff2"].forEach(f => ok(sw.indexOf("'./" + f + "'") >= 0 && fs.existsSync(path.join(DIR, f)), "offline copy of " + f));

    /* look */
    ok(/<meta name="theme-color" content="#19254a">/.test(PAGE) && /--navy:#19254a/.test(PAGE) && /--red:#c1323b/.test(PAGE) && /--bg:#f5f2eb/.test(PAGE), "snfchicago.com colors: navy, red, paper");
    ok(!/Barlow/.test(PAGE) && /font-family:Oswald/.test(PAGE), "headings use Oswald (has Cyrillic) instead of Barlow");
    const m = JSON.parse(rd("site.webmanifest"));
    ok(m.theme_color === "#19254a" && m.background_color === "#f5f2eb", "home-screen colors match");
    const png = f => { const b = fs.readFileSync(path.join(DIR, f)); return b.readUInt32BE(16) + "x" + b.readUInt32BE(20); };
    ok(png("icon-192.png") === "192x192" && png("icon-512.png") === "512x512" && png("icon-maskable-512.png") === "512x512" && png("apple-touch-icon.png") === "180x180", "SNF Chicago 2027 logo icons at the right sizes");
    ok(document.querySelector(".brandbar img[src='media/snf-logo-160.png']") && document.querySelector(".topstrip .cstars"), "brand bar with the logo, top strip with the Chicago stars");
    ok(/One community/.test(txt(document.querySelector(".ticker"))), "red ticker");

    /* live-sheet status + Refresh: one line, the last thing on the page */
    const lines = document.querySelectorAll(".syncline");
    ok(lines.length === 1 && lines[0].closest("footer") && document.querySelector("footer .syncbtn"), "one live-sheet status line with Refresh, in the footer");
    const lastBlock = document.querySelector("footer").lastElementChild;
    ok(lastBlock.classList.contains("fsync") && !document.querySelector("#tab-ours .syncrow, #tab-sched .syncrow"), "status sits at the very bottom, not on Home or Brackets");

    /* footer + links to the official site */
    const links = [...document.querySelectorAll("footer a[href^='https://snfchicago.com/']")];
    ok(links.length >= 8 && links.every(a => a.target === "_blank" && /noopener/.test(a.rel)), "footer links to snfchicago.com pages, opening safely in a new tab (" + links.length + ")");
    ok(document.querySelector("footer a[href='mailto:snfchicago@hrsoc.org']"), "footer email snfchicago@hrsoc.org");
    ok(document.querySelector("#sponsor a[href='https://snfchicago.com/sponsorships/']") && /More than a basketball tournament/.test(txt(document.getElementById("welcome"))), "Home: welcome and Become a sponsor, from snfchicago.com");
    ok(document.querySelector('#tab-social a[href="https://snfchicago.com/weekend-schedule/"]'), "Picnic tab points to the weekend schedule page");
    const srw = boot("sr-Latn").document;
    ok(!/More than a|Help make|Become a sponsor|Weekend Schedule|Let’s stay/.test(txt(srw.getElementById("welcome")) + txt(srw.getElementById("sponsor")) + txt(srw.querySelector("footer"))), "[sr-Latn] welcome, sponsor and footer fully translated");
  }

  /* SNF Lodge History: all found lodges, in number order, under the sponsor card */
  {
    const { document, run } = boot("en");
    const card = document.getElementById("lodgeHistory");
    ok(card && card.previousElementSibling === document.getElementById("sponsor") && card.closest("#tab-ours"), "Lodge History card sits right under the sponsor card on Home");
    const nums = [...document.querySelectorAll("#lodgeList .lodge .pnum")].map(e => +e.textContent.replace("#", ""));
    ok(nums.length === 90 && nums.every((n, i) => !i || n > nums[i - 1]), "90 lodges, in lodge-number order (" + nums.join(",") + ")");
    ok([2, 4, 8, 19, 20, 57, 59, 66, 67, 68, 69, 76, 78, 85, 87, 91, 112, 113, 125, 138, 142, 163, 174, 179, 192, 211, 241, 248, 252].every(n => nums.includes(n)), "the 29 lodges added from the sheet are listed");
    ok([22, 29, 101, 116, 144, 176].every(n => nums.includes(n)), "the six sheet-confirmed lodges are listed");
    { const nm = n => { const li = [...document.querySelectorAll("#lodgeList .lodge")].find(l => l.querySelector(".pnum").textContent === "#" + n); return li ? txt(li) : ""; }; ok(/Djurdjevdanski Uranak/.test(nm(171)) && /St\. Nicholas/.test(nm(231)) && /Serbian Cultural Society “Lovchen”/.test(nm(57)) && /Svetozar Miletich/.test(nm(101)) && /Ostrog/.test(nm(144)), "new lodge names show (171, 231, 57, 101, 144)"); }
    ok([33, 100, 127, 175, 188, 230, 347].every(n => nums.filter(x => x === n).length === 1), "the seven lodges confirmed Dec 16 are listed, once each");
    { const li = n => txt([...document.querySelectorAll("#lodgeList .lodge")].find(l => l.querySelector(".pnum").textContent === "#" + n)); ok([2, 67, 163, 175, 188, 192, 248].every(n => /nearby Orthodox church: /.test(li(n)) && !/Parish tie not confirmed/.test(li(n))), "lodges with a non-Serbian church in town say so"); ok(/Buffalo, NY/.test(li(248)) && !/Buffalo, NY · St/.test(li(248)) && /Massillon, OH/.test(li(223)) && [22, 78].every(n => /528 N\. 4th Street, Steubenville/.test(li(n)) && !/could not be confirmed/.test(li(n))), "248 is in Buffalo, 223 in Massillon, Steubenville has its street address"); }
    ok(nums.filter(n => n === 16).length === 0, "no second lodge 16 added");
    ok(!document.querySelector("#lodgeList .lodge.unconf") && !/Parish tie not confirmed/.test(txt(card)), "no lodge carries the unconfirmed tag");
    { const li = n => txt([...document.querySelectorAll("#lodgeList .lodge")].find(l => l.querySelector(".pnum").textContent === "#" + n));
      ok(/St\. Nicholas.* · Indianapolis, IN/.test(li(20)) && /7855 Marsh Road/.test(li(20)) && /St\. Elijah.* · Aliquippa/.test(li(252)) && /St\. Michael.* · Hibbing/.test(li(242)) && /St\. Sava.* · Phoenix/.test(li(241)) && /Holy Trinity.* · Youngstown/.test(li(138)), "lodges 20, 138, 241, 242 and 252 show their church");
      ok(/320 Munson Avenue, McKees Rocks/.test(li(2)) && /3335 Grove Avenue, Lorain/.test(li(66)) && /Ravanica/.test(li(113)) && /Douglas had its own Serbian church/.test(li(57)), "lodges 2, 57, 66 and 113, confirmed Dec 29, show their church");
      ok(/5830 Glenview Avenue, Cincinnati/.test(li(101)) && /543 Sixth Street SW, Chisholm/.test(li(116)) && /Desert Serbs/.test(li(179)) && /Elkins Park/.test(li(59)) && !nums.includes(14), "101 and 116 have a street address, 179 its IRS name, Philadelphia is lodge 59"); }
    ok([86, 124, 195].every(n => nums.includes(n)), "the cathedral's lodges 086, 124 and 195 are listed");
    ok([36, 52].every(n => nums.includes(n)), "lodges 36 Butte and 52 Lackawanna are listed");
    ok([64, 74, 88, 129, 137, 141, 151, 166, 237, 242].every(n => nums.includes(n)), "the ten lodges added Dec 29 are listed");
    ok([1, 15, 25, 75, 79, 95, 108, 109, 118, 208, 210].every(n => nums.includes(n)), "the eleven older sheet lodges are listed");
    { const li = n => txt([...document.querySelectorAll("#lodgeList .lodge")].find(l => l.querySelector(".pnum").textContent === "#" + n));
      ok([15, 108].every(n => /Cathedral · Parma, OH/.test(li(n))) && /Church · Broadview Heights, OH/.test(li(79)), "Cleveland's two St. Sava parishes are kept apart"); }
    ok([...document.querySelectorAll("#lodgeList .lodge")].filter(li => li.querySelector(".pnum").textContent !== "#57").every(li => { const b = li.querySelector(".laddr"); return b && b.textContent.trim().length > 10; }), "every lodge but 57 (its Alaska church burned down in 1937) shows a church address");
    ok(/nearest Serbian church/.test(txt(card)) && /See all 90 lodges/.test(txt(card)), "intro and lodge count");
    const hrs = [...document.querySelectorAll("#lodgeList .lodge")].find(li => /#195/.test(txt(li)));
    ok(hrs && /Holy Resurrection Serbian Orthodox Cathedral/.test(txt(hrs)) && /5701 N\. Redwood Drive, Chicago, IL 60631/.test(txt(hrs)), "Lodge 195: Holy Resurrection, 5701 N. Redwood Drive");
    ok(document.querySelector('footer a[href="#lodgeHistory"]'), "footer links to SNF Lodge History");
    run("showTab('sched',document.querySelectorAll('.tabs button')[1]);openLodges()");
    ok(document.getElementById("tab-ours").classList.contains("on") && !document.getElementById("lodgeMore").open, "footer link opens Home with the lodge list still closed");
    ok(!document.getElementById("lodgeMore").hasAttribute("open"), "lodge list loads closed");
    { const hs = document.getElementById("snfHistory"); ok(hs && hs.parentNode.id === "lodgeHistory" && hs.compareDocumentPosition(document.getElementById("lodgeMore")) & 4, "SNF history sits at the top of the card, above the lodge list"); ok(/1901/.test(txt(hs)) && /Pupin/.test(txt(hs)) && /Sloga, Sloboda and Svesna Srbadija/.test(txt(hs)) && /1906/.test(txt(hs)), "SNF history names its founding, the 1929 merger and the Srbobran"); }
    const sr = boot("sr-Latn").document, cy = boot("sr-Cyrl").document;
    ok(/Istorija SNF loža/.test(txt(sr.getElementById("lodgeHistory"))) && /Kratka istorija SNF-a/.test(txt(sr.getElementById("snfHistory"))) && /Svesnom Srbadijom/.test(txt(sr.getElementById("snfHistory"))) && /Saborni hram Vaskrsenja Hristovog/.test(txt(sr.getElementById("lodgeList"))) && !/Hosted the|One of the/.test(txt(sr.getElementById("lodgeList"))), "[sr-Latn] lodge history translated");
    ok(/Историја (SNF|СНФ) ложа/.test(txt(cy.getElementById("lodgeHistory"))) && /Пупин/.test(txt(cy.getElementById("snfHistory"))) && /5701 N\. Redwood Drive/.test(txt(cy.getElementById("lodgeList"))), "[sr-Cyrl] lodge history in Cyrillic, addresses kept in Latin");
    { const n52 = d => txt([...d.querySelectorAll("#lodgeList .lodge")].find(li => /#52/.test(txt(li))) || d.body); ok(/St\. Stevan & Balkan/.test(n52(document)) && /Sveti Stevan i Balkan/.test(n52(sr)) && /Свети Стеван и Балкан/.test(n52(cy)) && !/Baklan|Blakan/.test(n52(document) + n52(sr)), "Lodge 52 named St. Stevan & Balkan / Sveti Stevan i Balkan / Свети Стеван и Балкан"); }
  }

  /* share button next to the language flags */
  {
    const { w, document, run, sb } = boot("en");
    sb.setTimeout = () => 0; sb.clearTimeout = () => {};   /* keep the "Link copied" note on screen */
    const b = document.getElementById("shareBtn");
    ok(b && b.previousElementSibling === document.getElementById("langPick") && b.getAttribute("aria-label") === "Share this app", "share button sits next to the language flags, named");
    let shared = null;
    w.navigator.share = o => { shared = o; return Promise.resolve(); };
    run("shareApp()");
    ok(shared && shared.url === "https://snf2027.netlify.app/" && /SNF Chicago 2027/.test(shared.title), "phones: opens the share sheet with the site link");
    delete w.navigator.share;
    let copied = null;
    Object.defineProperty(w.navigator, "clipboard", { configurable: true, value: { writeText: u => { copied = u; return Promise.resolve(); } } });
    run("shareApp()"); await settle();
    ok(copied === "https://snf2027.netlify.app/" && /Link copied/.test(txt(document.getElementById("shareToast"))), "desktop: copies the link and says so");
    const sr = boot("sr-Latn").document;
    ok(sr.getElementById("shareBtn").getAttribute("aria-label") === "Podelite aplikaciju", "[sr-Latn] share button label translated");
  }

  /* 11. snfchicago.com links open in an in-app pop-up with a Close button */
  {
    const { w, document, run } = boot("en");
    const popLinks = [...document.querySelectorAll('a[href^="https://snfchicago.com/"]:not(#webPopOut)')];
    ok(popLinks.length === 11 && popLinks.every(a => a.hasAttribute("data-pop") && a.target === "_blank"), "all 11 snfchicago.com links open in the pop-up (a new tab stays as the fallback)");
    let seen = null; w.addEventListener("click", e => { seen = e.defaultPrevented; e.preventDefault(); });
    const pop = document.getElementById("webPop"), fr = document.getElementById("webPopFrame");
    ok(pop.hidden && pop.getAttribute("role") === "dialog" && pop.getAttribute("aria-modal") === "true", "pop-up starts closed and is a modal dialog");
    document.querySelector('footer a[href="https://snfchicago.com/weekend-schedule/"]').dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }));
    ok(seen === true && !pop.hidden, "tapping Weekend Schedule opens the pop-up instead of leaving the app");
    ok(fr.getAttribute("src") === "https://snfchicago.com/weekend-schedule/" && txt(document.getElementById("webPopTitle")) === "Weekend Schedule", "the pop-up shows that page, with its name on top");
    ok(document.getElementById("webPopOut").href === "https://snfchicago.com/weekend-schedule/" && document.getElementById("webPopOut").target === "_blank", "Open in browser points at the same page");
    ok(document.documentElement.classList.contains("noscroll") && document.querySelector("main").hasAttribute("inert") && !pop.hasAttribute("inert"), "the guide behind is locked and inert while it is open");
    ok(document.getElementById("heroVid").paused, "hero video rests while the pop-up is open");
    ok(run("history.state && history.state.snfWeb") === 1, "opening adds a Back step, so the phone's Back button closes it");
    document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    ok(pop.hidden && !document.getElementById("webPopFrame").getAttribute("src") && document.getElementById("webPopFrame") !== fr && !document.documentElement.classList.contains("noscroll") && !document.querySelector("main").hasAttribute("inert"), "Esc closes it and unlocks the guide");
    ok(!document.getElementById("heroVid").paused, "the video picks up again after closing");
    run('openWeb("https://snfchicago.com/lodging/","Lodging")'); run("closeWeb()");
    ok(pop.hidden, "the Close button closes it");
    run('openWeb("https://snfchicago.com/history/","History")');
    w.dispatchEvent(new w.PopStateEvent("popstate", { state: null }));
    ok(pop.hidden, "the phone's Back button closes it");
    seen = null;
    document.querySelector('#sponsor a[data-pop]').dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
    ok(seen === false && pop.hidden, "ctrl/cmd-click still opens a real new tab");
    document.querySelector('#sponsor a[data-pop]').dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }));
    ok(!pop.hidden && txt(document.getElementById("webPopTitle")) === "Become a sponsor", "page buttons (Become a sponsor) open it too, arrow dropped from the name");
    run("closeWeb()");
    ok(document.querySelector('footer a[href="mailto:snfchicago@hrsoc.org"]') && !document.querySelector('a[href^="mailto:"][data-pop]'), "the email link still opens the mail app");
    const s = boot("sr-Latn"); s.w.addEventListener("click", e => e.preventDefault());
    s.document.querySelector('footer a[href="https://snfchicago.com/lodging/"]').dispatchEvent(new s.w.MouseEvent("click", { bubbles: true, cancelable: true }));
    ok(txt(s.document.getElementById("webPopTitle")) === "Smeštaj" && /Otvori u pregledaču/.test(txt(s.document.getElementById("webPopOut"))) && /Zatvori/.test(txt(s.document.getElementById("webPopClose"))), "[sr-Latn] pop-up in Serbian");
    const c = boot("sr-Cyrl"); c.run('openWeb("https://snfchicago.com/","snfchicago.com")');
    ok(/Затвори/.test(txt(c.document.getElementById("webPopClose"))), "[sr-Cyrl] pop-up in Cyrillic");
    const o = boot("en"); Object.defineProperty(o.w.navigator, "onLine", { configurable: true, get: () => false });
    o.run('openWeb("https://snfchicago.com/contact/","Contact Us")');
    ok(!o.document.getElementById("webPopFrame").getAttribute("src") && /offline/.test(txt(o.document.getElementById("webPopLoad"))), "offline: says the page needs internet instead of showing a broken frame");
  }

  /* 12. QR code → /install → "Get the app" sheet with the right steps for each phone */
  {
    const UA = {
      iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
      iphoneChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0 Mobile/15E148 Safari/604.1",
      insta: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 380.0.0",
      android: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Mobile Safari/537.36",
      desktop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Safari/537.36"
    };
    ok(/^\/install\s+\/\?install\s+302$/m.test(rd("_redirects")), "snf2027.netlify.app/install (the QR code) redirects to the install sheet");
    const plain = boot("en");
    ok(plain.document.getElementById("instPop").hidden, "a normal visit does not show the install sheet");
    ok(plain.document.querySelector("footer .getapp"), "footer has a Get the app button for everyone else");
    plain.run("openInstall()");
    ok(!plain.document.getElementById("instPop").hidden && plain.document.querySelector("main").hasAttribute("inert"), "Get the app opens the sheet over a locked page");
    plain.document.dispatchEvent(new plain.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    ok(plain.document.getElementById("instPop").hidden && !plain.document.querySelector("main").hasAttribute("inert"), "Esc closes it");

    const ip = boot("en", { query: "?install", ua: UA.iphone });
    const ipb = txt(ip.document.getElementById("instBody"));
    ok(!ip.document.getElementById("instPop").hidden && ip.w.location.search === "", "QR visit opens the sheet and cleans the address back to / (so the home-screen icon saves the plain guide)");
    ok(/Add to Home Screen/.test(ipb) && /Open as Web App/.test(ipb) && /iOS 26/.test(ipb) && ip.document.querySelectorAll("#instBody .inststeps li").length === 3, "iPhone Safari: Share → Add to Home Screen → Add, with the iOS 26 ••• step");
    const ic = boot("en", { query: "?install", ua: UA.iphoneChrome });
    ok(/address bar/.test(txt(ic.document.getElementById("instBody"))) && /Add to Home Screen/.test(txt(ic.document.getElementById("instBody"))), "iPhone Chrome: Share in the address bar → Add to Home Screen");
    const ig = boot("en", { query: "?install", ua: UA.insta });
    ok(/inside another app/.test(txt(ig.document.getElementById("instBody"))) && /Open in Safari/.test(txt(ig.document.getElementById("instBody"))) && ig.document.querySelector("#instBody button"), "scanned inside Instagram etc.: open in Safari first, with Copy link");
    const an = boot("en", { query: "?install", ua: UA.android });
    ok(/Install app/.test(txt(an.document.getElementById("instBody"))) && !an.document.getElementById("instGo"), "Android before Chrome offers the prompt: ⋮ → Install app steps");
    let prompted = false; const ev = new an.w.Event("beforeinstallprompt", { cancelable: true });
    ev.prompt = () => { prompted = true; }; ev.userChoice = Promise.resolve({ outcome: "accepted" });
    an.w.dispatchEvent(ev);
    ok(ev.defaultPrevented && an.document.getElementById("instGo") && /Install SNF 27/.test(txt(an.document.getElementById("instGo"))), "once Chrome offers it: one big Install SNF 27 button");
    an.run("doInstall()"); await settle();
    ok(prompted && /Installed!/.test(txt(an.document.getElementById("instBody"))) && /Done/.test(txt(an.document.getElementById("instLater"))), "tapping it opens Chrome's install prompt; accepted → Installed!");
    const dk = boot("en", { query: "?install", ua: UA.desktop });
    ok(/Install SNF 27/.test(txt(dk.document.getElementById("instBody"))) && /Add to Dock/.test(txt(dk.document.getElementById("instBody"))), "computer: install icon / Add to Dock steps");
    ok(dk.document.querySelector('#instBody img.instqr[src="media/qr-install.png"]') && fs.existsSync(path.join(DIR, "media/qr-install.png")), "computer: shows the QR code to scan with a phone");
    const sa = boot("en", { query: "?install", standalone: true });
    ok(sa.document.getElementById("instPop").hidden && sa.document.documentElement.classList.contains("standalone"), "already installed (opened from the home screen): no sheet, no Get the app button");
    const sr = boot("sr-Latn", { query: "?install", ua: UA.iphone });
    ok(/Preuzmite SNF 27 aplikaciju/.test(txt(sr.document.getElementById("instTitle"))) && /Dodaj na početni ekran/.test(txt(sr.document.getElementById("instBody"))) && /Ne sada/.test(txt(sr.document.getElementById("instLater"))), "[sr-Latn] sheet in Serbian");
    sr.run("setLang('sr-Cyrl')");
    ok(/Додај на почетни екран/.test(txt(sr.document.getElementById("instBody"))) && sr.document.querySelector('.instlang button[data-lang="sr-Cyrl"]').classList.contains("on"), "[sr-Cyrl] language buttons on the sheet switch it to Cyrillic");
    sr.run("setLang('en')");
    ok(/Add to Home Screen/.test(txt(sr.document.getElementById("instBody"))), "…and back to English");
  }

  console.log("\n" + (fail ? "❌ " : "✅ ") + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})();
