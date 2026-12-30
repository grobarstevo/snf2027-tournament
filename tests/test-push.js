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

  /* 5. Serbian wording (kept for later use); game alerts go out in English for everyone (Dec 30) */
  const enOnly = N.messagesFor(Object.assign({}, fan, { lang: "sr-Latn" }), d.events)[0];
  ok(/^🏀 Final · 40 & Over/.test(enOnly.title) && N.messagesFor(Object.assign({}, fan, { lang: "sr-Cyrl" }), d.events)[0].title === enOnly.title, "final score alerts are in English on every phone");
  const resEv = d.events.find(e => e.kind === "result");
  const sr = N.eventMessage(resEv, "sr-Latn", ["HRSOC Athletics"]);
  ok(/Konačan rezultat · 40 & Over/.test(sr.title), "Serbian Latin title: Konačan rezultat");
  ok(/HRSOC Athletics – Tesla Cleveland 43:36/.test(sr.body), "Serbian score style: HRSOC Athletics – Tesla Cleveland 43:36");
  ok(/Sledeća utakmica \(HRSOC Athletics\): (PET|SUB|NED) \d\d:\d\d/.test(sr.body), "Serbian next game with Serbian day and 24-hour time: " + sr.body.split("\n")[1]);
  const cy = N.eventMessage(resEv, "sr-Cyrl", ["HRSOC Athletics"]);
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
    const ss = N.eventMessage(d.events.find(e => e.kind === "sched"), "sr-Latn", [g.a]);
    ok(ss && /Izmena rasporeda/.test(ss.title) && /sada .*21:15.*\(ranije /.test(ss.body), "Serbian schedule change with 24-hour time");
  } else ok(true);

  /* 8. announcements */
  const news = { kind: "news", at: 1, title: { en: "Opening ceremony", sr: "Svečano otvaranje" }, body: { en: "Starts at 6 PM in the gym.", sr: "Počinje u 18 časova u sali." } };
  ok(N.messagesFor({ follows: [], lang: "en" }, [news])[0].title === "Opening ceremony", "announcements reach people with no teams picked");
  const nb = N.messagesFor({ follows: [], lang: "sr-Cyrl" }, [news])[0];
  ok(nb.title === "Opening ceremony" && nb.body === "Starts at 6 PM in the gym.\n\nSvečano otvaranje\nPočinje u 18 časova u sali." && nb.url === "/?from=push&note=1", "announcements: English, then Serbian in Latin letters, on every phone");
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

  /* 12. reminders an hour before, finals for everyone, gatherings: Days, Places and Events tabs */
  const DAYS = '"Day","Date"\n"Thu","6/10/2027"\n"Fri","6/11/2027"\n"Sat","6/12/2027"';
  const PLACES = '"Code","Name","Address","Entrance","Name (Serbian)","Entrance (Serbian)"\n' +
    '"WHS","Test High School","100 Test Ave, Chicago, IL 60631","Door 8","",""\n' +
    '"BOY","Test Boys Club","200 Test St, Chicago, IL 60631","","",""\n' +
    '"MIDDLE","Test Middle School","300 Test Rd, Chicago, IL 60631","Gym doors","","Vrata sale"\n' +
    '"EAST","Test East Gym","TBD","","",""';
  const EVENTS = '"Date","Start","End","Event (English)","Event (Serbian)","Place","Details (English)","Details (Serbian)","Shuttle (English)","Shuttle (Serbian)"\n' +
    '"6/10/2027","7:00 PM","11:00 PM","Welcome party","Večer dobrodošlice","GROUNDS","Music and food for all teams","Muzika i hrana za sve ekipe","Shuttles leave the hotels at 6:30 PM","Prevoz polazi od hotela u 18:30"\n' +
    '"6/11/2027","6:00 PM","12:00 AM","Friday night entertainment","Petak uveče: zabava","GROUNDS","","","",""\n' +
    '"6/12/2027","TBD","","Closing ceremony","","GROUNDS","","","",""';
  const info = N.parseInfo(DAYS, PLACES, EVENTS);
  ok(info.days.FRI === "2027-06-11" && info.days.SAT === "2027-06-12", "Days tab: dates read");
  ok(info.places.WHS && info.places.WHS.addr === "100 Test Ave, Chicago, IL 60631" && info.places.GROUNDS, "Places tab read, cathedral grounds built in");
  ok(!info.places.EAST && info.problems.some(x => x.tab === "Places" && /EAST/.test(x.message)), "a place with 'TBD' for its address is held back and listed");
  ok(info.events.length === 2 && info.problems.some(x => x.tab === "Events" && /Closing ceremony: missing Start/.test(x.message)), "an event with no real start time is held back and listed");
  ok(N.parseInfo(GAMES, GAMES, GAMES).tabs.days === false && Object.keys(N.parseInfo(GAMES, "", "").days).length === 0, "a missing tab (Google answers with the first tab) is ignored");
  ok(N.chicagoMs("2027-06-12", 13 * 60) === Date.parse("2027-06-12T18:00:00Z"), "1:00 PM in Chicago in June is 18:00 UTC");
  ok(N.chicagoMs("2027-01-12", 13 * 60) === Date.parse("2027-01-12T19:00:00Z"), "and 19:00 UTC in winter");
  ok(N.parseTime("1 PM") === 780 && N.parseTime("13:00") === 780 && N.parseTime("TBD") === -1 && N.parseDate("June 12, 2027") === "2027-06-12" && N.parseDate("2027-02-30") === "", "times and dates read, nonsense refused");

  /* Saturday's 1:00 PM finals and 2:00 PM finals, not played yet */
  const satFin = ["40-10", "40-11", "JB-19", "JG-07", "IB-15", "PA-21", "PGA-07", "PB-16", "PB-15", "WO-07", "JB-18", "PA-22", "IG-07", "IB-16", "PGB-07", "SM-39", "SM-40"];
  const live = snap(edit(rs => unplay(rs, satFin)));
  const at1 = Date.parse("2027-06-12T17:05:00Z");   /* 12:05 PM in Chicago */
  let r = N.dueReminders(live, info, at1, {});
  const remIds = r.events.filter(e => e.kind === "remind").map(e => e.id).sort();
  ok(JSON.stringify(remIds) === JSON.stringify(["IB-15", "PA-21", "PB-16", "PGA-07"]), "at 12:05 PM: reminders for the four 1:00 PM finals (" + remIds + ")");
  ok(N.dueReminders(live, info, at1, Object.fromEntries(r.events.map(e => [e.key, 1]))).events.length === 0, "a reminder already sent isn't sent again");
  ok(N.dueReminders(live, info, Date.parse("2027-06-12T17:31:00Z"), {}).events.every(e => e.start !== 780), "after 12:30 it's too late for a 1:00 PM reminder");

  /* a fan of one team: the team's reminder with gym, court and address; the other finals in one alert */
  const pwFan = { follows: ["Pee Wee A|HRSOC Athletics – Blue"], lang: "en" };
  let ms = N.messagesFor(pwFan, r.events);
  const rem = ms.find(x => x.kind === "remind"), fin = ms.find(x => x.kind === "finals");
  ok(rem && rem.title === "⏰ HRSOC Athletics – Blue plays at 1:00 PM · Pee Wee A", "team reminder title: " + (rem && rem.title));
  ok(rem && /^vs Serbian Eagles\nTest Boys Club, court BOY 1\n200 Test St, Chicago, IL 60631\nTap for directions\.$/.test(rem.body), "team reminder: opponent, gym, court, address");
  ok(rem && /^\/\?from=push&game=PA-21&dir=Test%20Boys%20Club%2C%20200%20Test%20St/.test(rem.url) && rem.tag === "g-PA-21", "tapping it opens directions to the gym");
  ok(fin && fin.title === "🏆 3 finals at 1:00 PM" && fin.body.split("\n").length === 3 && !/Pee Wee A/.test(fin.body), "the other three 1:00 PM finals come in one alert, without the team's own game");
  ok(fin && /Int Boys consolation final: St Lazarus vs Hamilton Eagles 2 · Test Middle School, court MIDDLE/.test(fin.body), "each final named with its gym and court");
  ok(ms.length === 2, "two alerts in all, nothing doubled");
  ok(N.messagesFor({ follows: [], lang: "en" }, r.events).length === 1 && N.messagesFor({ follows: [], lang: "en" }, r.events)[0].title === "🏆 4 finals at 1:00 PM", "no team picked: all the finals still come (on by default)");
  ok(N.messagesFor(Object.assign({}, pwFan, { topics: { finals: false } }), r.events).every(x => x.kind !== "finals"), "finals switched off");
  ok(N.messagesFor(Object.assign({}, pwFan, { topics: { remind: false } }), r.events).filter(x => x.kind === "finals")[0].body.split("\n").length === 4, "reminders switched off: the team's final shows with the others");
  const srm0 = N.messagesFor(Object.assign({}, pwFan, { lang: "sr-Latn" }), r.events);
  ok(srm0[0].title === "⏰ HRSOC Athletics – Blue plays at 1:00 PM · Pee Wee A" && srm0[1].title === "🏆 3 finals at 1:00 PM", "game reminders and finals are in English on every phone");
  const remEv = r.events.find(e => e.kind === "remind" && e.id === "PA-21"), finEvs = r.events.filter(e => e.kind === "remind" && e.final && e.id !== "PA-21");
  const srm = [N.remindMessage(remEv, "sr-Latn", ["HRSOC Athletics – Blue"]), N.finalsMessage(finEvs.sort((x, y) => x.div.localeCompare(y.div) || (x.stage === "championship" ? -1 : 1)), "sr-Latn")];
  ok(srm[0].title === "⏰ HRSOC Athletics – Blue igra u 13:00 · Pee Wee A" && /^Protivnik: Serbian Eagles\nTest Boys Club, teren BOY 1\n/.test(srm[0].body) && /Dodirnite za uputstva do sale\./.test(srm[0].body), "Serbian reminder, 24-hour time");
  ok(srm[1].title === "🏆 3 finala u 13:00" && /Int Boys, finale utešnog turnira: St Lazarus – Hamilton Eagles 2/.test(srm[1].body), "Serbian finals alert");
  const crm = [N.remindMessage(remEv, "sr-Cyrl", ["HRSOC Athletics – Blue"])];
  ok(/^⏰ HRSOC Athletics – Blue игра у 13:00 · Pee Wee A$/.test(crm[0].title) && /Противник: Serbian Eagles/.test(crm[0].body) && /теренеон|терен BOY 1/.test(crm[0].body), "Cyrillic reminder keeps team and gym names as typed");

  /* only one final at a time: its own alert */
  const r130 = N.dueReminders(live, info, Date.parse("2027-06-12T17:35:00Z"), {});
  ms = N.messagesFor(pwFan, r130.events);
  ok(ms.length === 1 && ms[0].title === "🏆 Pee Wee A championship at 1:30 PM" && /Hamilton Eagles 1 vs St Lazarus\nTest High School, court WHS MAIN\n100 Test Ave, Chicago, IL 60631\nEntrance: Door 8/.test(ms[0].body), "a single final: its own alert with the entrance");

  /* nothing guessed: no place, no date, no reminder */
  const noPlace = N.parseInfo(DAYS, "", "");
  r = N.dueReminders(live, noPlace, at1, {});
  ok(r.events.length === 0 && r.held.length >= 4 && r.held.some(h => /place BOY \(Places tab\)/.test(h.miss.join())), "a gym missing from the Places tab: no reminder, listed as held");
  ok(N.dueReminders(live, N.parseInfo("", PLACES, ""), at1, {}).events.length === 0, "no Days tab: no reminders at all");

  /* a game moved after its reminder: a new reminder replaces it, and no separate 'moved' alert */
  const movedCsv = edit(rs => { unplay(rs, satFin); byId(rs, "PA-21")[col("Time")] = "1:15 PM"; byId(rs, "PA-21")[col("Court")] = "WHS 1"; });
  const moved = snap(movedCsv);
  const sentOnce = Object.fromEntries(N.dueReminders(live, info, at1, {}).events.map(e => [e.key, 1]));
  const r2 = N.dueReminders(moved, info, Date.parse("2027-06-12T17:16:00Z"), sentOnce);
  const dm = N.diff(live, moved);
  ms = N.messagesFor(pwFan, dm.events.concat(r2.events));
  ok(r2.events.some(e => e.id === "PA-21") && ms.length === 1 && ms[0].kind === "remind" && /court WHS 1/.test(ms[0].body) && ms[0].tag === "g-PA-21", "a moved game: one new reminder, same tag, so it replaces the old one");

  /* new champions anywhere: one alert when several finals end in the same check */
  const done3 = snap(edit(rs => unplay(rs, satFin.filter(x => ["IB-15", "PGA-07", "PB-16"].indexOf(x) < 0))));
  const dr = N.diff(live, done3);
  ms = N.messagesFor({ follows: ["Sr Men|Chicago Stars"], lang: "en" }, dr.events);
  ok(ms.length === 1 && /New champions: 3 finals decided/.test(ms[0].title) && ms[0].body.split("\n").length === 3, "three finals decided at once: one alert naming all three");
  ok(N.messagesFor({ follows: [], lang: "en" }, dr.events).length === 1, "no team picked: the champions alert still comes");
  const fanPB = { follows: ["Pee Wee B|Plum Serbs"], lang: "en" };
  ms = N.messagesFor(fanPB, dr.events);
  ok(ms.length === 2 && ms.some(x => x.kind === "result" && /Final · Pee Wee B|consolation champions/.test(x.title)) && ms.some(x => /New champions: 2 finals decided/.test(x.title)), "a fan's own final comes on its own, the other two together");

  /* gatherings */
  const re = N.dueReminders(live, info, Date.parse("2027-06-11T00:05:00Z"), {});   /* Thu 7:05 PM is too late; 6:05 PM: */
  const rev = N.dueReminders(live, info, Date.parse("2027-06-10T23:05:00Z"), {}).events.filter(e => e.kind === "event");
  ok(re.events.filter(e => e.kind === "event").length === 0 && rev.length === 1, "the welcome party reminder goes an hour before");
  ms = N.messagesFor({ follows: [], lang: "en" }, rev);
  ok(ms.length === 1 && ms[0].title === "🎉 Welcome party · 7:00 PM–11:00 PM" && /Holy Resurrection Serbian Orthodox Cathedral\n5701 N Redwood Dr, Chicago, IL 60631\nMusic and food for all teams\n🚌 Shuttles leave the hotels at 6:30 PM/.test(ms[0].body), "gathering alert: place, address, details and shuttle");
  ms = N.messagesFor({ follows: [], lang: "sr-Cyrl" }, rev);
  ok(ms[0].title === "🎉 Welcome party · 7:00 PM–11:00 PM" && /Tap for directions\.\n\nVečer dobrodošlice · 19:00–23:00\nSaborni hram Vaskrsenja Hristovog\nMuzika i hrana za sve ekipe\n🚌 Prevoz polazi od hotela u 18:30$/.test(ms[0].body), "gathering alert in Cyrillic");
  ok(N.messagesFor({ follows: [], topics: { events: false }, lang: "en" }, rev).length === 0, "gatherings switched off");
  const fri = N.dueReminders(live, info, Date.parse("2027-06-11T22:10:00Z"), {}).events.find(e => e.kind === "event");
  ok(fri && N.messagesFor({ follows: [], lang: "en" }, [fri])[0].title === "🎉 Friday night entertainment · 6:00 PM–12:00 AM", "Friday 6 PM to midnight");

  /* countdown updates (Updates tab): only approved rows with no [gaps], once, at their send time */
  const UPD = '"Send date","Send time","Title (English)","Message (English)","Title (Serbian)","Message (Serbian)","Approved"\n' +
    '"1/17/2027","6:00 PM","Test update","Looking forward to hosting you.","Test novosti","Radujemo se vašem dolasku.","Yes"\n' +
    '"2/14/2027","","Menu","The menu: [MENU]","Meni","Meni: [MENI]","Yes"\n' +
    '"3/14/2027","","Not yet","Draft text","Nacrt","Nacrt teksta",""\n' +
    '"4/11/2027","10:00 AM","No Serbian","English only","","","yes"';
  const ui = N.parseInfo("", "", "", UPD);
  ok(ui.tabs.updates && ui.updates.filter(u => u.approved).length === 2, "Updates tab: two rows ready (approved, no gaps)");
  ok(ui.problems.some(p => p.tab === "Updates" && p.row === 3 && /gap/.test(p.message)), "an approved row that still has a [gap] is held back and listed");
  const noSnap = { games: {} };
  let ur = N.dueReminders(noSnap, ui, Date.parse("2027-01-18T00:05:00Z"), {});   /* Jan 17, 6:05 PM in Chicago */
  ok(ur.events.length === 1 && ur.events[0].kind === "news" && ur.events[0].row === 2, "the January 17 update goes at 6:00 PM Chicago time");
  ok(N.dueReminders(noSnap, ui, Date.parse("2027-01-17T23:55:00Z"), {}).events.length === 0, "not before its time");
  ok(N.dueReminders(noSnap, ui, Date.parse("2027-01-18T07:00:00Z"), {}).events.length === 0, "not when more than 6 hours late (a row added after its date)");
  ok(N.dueReminders(noSnap, ui, Date.parse("2027-01-18T00:05:00Z"), { [ur.events[0].key]: 1 }).events.length === 0, "never twice");
  ms = N.messagesFor({ follows: [], lang: "sr-Cyrl" }, ur.events);
  ok(ms.length === 1 && ms[0].title === "Test update" && ms[0].body === "Looking forward to hosting you.\n\nTest novosti\nRadujemo se vašem dolasku.", "reaches phones with no team too, English then Serbian");
  ok(N.messagesFor({ follows: [], topics: { news: false }, lang: "en" }, ur.events).length === 0, "announcements switched off: no updates");
  ok(N.dueReminders(noSnap, ui, Date.parse("2027-02-15T00:05:00Z"), {}).events.length === 0 && N.dueReminders(noSnap, ui, Date.parse("2027-03-15T00:05:00Z"), {}).events.length === 0, "rows with a gap, or not approved, never go out");
  ur = N.dueReminders(noSnap, ui, Date.parse("2027-04-11T15:01:00Z"), {});
  ok(ur.events.length === 1 && N.messagesFor({ lang: "sr-Latn" }, ur.events)[0].body === "English only" && N.messagesFor({ lang: "sr-Cyrl" }, ur.events)[0].body === "English only" && N.messagesFor({ lang: "sr-Cyrl" }, ur.events)[0].title === "No Serbian", "no Serbian text: Serbian phones get the English, not spelled in Cyrillic");

  /* facts in place of an update that isn't ready */
  const FX = '"Fact (English)","Fact (Serbian)","Approved","Source"\n' +
    '"Fact one.","Činjenica jedan.","Yes","a"\n' +
    '"Not approved.","Nije odobreno.","","b"\n' +
    '"Has a [GAP].","Ima [PRAZNINU].","Yes","c"\n' +
    '"Fact two.","","Yes","d"';
  const fi = N.parseInfo("", "", "", UPD, FX);
  ok(fi.tabs.facts && fi.facts.length === 2 && fi.problems.some(p => p.tab === "Facts" && p.row === 4), "Facts tab: two approved facts; one with a [gap] listed, unapproved left out");
  let fr = N.dueReminders(noSnap, fi, Date.parse("2027-02-15T00:05:00Z"), {});   /* Feb 14: approved but has a gap */
  ok(fr.events.length === 1 && fr.events[0].factKey && fr.events[0].factRow === 2, "an update with a gap: the first approved fact goes instead");
  ms = N.messagesFor({ lang: "sr-Latn" }, fr.events);
  ok(ms[0].title === "🏀 SNF Chicago 2027: did you know?" && /Did you know\? Fact one\.\n\nSNF Čikago 2027: da li ste znali\?\nRadujemo se vašem dolasku u Čikago\. Da li ste znali\? Činjenica jedan\.$/.test(ms[0].body), "a fact in English, then Serbian, with the friendly opening");
  const sentF = { [fr.events[0].key]: 1, [fr.events[0].factKey]: 1 };
  fr = N.dueReminders(noSnap, fi, Date.parse("2027-03-15T00:05:00Z"), sentF);   /* Mar 14: not approved */
  ok(fr.events.length === 1 && fr.events[0].factRow === 5 && N.messagesFor({ lang: "sr-Cyrl" }, fr.events)[0].body === "Looking forward to hosting you in Chicago. Did you know? Fact two." && N.messagesFor({ lang: "sr-Cyrl" }, fr.events)[0].title === "🏀 SNF Chicago 2027: did you know?", "next date: the next fact, never the same one twice (no Serbian: English)");
  sentF[fr.events[0].key] = 1; sentF[fr.events[0].factKey] = 1;
  const fi2 = N.parseInfo("", "", "", UPD.replace('"3/14/2027"', '"3/21/2027"'), FX);
  ok(N.dueReminders(noSnap, fi2, Date.parse("2027-03-22T00:05:00Z"), sentF).events.length === 0, "no approved fact left: nothing goes");
  ok(N.dueReminders(noSnap, fi, Date.parse("2027-01-18T00:05:00Z"), {}).events[0].factKey === undefined, "a ready update goes as written, no fact");
  const two = N.parseInfo("", "", "", UPD.replace('"4/11/2027","10:00 AM","No Serbian","English only","","","yes"', '"2/14/2027","","Same day","Also [GAP]","","",""'), FX);
  fr = N.dueReminders(noSnap, two, Date.parse("2027-02-15T00:05:00Z"), {});
  ok(fr.events.length === 1, "two rows on the same day: only one message goes");

  ok(N.toCyrillic("reklamu za Taco Bell, igrala za UCLA, prvi tim ACC") === "рекламу за Taco Bell, играла за UCLA, први тим ACC", "Cyrillic keeps Taco Bell, UCLA and ACC in Latin letters");

  /* tournament week: daily messages that count from the first day, one a day, with today's
     gatherings, what changed in the sheet, and approved news */
  const DUP = '"Send date","Send time","Days from start","Title (English)","Message (English)","Title (Serbian)","Message (Serbian)","Approved"\n' +
    '"","8:00 AM","-1","Almost here","Tomorrow it starts.","Skoro je tu","Sutra počinje.","Yes"\n' +
    '"","8:00 AM","0","Day one","Good luck to all teams!","Prvi dan","Srećno svim ekipama!","Yes"\n' +
    '"6/10/2027","6:00 PM","","Same day","A second one the same day.","","","Yes"\n' +
    '"","8:00 AM","1","Day two","[DAY TWO NEWS]","Drugi dan","[VESTI]",""\n' +
    '"","8:00 AM","Last","Finals day","Text","Dan finala","Tekst","Yes"\n' +
    '"","10:00 AM","Last+1","Thank you","Safe travels home!","Hvala","Srećan put kući!","Yes"';
  const NEWS = '"News (English)","News (Serbian)","Approved"\n"Extra shuttle added from the hotels.","Dodat je još jedan prevoz od hotela.","Yes"\n"Not yet approved.","Još nije odobreno.",""\n"English only news.","","Yes"';
  const wk = N.parseInfo(DAYS, PLACES, EVENTS, DUP, "", NEWS);
  ok(wk.updates.filter(u => u.approved).map(u => u.date).join(",") === "2027-06-09,2027-06-10,2027-06-10,2027-06-12,2027-06-13", "Days from start: counted from the first date on the Days tab; Last and Last+1 from the last date");
  ok(N.parseInfo(DAYS.replace("6/10/2027", "6/17/2027").replace("6/11/2027", "6/18/2027").replace("6/12/2027", "6/19/2027"), PLACES, EVENTS, DUP).updates[0].date === "2027-06-16", "new dates on the Days tab move the whole week");
  ok(N.parseInfo("", PLACES, EVENTS, DUP).updates.length === 1, "no dates yet: the week's messages wait (only the row with its own date stays)");
  let wr = N.dueReminders(noSnap, wk, Date.parse("2027-06-10T13:05:00Z"), {});   /* day one, 8:05 AM Chicago */
  ok(wr.events.length === 1 && wr.events[0].title.en === "Day one", "day one at 8 AM");
  let wm = N.messagesFor({ lang: "en" }, wr.events)[0];
  ok(/Good luck to all teams!\n\nToday: Welcome party at 7:00 PM, Holy Resurrection Serbian Orthodox Cathedral\./.test(wm.body), "today's gathering is added: " + wm.body.split("\n").pop());
  ok(/News: Extra shuttle added from the hotels\. English only news\./.test(wm.body) && !/Not yet approved/.test(wm.body), "approved news rides along, unapproved stays out");
  wm = N.messagesFor({ lang: "sr-Cyrl" }, wr.events)[0];
  ok(/\n\nPrvi dan\nSrećno svim ekipama!\n\nDanas: Večer dobrodošlice u 19:00, Saborni hram Vaskrsenja Hristovog\.\n\nVesti: Dodat je još jedan prevoz od hotela\.$/.test(wm.body), "Serbian part in Latin letters; English-only news only in the English part");
  const wsent = {}; wr.events.forEach(e => { wsent[e.key] = 1; wsent[e.dayKey] = 1; e.newsKeys.forEach(k => { wsent[k] = 1; }); });
  ok(N.dueReminders(noSnap, wk, Date.parse("2027-06-11T00:05:00Z"), wsent).events.length === 0, "a second row on the same day never goes");
  wr = N.dueReminders(noSnap, wk, Date.parse("2027-06-11T13:05:00Z"), wsent);
  ok(wr.events.length === 1 && wr.events[0].title.en === "📣 SNF Chicago 2027: latest news" && /Today: Friday night entertainment at 6:00 PM/.test(N.messagesFor({ lang: "en" }, wr.events)[0].body), "day two isn't ready and no fact is left: a short message with today's gatherings goes");
  ok(N.dueReminders(noSnap, N.parseInfo(DAYS, PLACES, "", DUP), Date.parse("2027-06-11T13:05:00Z"), wsent).events.length === 0, "not ready, no fact, nothing today, nothing new: nothing goes");
  /* what changed since the last update */
  const snapB = N.infoSnap(N.parseInfo(DAYS, PLACES, EVENTS));
  const EV2 = EVENTS.replace('"6/11/2027","6:00 PM"', '"6/11/2027","7:00 PM"') + '\n"6/12/2027","9:00 PM","","Farewell dinner","Oproštajna večera","WHS","","","",""';
  const PL2 = PLACES.replace('"Door 8"', '"Door 3"');
  const snapA = N.parseInfo(DAYS, PL2, EV2, DUP, "", NEWS);
  let ch = N.infoChanges(snapB, N.infoSnap(snapA), N.infoSnap(snapA));
  ok(ch.length === 3 && ch.some(c => c.kind === "moved") && ch.some(c => c.kind === "new") && ch.some(c => c.kind === "door"), "changes found: a moved time, a new event, a new entrance");
  ok(N.infoChanges(snapB, N.infoSnap(snapA), snapB).length === 0, "a change seen in only one read (still being typed) waits");
  wr = N.dueReminders(noSnap, snapA, Date.parse("2027-06-11T13:05:00Z"), wsent, { base: snapB, prev: N.infoSnap(snapA) });
  ok(wr.events.length === 1 && wr.events[0].title.en === "📣 SNF Chicago 2027: latest news", "day two not ready, but something changed: a short news message goes");
  wm = N.messagesFor({ lang: "en" }, wr.events)[0];
  ok(/What's changed: Friday night entertainment: now June 11 at 7:00 PM, Holy Resurrection Serbian Orthodox Cathedral\. New: Farewell dinner, June 12 at 9:00 PM, Test High School\. Test High School: the entrance is now Door 3\./.test(wm.body), "changes in plain words: " + wm.body.split("\n").pop());
  ok(/Izmene: Petak uveče: zabava: sada 11\. jun u 19:00/.test(N.messagesFor({ lang: "sr-Latn" }, wr.events)[0].body), "and in Serbian");

  /* a news line typed in only one language goes only in that language's part */
  const NEWS1 = '"News (English)","News (Serbian)","Approved"\n"","Samo na srpskom.","Yes"';
  const wk1 = N.parseInfo(DAYS, PLACES, "", DUP, "", NEWS1);
  const w1 = N.dueReminders(noSnap, wk1, Date.parse("2027-06-10T13:05:00Z"), {});
  const m1 = N.messagesFor({ lang: "en" }, w1.events)[0];
  ok(/Srećno svim ekipama!\n\nVesti: Samo na srpskom\.$/.test(m1.body) && !/News:/.test(m1.body), "Serbian-only news: in the Serbian part only");
  ok(m1.body.length <= 2400, "message kept to a size phones take");

  /* phones that are gone */
  ok(N.cleanPrefs({ dev: "iPhone app" }).dev === "iPhone app" && N.cleanPrefs({ dev: "<b>x" }).dev === "Other", "device label: only plain known names");
  ok(N.TOPICS.length === 6 && ["remind", "finals", "events"].every(t => N.cleanPrefs({}).topics[t] === true), "new topics on by default, also for phones that signed up before");

  console.log((fail ? "❌ " : "✅ ") + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("❌ crashed: " + (e && e.stack || e)); process.exit(1); });
