/* ============================================================================
   SNF 2027 push notifications: what changed in the sheet, and what to say.
   ----------------------------------------------------------------------------
   Pure logic, no network and no storage, so it runs the same in the Netlify
   functions and in tests/test-push.js.

     snapshot(tournament)   -> the small copy of every game we keep between checks
     diff(prev, cur)        -> events: results, score corrections, schedule changes,
                               next games that got both teams
     messagesFor(sub, events) -> the notifications one phone should get
     message(kind, ...)     -> wording in English, Serbian Latin, Serbian Cyrillic

   A followed team is "Division|Official name" (the same team name can play in
   more than one division, e.g. HRSOC Chicago).
   ========================================================================== */
import engine from "../../engine.js";

/* TEMPLATE: keep these three in step with index.html (SHEET_ID, TOURNEY_START,
   TOURNEY_END) and _redirects. tests/test-push.js checks that they match. */
export const SHEET_ID = "1DEODq3212hVNriBTD7nUYRYpOl26dhvp3LvntAfcNGQ";
export const TOURNEY_START = "2027-06-09";
export const TOURNEY_END = "2027-06-14";

export const LANGS = ["en", "sr-Latn", "sr-Cyrl"];
export const TOPICS = ["results", "sched", "news"];

export function buildTournament(gamesCsv, teamsCsv) { return engine.build(gamesCsv, teamsCsv); }
export const followKey = (div, team) => div + "|" + team;

/* ---------- snapshot + diff ---------- */
export function snapshot(t) {
  const games = {};
  t.games.forEach(g => {
    games[g.id] = {
      div: g.div, a: g.a || "", b: g.b || "", sa: g.sa, sb: g.sb,
      w: g.winner || "", st: g.status, day: g.day || "", time: g.time || "", court: g.court || "",
      stage: g.stage || ""
    };
  });
  return { at: Date.now(), games };
}

const isFinal = g => g && (g.st === "final" || g.st === "final-no-score");
const DAYO = { THU: -1, FRI: 0, SAT: 1, SUN: 2 };
function mins(t) { const m = (t || "").match(/(\d+):(\d+)\s*(AM|PM)/i); if (!m) return 0; let h = (+m[1]) % 12; if (/pm/i.test(m[3])) h += 12; return h * 60 + (+m[2]); }
function order(a, b) { return ((DAYO[(a.day || "").toUpperCase().slice(0, 3)] ?? 9) - (DAYO[(b.day || "").toUpperCase().slice(0, 3)] ?? 9)) || (mins(a.time) - mins(b.time)); }

/* The next game a team still has to play in a division, or null. */
export function nextGame(cur, div, team) {
  const list = Object.keys(cur.games).map(id => Object.assign({ id }, cur.games[id]))
    .filter(g => g.div === div && (g.a === team || g.b === team) && !isFinal(g))
    .sort(order);
  if (!list.length) return null;
  const g = list[0];
  return { id: g.id, day: g.day, time: g.time, court: g.court, opp: g.a === team ? g.b : g.a };
}

/* Bulk guard: when a whole new schedule is pasted in (2026 practice games
   replaced by 2027, a reset), nobody should get a hundred notifications. */
export function isBulk(prev, cur, events) {
  const ids = Object.keys(cur.games), n = ids.length;
  if (!prev || !prev.games) return "first check";
  const shared = ids.filter(id => prev.games[id] && prev.games[id].div === cur.games[id].div).length;
  if (n && shared < n * 0.7) return "schedule replaced";
  if (events.length > Math.max(25, Math.round(n * 0.3))) return "too many changes at once (" + events.length + ")";
  return "";
}

export function diff(prev, cur) {
  const events = [];
  if (!prev || !prev.games) return { events, bulk: "first check" };
  Object.keys(cur.games).forEach(id => {
    const g = cur.games[id], p = prev.games[id];
    if (!p || p.div !== g.div) return;
    const keys = [g.a, g.b].filter(Boolean).map(t => followKey(g.div, t));
    if (isFinal(g)) {
      const changed = !isFinal(p) || p.w !== g.w || p.sa !== g.sa || p.sb !== g.sb || p.a !== g.a || p.b !== g.b;
      if (!changed || !g.w) return;
      const loser = g.w === g.a ? g.b : g.a;
      const ws = g.w === g.a ? g.sa : g.sb, ls = g.w === g.a ? g.sb : g.sa;
      const next = {};
      [g.a, g.b].forEach(t => { if (t) next[t] = nextGame(cur, g.div, t); });
      events.push({ kind: "result", id, div: g.div, w: g.w, l: loser, ws, ls,
        noScore: g.st === "final-no-score", stage: g.stage, corrected: isFinal(p), keys, next });
      return;
    }
    if (isFinal(p)) return;   /* a result taken back: say nothing */
    const was = [p.day, p.time, p.court].join("|"), now = [g.day, g.time, g.court].join("|");
    if (was !== now && (g.day || g.time || g.court) && keys.length) {
      events.push({ kind: "sched", id, div: g.div, a: g.a, b: g.b, day: g.day, time: g.time, court: g.court,
        was: { day: p.day, time: p.time, court: p.court }, keys });
      return;
    }
    if (g.a && g.b && !(p.a && p.b)) {
      events.push({ kind: "matchup", id, div: g.div, a: g.a, b: g.b, day: g.day, time: g.time, court: g.court, keys });
    }
  });
  const bulk = isBulk(prev, cur, events);
  return { events: bulk ? [] : events, bulk, found: events.length };
}

/* ---------- Serbian: Latin -> Cyrillic, the same rules as index.html ---------- */
const CYR = [["Lj","Љ"],["LJ","Љ"],["lj","љ"],["Nj","Њ"],["NJ","Њ"],["nj","њ"],["Dž","Џ"],["DŽ","Џ"],["dž","џ"],
 ["A","А"],["B","Б"],["V","В"],["G","Г"],["D","Д"],["Đ","Ђ"],["E","Е"],["Ž","Ж"],["Z","З"],["I","И"],["J","Ј"],
 ["K","К"],["L","Л"],["M","М"],["N","Н"],["O","О"],["P","П"],["R","Р"],["S","С"],["T","Т"],["Ć","Ћ"],["U","У"],
 ["F","Ф"],["H","Х"],["C","Ц"],["Č","Ч"],["Š","Ш"],
 ["a","а"],["b","б"],["v","в"],["g","г"],["d","д"],["đ","ђ"],["e","е"],["ž","ж"],["z","з"],["i","и"],["j","ј"],
 ["k","к"],["l","л"],["m","м"],["n","н"],["o","о"],["p","п"],["r","р"],["s","с"],["t","т"],["ć","ћ"],["u","у"],
 ["f","ф"],["h","х"],["c","ц"],["č","ч"],["š","ш"]];
const KEEP_LAT = /(https?:\/\/[^\s<]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|app)\b|\b(?:Pee Wee(?: [AB])?(?: Girls)?|Wee Wee|Junior Girls|Junior|Sr Men|Intermediate|Int|Over|WHS|AUX|Main|GO|HRSOC)\b|\b[A-Za-z]*[WwQqXxYy][A-Za-z]*\b)/;
function translitRaw(s) { let out = s; CYR.forEach(m => { out = out.split(m[0]).join(m[1]); }); return out; }
export function toCyrillic(text) { const parts = String(text).split(KEEP_LAT); for (let i = 0; i < parts.length; i += 2) parts[i] = translitRaw(parts[i]); return parts.join(""); }

/* fill a template: the wording is translated, names ({x}) are left exactly as typed in the sheet */
function fill(tpl, vars, lang) {
  return tpl.split(/\{(\w+)\}/).map((part, i) => i % 2 ? String(vars[part] ?? "") : (lang === "sr-Cyrl" ? toCyrillic(part) : part)).join("");
}
const SR_DAY = { THU: "ČET", FRI: "PET", SAT: "SUB", SUN: "NED", WED: "SRE", TUE: "UTO", MON: "PON" };
function dayTxt(d, lang) {
  if (!d) return "";
  if (lang === "en") return d;
  const x = SR_DAY[String(d).toUpperCase().slice(0, 3)] || d;
  return lang === "sr-Cyrl" ? toCyrillic(x) : x;
}
function timeTxt(t, lang) {
  if (!t || lang === "en") return t || "";
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(t).trim()); if (!m) return t;
  let h = parseInt(m[1], 10); const ap = m[3].toUpperCase();
  if (ap === "PM" && h !== 12) h += 12; if (ap === "AM" && h === 12) h = 0;
  return (h < 10 ? "0" + h : h) + ":" + m[2];
}
function when(x, lang) { return [[dayTxt(x.day, lang), timeTxt(x.time, lang)].filter(Boolean).join(" "), x.court || ""].filter(Boolean).join(" · "); }

/* English + Serbian Latin; Cyrillic comes from the Latin */
const W = {
  final_t:     ["🏀 Final · {div}", "🏀 Konačan rezultat · {div}"],
  corr_t:      ["✏️ Score corrected · {div}", "✏️ Ispravljen rezultat · {div}"],
  champ_t:     ["🏆 {div} champions: {w}", "🏆 Šampion · {div}: {w}"],
  conso_t:     ["🏅 {div} consolation champions: {w}", "🏅 Pobednik utešnog turnira · {div}: {w}"],
  score_b:     ["{w} {ws}, {l} {ls}", "{w} – {l} {ws}:{ls}"],
  noscore_b:   ["{w} won vs {l} (no score posted)", "{w} – {l}: pobeda ekipe {w} (rezultat nije objavljen)"],
  next_b:      ["Next for {t}: {when} vs {opp}", "Sledeća utakmica ({t}): {when}, protivnik: {opp}"],
  tbd:         ["TBD", "naknadno"],
  sched_t:     ["🕒 Schedule change · {div}", "🕒 Izmena rasporeda · {div}"],
  sched_b:     ["{a} vs {b}: now {now} (was {was})", "{a} – {b}: sada {now} (ranije {was})"],
  match_t:     ["📅 Next game set · {div}", "📅 Određena sledeća utakmica · {div}"],
  match_b:     ["{a} vs {b} · {when}", "{a} – {b} · {when}"],
  test_t:      ["🔔 SNF 27 alerts are on", "🔔 SNF 27 obaveštenja su uključena"],
  test_b:      ["You're following {n}. Results show up here as soon as they're entered.", "Broj praćenih ekipa: {n}. Rezultati stižu ovde čim se upišu."],
  test_none:   ["Announcements are on. Pick teams in the app to get their results too.", "Obaveštenja organizatora su uključena. Izaberite ekipe u aplikaciji da biste dobijali i njihove rezultate."],
  more_t:      ["🏀 {n} updates for your teams", "🏀 Novosti za vaše ekipe: {n}"],
  news_t:      ["📣 SNF Chicago 2027", "📣 SNF Čikago 2027"]
};
export function say(key, vars, lang) {
  const e = W[key]; if (!e) return key;
  return fill(lang === "en" ? e[0] : e[1], vars || {}, lang);
}
const teamsN = (n, lang) => lang === "en" ? (n + (n === 1 ? " team" : " teams")) : String(n);

/* ---------- one event -> one notification, in one language ---------- */
export function eventMessage(ev, lang, followed) {
  lang = LANGS.indexOf(lang) >= 0 ? lang : "en";
  const tbd = say("tbd", {}, lang);
  if (ev.kind === "result") {
    let title;
    if (ev.corrected) title = say("corr_t", { div: ev.div }, lang);
    else if (ev.stage === "championship") title = say("champ_t", { div: ev.div, w: ev.w }, lang);
    else if (ev.stage === "consolation-final") title = say("conso_t", { div: ev.div, w: ev.w }, lang);
    else title = say("final_t", { div: ev.div }, lang);
    const lines = [ev.noScore ? say("noscore_b", ev, lang) : say("score_b", ev, lang)];
    (followed || []).forEach(t => {
      const n = ev.next && ev.next[t];
      if (n && (n.day || n.time)) lines.push(say("next_b", { t, when: when(n, lang), opp: n.opp || tbd }, lang));
    });
    return { title, body: lines.join("\n"), tag: "g-" + ev.id };
  }
  if (ev.kind === "sched") {
    return { title: say("sched_t", { div: ev.div }, lang),
      body: say("sched_b", { a: ev.a || tbd, b: ev.b || tbd, now: when(ev, lang), was: when(ev.was, lang) || tbd }, lang),
      tag: "g-" + ev.id };
  }
  if (ev.kind === "matchup") {
    return { title: say("match_t", { div: ev.div }, lang),
      body: say("match_b", { a: ev.a, b: ev.b, when: when(ev, lang) || tbd }, lang), tag: "g-" + ev.id };
  }
  if (ev.kind === "news") {
    const pick = (o) => o && (lang === "en" ? o.en : o.sr);
    const conv = (s) => lang === "sr-Cyrl" ? toCyrillic(s) : s;
    const title = pick(ev.title) ? conv(pick(ev.title)) : say("news_t", {}, lang);
    return { title, body: conv(pick(ev.body) || ev.body.en || ""), tag: "news-" + (ev.at || "") };
  }
  return null;
}

/* ---------- which notifications one subscriber gets for one batch ---------- */
export function messagesFor(sub, events) {
  const lang = sub.lang || "en", topics = Object.assign({ results: true, sched: true, news: true }, sub.topics || {});
  const follows = new Set(sub.follows || []);
  const out = [];
  /* next games already told inside a result message: don't repeat them as "next game set" */
  const told = new Set();
  const mine = ev => (ev.keys || []).filter(k => follows.has(k)).map(k => k.slice(k.indexOf("|") + 1));
  events.forEach(ev => {
    if (ev.kind !== "result" || !topics.results) return;
    const f = mine(ev); if (!f.length) return;
    f.forEach(t => { const n = ev.next && ev.next[t]; if (n) told.add(n.id + "|" + t); });
    out.push(Object.assign(eventMessage(ev, lang, f), { kind: "result", urgency: "high", ttl: 6 * 3600 }));
  });
  events.forEach(ev => {
    if (ev.kind === "news") { if (topics.news) out.push(Object.assign(eventMessage(ev, lang), { kind: "news", urgency: "high", ttl: 24 * 3600 })); return; }
    if ((ev.kind !== "sched" && ev.kind !== "matchup") || !topics.sched) return;
    const f = mine(ev); if (!f.length) return;
    if (ev.kind === "matchup" && f.every(t => told.has(ev.id + "|" + t))) return;
    out.push(Object.assign(eventMessage(ev, lang, f), { kind: ev.kind, urgency: "normal", ttl: 6 * 3600 }));
  });
  if (out.length > 4) {
    const news = out.filter(m => m.kind === "news"), rest = out.filter(m => m.kind !== "news");
    if (rest.length > 3) {
      const sum = { kind: "summary", title: say("more_t", { n: rest.length }, lang),
        body: rest.map(m => m.body.split("\n")[0]).slice(0, 6).join("\n"), tag: "summary", urgency: "high", ttl: 6 * 3600 };
      return news.concat([sum]);
    }
  }
  return out;
}

export function testMessage(sub) {
  const lang = sub.lang || "en", n = (sub.follows || []).length;
  return { title: say("test_t", {}, lang),
    body: n ? say("test_b", { n: teamsN(n, lang) }, lang) : say("test_none", {}, lang), tag: "test" };
}

/* ---------- checks on what a phone sends us ---------- */
const PUSH_HOSTS = [/(^|\.)fcm\.googleapis\.com$/, /(^|\.)android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.samsungosp\.com$/];
export function cleanSubscription(s) {
  if (!s || typeof s !== "object") return null;
  let u; try { u = new URL(String(s.endpoint || "")); } catch (e) { return null; }
  if (u.protocol !== "https:" || !PUSH_HOSTS.some(r => r.test(u.hostname))) return null;
  const k = s.keys || {}, b64 = /^[A-Za-z0-9_-]+={0,2}$/;
  if (!b64.test(k.p256dh || "") || !b64.test(k.auth || "") || k.p256dh.length > 120 || k.auth.length > 40) return null;
  if (u.href.length > 1000) return null;
  return { endpoint: u.href, keys: { p256dh: k.p256dh, auth: k.auth } };
}
export function cleanPrefs(body) {
  const follows = Array.isArray(body.follows) ? body.follows.filter(x => typeof x === "string" && x.indexOf("|") > 0 && x.length <= 140).slice(0, 80) : [];
  const topics = {};
  TOPICS.forEach(t => { topics[t] = !(body.topics && body.topics[t] === false); });
  const lang = LANGS.indexOf(body.lang) >= 0 ? body.lang : "en";
  return { follows: Array.from(new Set(follows)), topics, lang };
}

/* minute-by-minute checks during the tournament; every 10 minutes the rest of the year */
export function shouldCheck(now) {
  const d = new Date(now), t = d.getTime();
  if (t >= Date.parse(TOURNEY_START) && t < Date.parse(TOURNEY_END)) return true;
  return d.getUTCMinutes() % 10 === 0;
}
