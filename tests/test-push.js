#!/usr/bin/env node
/* SNF 2027 push notification tests: what changes trigger a notification, who
   gets it, and the wording in all three languages.  Run: node tests/test-push.js
   Pure logic only (netlify/push-lib/notify.mjs): no network, no Netlify.      */
const fs = require("fs"), path = require("path");
const DIR = path.join(__dirname, "..");
const rd = f => fs.readFileSync(path.join(DIR, f), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ❌ " + m); } };

(async () => {
  const N = await import(path.join(DIR, "netlify/push-lib/notify.mjs"));
  const GAMES = rd("data/games.csv"), TEAMS = rd("data/teams.csv"), PAGE = rd("index.html");
  const E = require(path.join(DIR, "engine.js"));

  /* 1. settings match the page */
  ok(PAGE.indexOf('const SHEET_ID="' + N.SHEET_ID + '"') >= 0, "push SHEET_ID matches index.html");
  ok(rd("_redirects").indexOf(N.SHEET_ID) >= 0, "push SHEET_ID matches _redirects");
  ok(PAGE.indexOf('const TOURNEY_START="' + N.TOURNEY_START + '"') >= 0 && PAGE.indexOf('const TOURNEY_END="' + N.TOURNEY_END + '"') >= 0, "push tournament dates match index.html");

  /* helper: the saved sheet with some cells changed */
  const rows = E.csvRows(GAMES), head = rows[0];
  const col = n => head.indexOf(n);
  const csv = rs => rs.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(",")).join("\n");
  const edit = (fn) => { const rs = rows.map(r => r.slice()); fn(rs); return csv(rs); };
  const snap = g => N.snapshot(N.buildTournament(g, TEAMS));
  const byId = (rs, id) => rs.find(r => r[0] === id);

  const full = snap(GAMES);
  ok(Object.keys(full.games).length === 167, "snapshot keeps all 167 games");

  /* 2. first check and pasted-in schedules send nothing */
  let d = N.diff(null, full);
  ok(d.events.length === 0 && d.bulk === "first check", "first check sets the baseline only");
  const blank = snap(edit(rs => rs.slice(1).forEach(r => { r[col("Score A")] = ""; r[col("Score B")] = ""; r[col("Winner (no score)")] = ""; })));
  d = N.diff(blank, full);
  ok(d.events.length === 0 && /too many/.test(d.bulk), "a whole tournament of scores at once is treated as a bulk load");

  /* 3. one score entered */
  const unplay = (rs, ids) => ids.forEach(id => { const r = byId(rs, id); r[col("Score A")] = ""; r[col("Score B")] = ""; r[col("Winner (no score)")] = ""; });
  const before = snap(edit(rs => unplay(rs, ["40-01", "40-09"])));
  const after = snap(edit(rs => unplay(rs, ["40-09"])));
  d = N.diff(before, after);
  const res = d.events.filter(e => e.kind === "result");
  ok(res.length === 1 && res[0].id === "40-01", "entering 40-01's score makes one result event");
  const ev = res[0];
  ok(ev.w === "HRSOC Athletics" && ev.l === "Tesla Cleveland" && ev.ws === 43 && ev.ls === 36, "winner, loser and score are right (HRSOC Athletics 43, Tesla Cleveland 36)");
  ok(ev.keys.indexOf("40 & Over|HRSOC Athletics") >= 0 && ev.keys.indexOf("40 & Over|Tesla Cleveland") >= 0, "both teams' followers are targeted");
  ok(ev.next["HRSOC Athletics"] && ev.next["HRSOC Athletics"].id === "40-09", "winner's next game is 40-09");

  /* 4. who gets it */
  const fan = { follows: ["40 & Over|HRSOC Athletics"], topics: { results: true, sched: true, news: true }, lang: "en" };
  let m = N.messagesFor(fan, d.events);
  ok(m.length >= 1 && /Final · 40 & Over/.test(m[0].title), "a follower gets 'Final · 40 & Over'");
  ok(/HRSOC Athletics 43, Tesla Cleveland 36/.test(m[0].body), "English body: HRSOC Athletics 43, Tesla Cleveland 36");
  ok(/Next for HRSOC Athletics: /.test(m[0].body), "English body includes the next game");
  ok(!m.some(x => x.kind === "matchup" && x.tag === "g-40-09"), "the next game isn't repeated as a separate notification");
  ok(N.messagesFor({ follows: ["Jr Boys|HRSOC Chicago"], lang: "en" }, d.events).length === 0, "someone following other teams gets nothing");
  ok(N.messagesFor(Object.assign({}, fan, { topics: { results: false, sched: true, news: true } }), d.events).filter(x => x.kind === "result").length === 0, "results switched off: no result notification");
  ok(N.messagesFor({ follows: ["Jr Boys|40 & Over"], lang: "en" }, d.events).length === 0, "a follow key from another division doesn't match");

  /* 5. Serbian */
  const sr = N.messagesFor(Object.assign({}, fan, { lang: "sr-Latn" }), d.events)[0];
  ok(/Konačan rezultat · 40 & Over/.test(sr.title), "Serbian Latin title: Konačan rezultat");
  ok(/HRSOC Athletics – Tesla Cleveland 43:36/.test(sr.body), "Serbian score style: HRSOC Athletics – Tesla Cleveland 43:36");
  ok(/Sledeća utakmica \(HRSOC Athletics\): (PET|SUB|NED) \d\d:\d\d/.test(sr.body), "Serbian next game with Serbian day and 24-hour time: " + sr.body.split("\n")[1]);
  const cy = N.messagesFor(Object.assign({}, fan, { lang: "sr-Cyrl" }), d.events)[0];
  ok(/Коначан резултат · 40 & Over/.test(cy.title), "Cyrillic title, division name stays Latin");
  ok(/HRSOC Athletics – Tesla Cleveland 43:36/.test(cy.body), "Cyrillic keeps team names in Latin");
  ok(/Следећа утакмица \(HRSOC Athletics\): (ПЕТ|СУБ|НЕД)/.test(cy.body), "Cyrillic day names");
  ok(!/[A-Za-z]{3,}/.test(cy.title.replace(/40 & Over|HRSOC|Athletics/g, "")), "no Latin words left in the Cyrillic wording");

  /* 6. corrections, championships, no-score wins */
  const corr = snap(edit(rs => { const r = byId(rs, "40-01"); r[col("Score B")] = "44"; }));
  d = N.diff(full, corr);
  ok(d.events.length >= 1 && d.events[0].corrected, "changing a posted score is a correction");
  ok(/Score corrected/.test(N.eventMessage(d.events[0], "en", []).title), "correction says 'Score corrected'");
  const champ = Object.values(full.games).find(g => g.stage === "championship" && g.sa != null);
  const champId = Object.keys(full.games).find(id => full.games[id] === champ);
  d = N.diff(snap(edit(rs => { const r = byId(rs, champId); r[col("Score A")] = ""; r[col("Score B")] = ""; })), full);
  const ce = d.events.find(e => e.id === champId);
  ok(ce && /🏆 .* champions: /.test(N.eventMessage(ce, "en", []).title), "a championship final says 'champions' (" + champId + ")");
  ok(ce && /🏆 Šampion · /.test(N.eventMessage(ce, "sr-Latn", []).title), "Serbian: Šampion");
  const ns = Object.keys(full.games).find(id => full.games[id].st === "final-no-score");
  d = N.diff(snap(edit(rs => { byId(rs, ns)[col("Winner (no score)")] = ""; })), full);
  const nse = d.events.find(e => e.id === ns);
  ok(nse && nse.noScore && /\(no score posted\)/.test(N.eventMessage(nse, "en", []).body), "a win with no score says so");
  ok(nse && /pobeda ekipe .* \(rezultat nije objavljen\)/.test(N.eventMessage(nse, "sr-Latn", []).body), "Serbian no-score wording");

  /* 7. schedule changes */
  const unplayed = Object.keys(full.games).find(id => full.games[id].st === "scheduled" && full.games[id].a && full.games[id].b);
  if (unplayed) {
    const g = full.games[unplayed];
    d = N.diff(full, snap(edit(rs => { byId(rs, unplayed)[col("Time")] = "9:15 PM"; })));
    const se = d.events.find(e => e.kind === "sched");
    ok(se && se.id === unplayed, "moving an unplayed game's time is a schedule change");
    const sm = N.messagesFor({ follows: [g.div + "|" + g.a], lang: "en" }, d.events)[0];
    ok(sm && /Schedule change/.test(sm.title) && /now .*9:15 PM.*\(was /.test(sm.body), "schedule change says now and was");
    ok(N.messagesFor({ follows: [g.div + "|" + g.a], topics: { sched: false }, lang: "en" }, d.events).length === 0, "schedule topic off: nothing");
    const ss = N.messagesFor({ follows: [g.div + "|" + g.a], lang: "sr-Latn" }, d.events)[0];
    ok(ss && /Izmena rasporeda/.test(ss.title) && /sada .*21:15.*\(ranije /.test(ss.body), "Serbian schedule change with 24-hour time");
  } else ok(true);

  /* 8. announcements */
  const news = { kind: "news", at: 1, title: { en: "Opening ceremony", sr: "Svečano otvaranje" }, body: { en: "Starts at 6 PM in the gym.", sr: "Počinje u 18 časova u sali." } };
  ok(N.messagesFor({ follows: [], lang: "en" }, [news])[0].title === "Opening ceremony", "announcements reach people with no teams picked");
  ok(N.messagesFor({ follows: [], lang: "sr-Cyrl" }, [news])[0].title === "Свечано отварање", "announcement in Cyrillic");
  ok(N.messagesFor({ follows: [], topics: { news: false }, lang: "en" }, [news]).length === 0, "announcements switched off: nothing");

  /* 9. many results at once become one summary */
  const many = snap(edit(rs => ["40-01", "40-02", "40-03", "40-04", "40-05"].forEach(id => { const r = byId(rs, id); r[col("Score A")] = ""; r[col("Score B")] = ""; })));
  d = N.diff(many, full);
  const big = { follows: ["40 & Over|HRSOC Athletics", "40 & Over|Hamilton Eagles 1", "40 & Over|Orthodox BB United", "40 & Over|Pittsburgh Serbs", "40 & Over|Slivoliers"], lang: "en" };
  m = N.messagesFor(big, d.events);
  ok(m.length === 1 && /5 updates for your teams/.test(m[0].title), "five results at once for one phone: one summary notification");

  /* 10. what phones may send */
  ok(N.cleanSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "BAbc_-1", auth: "xyz" } }), "Chrome/Android push address accepted");
  ok(N.cleanSubscription({ endpoint: "https://web.push.apple.com/QAbc", keys: { p256dh: "BAbc", auth: "xyz" } }), "iPhone push address accepted");
  ok(!N.cleanSubscription({ endpoint: "https://evil.example.com/x", keys: { p256dh: "B", auth: "x" } }), "other addresses refused");
  ok(!N.cleanSubscription({ endpoint: "http://fcm.googleapis.com/x", keys: { p256dh: "B", auth: "x" } }), "plain http refused");
  const p = N.cleanPrefs({ follows: ["A|B", "bad", 5, "A|B"], topics: { sched: false }, lang: "xx" });
  ok(p.follows.length === 1 && p.topics.sched === false && p.topics.results === true && p.lang === "en", "preferences are cleaned");
  ok(N.shouldCheck(Date.parse("2027-06-11T18:03:00Z")) && !N.shouldCheck(Date.parse("2027-03-01T18:03:00Z")) && N.shouldCheck(Date.parse("2027-03-01T18:10:00Z")), "every minute during the tournament, every 10 minutes otherwise");

  /* 11. the test message */
  ok(/following 2 teams/.test(N.testMessage({ follows: ["a|b", "c|d"], lang: "en" }).body), "test notification counts teams");
  ok(/Broj praćenih ekipa: 2/.test(N.testMessage({ follows: ["a|b", "c|d"], lang: "sr-Latn" }).body), "Serbian test notification");

  console.log((fail ? "❌ " : "✅ ") + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("❌ crashed: " + (e && e.stack || e)); process.exit(1); });
