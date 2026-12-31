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
     parseInfo(days, places, events) -> the Days, Places and Events tabs
     dueReminders(cur, info, now, sent) -> games and events starting in about an hour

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
/* remind: 1 hour before a followed team's game. results: its final score. sched: a moved game.
   finals: every championship and consolation final, in every division (no team needed).
   events: ceremonies and gatherings (Events tab). news: organizer announcements. All on by default. */
export const TOPICS = ["remind", "results", "sched", "finals", "events", "news"];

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
const KEEP_LAT = /(\u2063[^\u2063]*\u2063|https?:\/\/[^\s<]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|app)\b|\b(?:Pee Wee(?: [AB])?(?: Girls)?|Wee Wee|Junior Girls|Junior|Sr Men|Intermediate|Int|Over|WHS|AUX|Main|GO|HRSOC|Taco Bell|UCLA|ACC|LSU)\b|\b[A-Za-z]*[WwQqXxYy][A-Za-z]*\b)/;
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
  test_none:   ["Announcements, finals and gatherings are on. Pick teams in the app to get their game reminders and scores too.", "Obaveštenja organizatora, finala i okupljanja su uključena. Izaberite ekipe u aplikaciji da biste dobijali i podsetnike za njihove utakmice i rezultate."],
  more_t:      ["🏀 {n} updates for your teams", "🏀 Novosti za vaše ekipe: {n}"],
  fact_t:      ["🏀 SNF Chicago 2027: did you know?", "🏀 SNF Čikago 2027: da li ste znali?"],
  latest_t:    ["📣 SNF Chicago 2027: latest news", "📣 SNF Čikago 2027: najnovije vesti"],
  today_h:     ["Today:", "Danas:"],
  today_l:     ["{title} at {time}, {place}", "{title} u {time}, {place}"],
  changed_h:   ["What's changed:", "Izmene:"],
  ch_new:      ["New: {title}, {date} at {time}, {place}.", "Novo: {title}, {date} u {time}, {place}."],
  ch_moved:    ["{title}: now {date} at {time}, {place}.", "{title}: sada {date} u {time}, {place}."],
  ch_gone:     ["{title} is no longer on the schedule.", "{title} više nije na programu."],
  ch_addr:     ["{place}: the address is now {addr}.", "{place}: nova adresa je {addr}."],
  ch_door:     ["{place}: the entrance is now {door}.", "{place}: novi ulaz je {door}."],
  ch_more:     ["More changes are in the app.", "Ostale izmene su u aplikaciji."],
  news_h:      ["News:", "Vesti:"],
  fact_b:      ["Looking forward to hosting you in Chicago. Did you know?", "Radujemo se vašem dolasku u Čikago. Da li ste znali?"],
  news_t:      ["📣 SNF Chicago 2027", "📣 SNF Čikago 2027"],
  rem1_t:      ["⏰ {t} plays at {time} · {div}", "⏰ {t} igra u {time} · {div}"],
  rem2_t:      ["⏰ {a} vs {b} at {time} · {div}", "⏰ {a} – {b} u {time} · {div}"],
  vs_b:        ["vs {opp}", "Protivnik: {opp}"],
  place_b:     ["{place}, court {court}", "{place}, teren {court}"],
  door_b:      ["Entrance: {door}", "Ulaz: {door}"],
  tap_b:       ["Tap for directions.", "Dodirnite za uputstva do sale."],
  tapev_b:     ["Tap for directions.", "Dodirnite za uputstva."],
  champ_w:     ["championship", "finale"],
  conso_w:     ["consolation final", "finale utešnog turnira"],
  fin1_t:      ["🏆 {div} {what} at {time}", "🏆 {div}, {what} u {time}"],
  finN_t:      ["🏆 {n} finals at {time}", "🏆 {n} finala u {time}"],
  fin_line:    ["{div} {what}: {a} vs {b} · {where}", "{div}, {what}: {a} – {b} · {where}"],
  champsN_t:   ["🏆 New champions: {n} finals decided", "🏆 Odigrana finala: {n}"],
  champ_line:  ["{div}: {w} beat {l} {ws}–{ls}", "{div}: {w} – {l} {ws}:{ls}"],
  conso_line:  ["{div} consolation: {w} beat {l} {ws}–{ls}", "{div}, utešni turnir: {w} – {l} {ws}:{ls}"],
  champ_ns:    ["{div}: {w} won vs {l}", "{div}: pobeda ekipe {w} protiv ekipe {l}"],
  conso_ns:    ["{div} consolation: {w} won vs {l}", "{div}, utešni turnir: pobeda ekipe {w} protiv ekipe {l}"],
  ev_t:        ["🎉 {title} · {time}", "🎉 {title} · {time}"],
  shuttle_b:   ["🚌 {s}", "🚌 {s}"]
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
    /* no Serbian text: Serbian phones get the English as written (never spelled in Cyrillic) */
    const english = lang !== "en" && ev.body && !ev.body.sr;
    const pick = (o) => o && (lang === "en" || english ? o.en : o.sr);
    const conv = (s) => (lang === "sr-Cyrl" && !english ? toCyrillic(s) : s).replace(/\u2063/g, "");
    const title = pick(ev.title) ? conv(pick(ev.title)) : say("news_t", {}, english ? "en" : lang);
    const extra = ev.extra ? (lang === "en" || english ? ev.extra.en : ev.extra.sr) : [];
    return { title, body: conv([pick(ev.body) || ev.body.en || ""].concat(extra).join("\n\n")), tag: "news-" + (ev.at || "") };
  }
  return null;
}

/* ============================================================================
   Reminders: games and gatherings that start in about an hour.
   ----------------------------------------------------------------------------
   Three optional sheet tabs give what the Games tab doesn't have:
     Days:   Day | Date                      (Fri | 6/11/2027)
     Places: Code | Name | Address | Entrance | Name (Serbian) | Entrance (Serbian)
             Code is the first word of the Games tab's Court column ("WHS 1" -> WHS)
     Events: Date | Start | End | Event (English) | Event (Serbian) | Place |
             Details (English) | Details (Serbian) | Shuttle (English) | Shuttle (Serbian)
             Place is a Code from the Places tab.
     Updates: Send date | Send time | Title (English) | Message (English) |
             Title (Serbian) | Message (Serbian) | Approved
             The countdown updates to everyone with announcements on. A row goes out
             only when Approved says Yes and nothing in it is still a gap in [brackets].
     Facts:  Fact (English) | Fact (Serbian) | Approved | Source
             When an update's time comes and its row isn't ready (not approved, or
             still has a gap), the next approved fact that hasn't gone out yet is sent
             in its place. Each fact goes out once. Source is for the organizers only.
   Nothing is guessed: a game or event without a real date, time and place
   (with its address) gets no reminder, and is listed in `held` instead.
   ========================================================================== */
const HOLD = /^(tbd|tba|tbc|n\/?a|na|-+|\?+|x+|none|naknadno|kasnije|soon|later|pending)$/i;
const val = v => { const t = String(v == null ? "" : v).replace(/\s+/g, " ").trim(); return HOLD.test(t) ? "" : t; };
/* the place everyone knows: the cathedral grounds */
export const GROUNDS = { code: "GROUNDS", name: "Holy Resurrection Serbian Orthodox Cathedral", nameSr: "Saborni hram Vaskrsenja Hristovog",
  addr: "5701 N Redwood Dr, Chicago, IL 60631", door: "", doorSr: "" };

function tab(text, need) {
  const rows = engine.csvRows(text || "");
  if (!rows.length) return null;
  const head = rows[0].map(h => String(h || "").toLowerCase().replace(/[^a-z]/g, ""));
  /* Google hands back the first tab when a tab doesn't exist: only trust a tab with its own headers */
  if (need.some(n => head.indexOf(n) < 0)) return null;
  return rows.slice(1).map((r, i) => { const o = { _row: i + 2 }; head.forEach((h, j) => { if (h) o[h] = r[j] == null ? "" : r[j]; }); return o; });
}
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export function parseDate(v) {
  v = val(v); if (!v) return "";
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v), y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(v))) { mo = +m[1]; d = +m[2]; y = +m[3]; if (y < 100) y += 2000; }
  else if ((m = /^(?:[a-z]+,?\s+)?([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(v))) { mo = MONTHS[m[1].toLowerCase()]; d = +m[2]; y = +m[3]; }
  else return "";
  if (!mo || mo > 12 || !d || d > 31 || y < 2020 || y > 2100) return "";
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return "";
  return y + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0");
}
/* "2:00 PM", "2 PM", "14:00" -> minutes after midnight, or -1 */
export function parseTime(v) {
  v = val(v); if (!v) return -1;
  let m = /^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?$/i.exec(v);
  if (m) { let h = +m[1] % 12; if (/p/i.test(m[3])) h += 12; const mi = +(m[2] || 0); return +m[1] >= 1 && +m[1] <= 12 && mi < 60 ? h * 60 + mi : -1; }
  m = /^(\d{1,2}):(\d{2})$/.exec(v);
  if (m && +m[1] < 24 && +m[2] < 60) return +m[1] * 60 + (+m[2]);
  return -1;
}
/* a wall-clock time in Chicago -> a moment (ms), daylight saving included */
const CHI = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
function chiOffset(ms) {
  const p = {}; CHI.formatToParts(new Date(ms)).forEach(x => { p[x.type] = +x.value; });
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute) - ms;
}
export function chicagoMs(dateIso, minutes) {
  if (!dateIso || minutes < 0) return null;
  const [y, mo, d] = dateIso.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d, 0, minutes);
  let t = guess - chiOffset(guess);
  t = guess - chiOffset(t);
  return t;
}
const clock = (min, lang) => {
  const h = Math.floor(min / 60), mi = String(min % 60).padStart(2, "0");
  if (lang === "en") return (h % 12 || 12) + ":" + mi + " " + (h < 12 ? "AM" : "PM");
  return String(h).padStart(2, "0") + ":" + mi;
};
const dayKey = d => String(d || "").trim().toUpperCase().slice(0, 3);
const placeCode = c => (String(c || "").trim().toUpperCase().split(/\s+/)[0] || "").replace(/[^A-Z0-9_-]/g, "");

export function parseInfo(daysCsv, placesCsv, eventsCsv, updatesCsv, factsCsv, newsCsv) {
  const info = { days: {}, places: { GROUNDS }, events: [], updates: [], facts: [], news: [], problems: [], tabs: { days: false, places: false, events: false, updates: false, facts: false, news: false } };
  const prob = (tabName, row, msg) => info.problems.push({ tab: tabName, row, message: msg });
  const days = tab(daysCsv, ["day", "date"]);
  if (days) {
    info.tabs.days = true;
    days.forEach(r => {
      const k = dayKey(r.day); if (!k) return;
      const iso = parseDate(r.date);
      if (!iso) { if (val(r.day)) prob("Days", r._row, "Date for " + r.day + " is missing or not a date"); return; }
      info.days[k] = iso;
    });
  }
  const places = tab(placesCsv, ["code", "name", "address"]);
  if (places) {
    info.tabs.places = true;
    places.forEach(r => {
      const code = placeCode(r.code); if (!code) return;
      const name = val(r.name), addr = val(r.address);
      if (!name || !addr) { prob("Places", r._row, code + " needs a name and an address"); return; }
      info.places[code] = { code, name, addr, door: val(r.entrance), nameSr: val(r.nameserbian), doorSr: val(r.entranceserbian) };
    });
  }
  const evs = tab(eventsCsv, ["date", "start", "eventenglish", "place"]);
  if (evs) {
    info.tabs.events = true;
    evs.forEach(r => {
      const en = val(r.eventenglish), sr = val(r.eventserbian);
      if (!en && !sr) return;
      const date = parseDate(r.date), start = parseTime(r.start), end = parseTime(r.end), code = placeCode(r.place);
      const miss = [];
      if (!date) miss.push("Date"); if (start < 0) miss.push("Start");
      if (!code) miss.push("Place"); else if (!info.places[code]) miss.push("Place " + code + " (not on the Places tab)");
      if (miss.length) { prob("Events", r._row, (en || sr) + ": missing " + miss.join(", ")); return; }
      info.events.push({ id: "e" + r._row + "-" + date + "-" + start, row: r._row, date, start, end, place: code,
        title: { en: en || sr, sr: sr || en }, details: { en: val(r.detailsenglish), sr: val(r.detailsserbian) || val(r.detailsenglish) },
        shuttle: { en: val(r.shuttleenglish), sr: val(r.shuttleserbian) || val(r.shuttleenglish) }, srMissing: !sr });
    });
  }
  const ups = tab(updatesCsv, ["senddate", "messageenglish", "approved"]);
  if (ups) {
    info.tabs.updates = true;
    ups.forEach(r => {
      const txt = k => String(r[k] == null ? "" : r[k]).trim();
      const ten = txt("titleenglish"), men = txt("messageenglish"), tsr = txt("titleserbian"), msr = txt("messageserbian");
      if (!men && !msr) return;
      const ok = /^(yes|y|da|x|✓|✔|true|approved|odobreno)$/i.test(txt("approved"));
      /* "Days from start" (e.g. -3, 0, 2) counts from the first date on the Days tab, so the
         tournament-week messages move by themselves when the dates are set. A Send date wins. */
      /* "Last" (or "Last+1", "Last-1") counts from the last date instead, e.g. finals day and the day after */
      const ds = txt("daysfromstart").replace(/−/g, "-").replace(/\s+/g, "");
      const mS = /^([+-]?\d{1,2})$/.exec(ds), mE = /^last([+-]\d{1,2})?$/i.exec(ds);
      const rel = mS && firstDay(info) ? addDays(firstDay(info), +mS[1]) : mE && lastDay(info) ? addDays(lastDay(info), +(mE[1] || 0)) : "";
      const date = parseDate(r.senddate) || rel,
        t = val(r.sendtime) ? parseTime(r.sendtime) : 18 * 60;
      const gap = /\[[^\]]*\]/.test([ten, men, tsr, msr].join(" "));
      const label = (ten || men).slice(0, 40);
      /* a row that isn't ready still holds its date: a fact goes out then instead */
      const slot = { row: r._row, date, start: t < 0 ? 18 * 60 : t, approved: false, gap };
      if (!ok) { if (date) info.updates.push(slot); return; }
      const miss = [];
      if (!date) miss.push("Send date"); if (t < 0) miss.push("Send time"); if (!men) miss.push("Message (English)");
      if (miss.length) { prob("Updates", r._row, label + ": approved, but missing " + miss.join(", ") + ", so it won't go out"); if (date) info.updates.push(slot); return; }
      if (gap) { prob("Updates", r._row, label + ": approved, but still has a gap in [brackets], so it won't go out"); info.updates.push(slot); return; }
      info.updates.push({ row: r._row, date, start: t, approved: true,
        title: { en: ten, sr: msr ? tsr || ten : "" }, body: { en: men, sr: msr }, srMissing: !msr });
    });
  }
  const fx = tab(factsCsv, ["factenglish", "approved"]);
  if (fx) {
    info.tabs.facts = true;
    fx.forEach(r => {
      const en = String(r.factenglish == null ? "" : r.factenglish).trim(), sr = String(r.factserbian == null ? "" : r.factserbian).trim();
      if (!en) return;
      if (!/^(yes|y|da|x|✓|✔|true|approved|odobreno)$/i.test(String(r.approved || "").trim())) return;
      if (/\[[^\]]*\]/.test(en + " " + sr)) { prob("Facts", r._row, en.slice(0, 40) + ": approved, but still has a gap in [brackets], so it won't go out"); return; }
      info.facts.push({ row: r._row, key: "f|" + hashText(en), en, sr });
    });
  }
  const nw = tab(newsCsv, ["newsenglish", "approved"]);
  if (nw) {
    info.tabs.news = true;
    nw.forEach(r => {
      const en = String(r.newsenglish == null ? "" : r.newsenglish).trim(), sr = String(r.newsserbian == null ? "" : r.newsserbian).trim();
      if (!en && !sr) return;
      if (!/^(yes|y|da|x|✓|✔|true|approved|odobreno)$/i.test(String(r.approved || "").trim())) return;
      if (/\[[^\]]*\]/.test(en + " " + sr)) { prob("News", r._row, (en || sr).slice(0, 40) + ": approved, but still has a gap in [brackets], so it won't go out"); return; }
      info.news.push({ row: r._row, key: "n|" + hashText(en || sr), en, sr });
    });
  }
  return info;
}

/* the first tournament day: the earliest date on the Days tab */
export function firstDay(info) { const d = Object.values(info.days || {}).sort(); return d[0] || ""; }
export function lastDay(info) { const d = Object.values(info.days || {}).sort(); return d[d.length - 1] || ""; }
function addDays(iso, n) { const t = Date.parse(iso + "T12:00:00Z") + n * 864e5; return new Date(t).toISOString().slice(0, 10); }

/* What an update message adds from the sheet: today's gatherings, what changed in the
   Events and Places tabs since the last update went out, and approved lines from the News tab.
   base: the tabs as they were at the last update. prev: the read before this one; a change
   counts only once two reads in a row show it, so a row someone is still typing stays out. */
export function infoSnap(info) {
  const ev = {}, pl = {};
  (info.events || []).forEach(e => { ev[e.title.en.toLowerCase()] = { title: e.title, date: e.date, start: e.start, place: e.place }; });
  Object.keys(info.places || {}).forEach(c => { const p = info.places[c]; pl[c] = { name: p.name, nameSr: p.nameSr || "", addr: p.addr, door: p.door || "", doorSr: p.doorSr || "" }; });
  return { ev, pl };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function infoChanges(base, cur, prev) {
  const out = [];
  if (!base || !cur) return out;
  prev = prev || cur;
  Object.keys(cur.ev).forEach(k => {
    const e = cur.ev[k], b = base.ev[k];
    if (!same(e, prev.ev[k])) return;
    if (!b) out.push({ kind: "new", e });
    else if (b.date !== e.date || b.start !== e.start || b.place !== e.place) out.push({ kind: "moved", e });
  });
  Object.keys(base.ev).forEach(k => { if (!cur.ev[k] && !prev.ev[k]) out.push({ kind: "gone", e: base.ev[k] }); });
  Object.keys(cur.pl).forEach(c => {
    const p = cur.pl[c], b = base.pl[c];
    if (!b || !same(p, prev.pl[c])) return;
    if (b.addr !== p.addr) out.push({ kind: "addr", p });
    if (b.door !== p.door && p.door) out.push({ kind: "door", p });
  });
  return out;
}
const MONTH_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_SR = ["januar", "februar", "mart", "april", "maj", "jun", "jul", "avgust", "septembar", "oktobar", "novembar", "decembar"];
function dateTxt(iso, i) { const [, m, d] = iso.split("-").map(Number); return i ? d + ". " + MONTH_SR[m - 1] : MONTH_EN[m - 1] + " " + d; }
/* Latin text a Serbian phone keeps as written (English with no Serbian given) */
const KEEP = t => "\u2063" + t + "\u2063";
export function updateExtras(info, changes, news, today, after) {
  const ex = { en: [], sr: [] };
  const plName = (code, i) => { const p = info.places[code]; return p ? (i && p.nameSr ? p.nameSr : p.name) : code; };
  const todays = (info.events || []).filter(e => e.date === today && e.start >= after).sort((a, b) => a.start - b.start);
  [0, 1].forEach(i => {
    const L = i ? ex.sr : ex.en, lang = i ? "sr-Latn" : "en";
    if (todays.length) L.push(W.today_h[i] + " " + todays.map(e => fillW("today_l", i, { title: i ? e.title.sr : e.title.en, time: clock(e.start, lang), place: plName(e.place, i) })).join("; ") + ".");
    if (changes.length) {
      const lines = changes.slice(0, 4).map(c => {
        if (c.kind === "addr") return fillW("ch_addr", i, { place: i && c.p.nameSr ? c.p.nameSr : c.p.name, addr: c.p.addr });
        if (c.kind === "door") return fillW("ch_door", i, { place: i && c.p.nameSr ? c.p.nameSr : c.p.name, door: i && c.p.doorSr ? c.p.doorSr : c.p.door });
        const v = { title: i ? c.e.title.sr : c.e.title.en, date: dateTxt(c.e.date, i), time: clock(c.e.start, lang), place: plName(c.e.place, i) };
        return fillW(c.kind === "new" ? "ch_new" : c.kind === "moved" ? "ch_moved" : "ch_gone", i, v);
      });
      if (changes.length > 4) lines.push(W.ch_more[i]);
      L.push(W.changed_h[i] + " " + lines.join(" "));
    }
    /* a line typed in one language goes only in that language's part of the message */
    const nl = news.map(n => i ? n.sr : n.en).filter(Boolean);
    if (nl.length) L.push(W.news_h[i] + " " + nl.join(" "));
  });
  return ex;
}
function fillW(key, i, vars) { return W[key][i].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] == null ? "" : vars[k])); }

/* a short, steady id for a fact's English text, so moving rows doesn't resend it */
function hashText(t) {
  let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export const REMIND_BEFORE = 60, REMIND_LATEST = 30;   /* minutes: send from 60 down to 30 before the start */
const FINAL_STAGES = { championship: 1, "consolation-final": 1 };

/* What a game needs before anyone is reminded of it, or why it's held back */
export function gameWhen(g, info) {
  const date = info.days[dayKey(g.day)] || "", start = parseTime(g.time), code = placeCode(g.court), place = info.places[code];
  const miss = [];
  if (!val(g.day) || !date) miss.push(val(g.day) ? "date for " + g.day + " (Days tab)" : "Day");
  if (start < 0) miss.push("Time");
  if (!val(g.court)) miss.push("Court"); else if (!place) miss.push("place " + code + " (Places tab)");
  return miss.length ? { miss } : { at: chicagoMs(date, start), date, start, place };
}

/* Games and events whose reminder is due now and hasn't gone out.
   sent: {key: time} of reminders already sent. A moved game has a new key. */
export function dueReminders(cur, info, now, sent, ctx) {
  sent = sent || {}; ctx = ctx || {};
  const events = [], held = [];
  const due = at => at != null && now >= at - REMIND_BEFORE * 60000 && now < at - REMIND_LATEST * 60000;
  Object.keys(cur.games).forEach(id => {
    const g = cur.games[id];
    if (isFinal(g) || (!g.a && !g.b && !FINAL_STAGES[g.stage])) return;
    const w = gameWhen(g, info);
    if (w.miss) {
      /* only worth reporting when the game is close: a held reminder near game time is a real loss */
      const date = info.days[dayKey(g.day)], st = parseTime(g.time), at = date && st >= 0 ? chicagoMs(date, st) : null;
      if (at == null || due(at)) held.push({ id, div: g.div, miss: w.miss });
      return;
    }
    if (!due(w.at)) return;
    const key = "g|" + id + "|" + w.at + "|" + placeCode(g.court);
    if (sent[key]) return;
    events.push({ kind: "remind", key, id, div: g.div, a: g.a, b: g.b, day: g.day, time: g.time, court: g.court, at: w.at, start: w.start,
      stage: g.stage, final: !!FINAL_STAGES[g.stage], place: w.place,
      keys: [g.a, g.b].filter(Boolean).map(t => followKey(g.div, t)) });
  });
  /* countdown updates: approved rows go out at their send time (or within 6 hours after, if a check was missed).
     A row that isn't ready sends the next unused approved fact instead; with none left, nothing goes. */
  const usedFacts = {}, usedDays = {};
  (info.updates || []).forEach(u => {
    const at = chicagoMs(u.date, u.start);
    if (at == null || now < at || now >= at + 6 * 3600000) return;
    const key = "u|" + u.date + "|" + u.start + "|" + u.row;
    if (sent[key]) return;
    /* never two of these on one day: the first row for a date wins */
    const dayK = "d|" + u.date;
    if (sent[dayK] || usedDays[dayK]) return;
    /* the latest from the sheet rides along: today's gatherings, changes, approved news */
    const news = (info.news || []).filter(n => !sent[n.key]);
    const changes = infoChanges(ctx.base, infoSnap(info), ctx.prev);
    const extra = updateExtras(info, changes, news, u.date, u.start);
    const add = { extra, newsKeys: news.map(n => n.key), dayKey: dayK, changes: changes.length };
    if (u.approved) { usedDays[dayK] = 1; events.push(Object.assign({ kind: "news", key, at, title: u.title, body: u.body, row: u.row }, add)); return; }
    const f = (info.facts || []).find(x => !sent[x.key] && !usedFacts[x.key]);
    if (f) {
      usedFacts[f.key] = 1; usedDays[dayK] = 1;
      events.push(Object.assign({ kind: "news", key, factKey: f.key, at, row: u.row, factRow: f.row,
        title: { en: W.fact_t[0], sr: W.fact_t[1] },
        body: { en: W.fact_b[0] + " " + f.en, sr: f.sr ? W.fact_b[1] + " " + f.sr : "" } }, add));
      return;
    }
    /* no text ready and no fact left: send only if the sheet has something new to say */
    if (!extra.en.length) return;
    usedDays[dayK] = 1;
    events.push(Object.assign({ kind: "news", key, at, row: u.row, title: { en: W.latest_t[0], sr: W.latest_t[1] },
      body: { en: W.fact_b[0].replace(" Did you know?", ""), sr: W.fact_b[1].replace(" Da li ste znali?", "") } }, add));
  });
  info.events.forEach(e => {
    const at = chicagoMs(e.date, e.start);
    if (!due(at)) return;
    const key = "e|" + e.id + "|" + at;
    if (sent[key]) return;
    events.push(Object.assign({ kind: "event", key, at, placeInfo: info.places[e.place] }, e));
  });
  return { events, held };
}

/* where to tap: the app opens directions in the phone's maps app */
const dirUrl = (p, id) => "/?from=push" + (id ? "&game=" + encodeURIComponent(id) : "") + "&dir=" + encodeURIComponent(p.name + ", " + p.addr);
const pname = (p, lang) => lang === "en" || !p.nameSr ? p.name : (lang === "sr-Cyrl" ? toCyrillic(p.nameSr) : p.nameSr);
const pdoor = (p, lang) => { const d = lang === "en" || !p.doorSr ? p.door : (lang === "sr-Cyrl" ? toCyrillic(p.doorSr) : p.doorSr); return d || ""; };
function whereLines(ev, lang, withCourt) {
  const p = ev.place, out = [withCourt && ev.court ? say("place_b", { place: pname(p, lang), court: ev.court }, lang) : pname(p, lang), p.addr];
  if (pdoor(p, lang)) out.push(say("door_b", { door: pdoor(p, lang) }, lang));
  return out;
}
const stageWord = (st, lang) => say(st === "championship" ? "champ_w" : "conso_w", {}, lang);

export function remindMessage(ev, lang, followed) {
  const tbd = say("tbd", {}, lang), time = clock(ev.start, lang);
  const both = followed.length > 1;
  const title = both ? say("rem2_t", { a: ev.a, b: ev.b, time, div: ev.div }, lang)
                     : say("rem1_t", { t: followed[0], time, div: ev.div }, lang);
  const opp = both ? "" : (ev.a === followed[0] ? ev.b : ev.a) || tbd;
  const lines = (both ? [] : [say("vs_b", { opp }, lang)]).concat(whereLines(ev, lang, true));
  lines.push(say("tap_b", {}, lang));
  return { title, body: lines.join("\n"), tag: "g-" + ev.id, url: dirUrl(ev.place, ev.id) };
}
export function finalsMessage(list, lang) {
  const tbd = say("tbd", {}, lang), time = clock(list[0].start, lang);
  if (list.length === 1) {
    const ev = list[0];
    const lines = [(ev.a || tbd) + (lang === "en" ? " vs " : " – ") + (ev.b || tbd)].concat(whereLines(ev, lang, true));
    lines.push(say("tap_b", {}, lang));
    return { title: say("fin1_t", { div: ev.div, what: stageWord(ev.stage, lang), time }, lang), body: lines.join("\n"),
      tag: "g-" + ev.id, url: dirUrl(ev.place, ev.id) };
  }
  /* several finals at once: one alert that names every one of them */
  const lines = list.map(ev => say("fin_line", { div: ev.div, what: stageWord(ev.stage, lang), a: ev.a || tbd, b: ev.b || tbd,
    where: ev.court ? say("place_b", { place: pname(ev.place, lang), court: ev.court }, lang) : pname(ev.place, lang) }, lang));
  return { title: say("finN_t", { n: list.length, time }, lang), body: lines.join("\n"), tag: "finals-" + list[0].at, url: "/?from=push#finals" };
}
export function championsMessage(list, lang) {
  const lines = list.map(ev => say((ev.stage === "championship" ? "champ" : "conso") + (ev.noScore ? "_ns" : "_line"), ev, lang));
  return { title: say("champsN_t", { n: list.length }, lang), body: lines.join("\n"), tag: "champs-" + list.map(e => e.id).join("-").slice(0, 60), url: "/?from=push#finals" };
}
export function eventRemindMessage(ev, lang) {
  const conv = s => lang === "sr-Cyrl" ? toCyrillic(s) : s;
  const pick = o => conv(lang === "en" ? o.en : o.sr);
  const time = clock(ev.start, lang) + (ev.end >= 0 ? "–" + clock(ev.end, lang) : "");
  const p = ev.placeInfo, lines = [pname(p, lang), p.addr];
  if (pdoor(p, lang)) lines.push(say("door_b", { door: pdoor(p, lang) }, lang));
  if (pick(ev.details)) lines.push(pick(ev.details));
  if (pick(ev.shuttle)) lines.push(say("shuttle_b", { s: pick(ev.shuttle) }, lang));
  lines.push(say("tapev_b", {}, lang));
  return { title: say("ev_t", { title: pick(ev.title), time }, lang), body: lines.join("\n"), tag: "ev-" + ev.id, url: dirUrl(p) };
}

/* ---------- which notifications one subscriber gets for one batch ---------- */
/* Stevo's rule (Dec 30): game reminders, final scores, finals and champions are in English for
   everyone; updates, daily messages, news, facts and gatherings carry English and then Serbian
   (Latin script) in one message, whatever language the phone picked. */
const SR_ONLY_TEXT = t => String(t || "").replace(/^[^A-Za-zČĆŽŠĐčćžšđ0-9"„]+/, "");
const MAX_BODY = 2400;
function capBody(b) { return b.length > MAX_BODY ? b.slice(0, MAX_BODY - 1).replace(/\s+\S*$/, "") + "…" : b; }
function bothNews(ev) {
  const en = eventMessage(ev, "en");
  const hasSr = !!(ev.body && ev.body.sr);
  const srExtra = ev.extra ? ev.extra.sr : [];
  let sr = "";
  if (hasSr) sr = SR_ONLY_TEXT(ev.title && ev.title.sr) + "\n" + eventMessage(ev, "sr-Latn").body;
  else if (srExtra.length) sr = srExtra.join("\n\n");
  return { title: en.title, body: capBody(en.body + (sr ? "\n\n" + sr : "")), tag: en.tag, url: "/?from=push&note=1" };
}
function bothEvent(ev) {
  const en = eventRemindMessage(ev, "en");
  if (ev.srMissing) return en;
  const time = clock(ev.start, "sr-Latn") + (ev.end >= 0 ? "–" + clock(ev.end, "sr-Latn") : "");
  const p = ev.placeInfo, lines = [SR_ONLY_TEXT(say("ev_t", { title: ev.title.sr, time }, "sr-Latn")), pname(p, "sr-Latn")];
  if (pdoor(p, "sr-Latn")) lines.push(say("door_b", { door: pdoor(p, "sr-Latn") }, "sr-Latn"));
  if (ev.details && ev.details.sr) lines.push(ev.details.sr);
  if (ev.shuttle && ev.shuttle.sr) lines.push(say("shuttle_b", { s: ev.shuttle.sr }, "sr-Latn"));
  return Object.assign({}, en, { body: capBody(en.body + "\n\n" + lines.join("\n")) });
}

export function messagesFor(sub, events) {
  const lang = "en";   /* game alerts: English for everyone (see above) */
  const topics = {}; TOPICS.forEach(t => { topics[t] = !(sub.topics && sub.topics[t] === false); });
  const follows = new Set(sub.follows || []);
  const out = [];
  /* next games already told inside a result message: don't repeat them as "next game set" */
  const told = new Set();
  const mine = ev => (ev.keys || []).filter(k => follows.has(k)).map(k => k.slice(k.indexOf("|") + 1));
  /* games this phone hears about in this batch, so no game is told twice */
  const covered = new Set();
  /* 1. one hour before a followed team plays */
  events.forEach(ev => {
    if (ev.kind !== "remind" || !topics.remind) return;
    const f = mine(ev); if (!f.length) return;
    covered.add(ev.id);
    out.push(Object.assign(remindMessage(ev, lang, f), { kind: "remind", urgency: "high", ttl: 45 * 60 }));
  });
  /* 2. finals in every division, for everyone with alerts on: one alert per start time */
  if (topics.finals) {
    const groups = {};
    events.forEach(ev => { if (ev.kind === "remind" && ev.final && !covered.has(ev.id)) (groups[ev.at] = groups[ev.at] || []).push(ev); });
    Object.keys(groups).sort().forEach(at => {
      const list = groups[at].sort((x, y) => x.div.localeCompare(y.div) || (x.stage === "championship" ? -1 : 1));
      list.forEach(ev => covered.add(ev.id));
      out.push(Object.assign(finalsMessage(list, lang), { kind: "finals", urgency: "high", ttl: 45 * 60 }));
    });
  }
  /* 3. final scores of followed teams */
  const done = new Set();
  events.forEach(ev => {
    if (ev.kind !== "result" || !topics.results) return;
    const f = mine(ev); if (!f.length) return;
    done.add(ev.id);
    f.forEach(t => { const n = ev.next && ev.next[t]; if (n) told.add(n.id + "|" + t); });
    out.push(Object.assign(eventMessage(ev, lang, f), { kind: "result", urgency: "high", ttl: 6 * 3600 }));
  });
  /* 4. new champions anywhere (not a correction), together in one alert when several are decided at once */
  if (topics.finals) {
    const champs = events.filter(ev => ev.kind === "result" && FINAL_STAGES[ev.stage] && !ev.corrected && !done.has(ev.id));
    if (champs.length === 1) out.push(Object.assign(eventMessage(champs[0], lang, []), { kind: "result", urgency: "high", ttl: 6 * 3600 }));
    else if (champs.length > 1) out.push(Object.assign(championsMessage(champs, lang), { kind: "result", urgency: "high", ttl: 6 * 3600 }));
  }
  /* 5. ceremonies and gatherings */
  events.forEach(ev => {
    if (ev.kind === "event" && topics.events) out.push(Object.assign(bothEvent(ev), { kind: "event", urgency: "high", ttl: 3600 }));
  });
  /* 6. announcements, and moved games (a game reminded in this batch already shows its new time) */
  events.forEach(ev => {
    if (ev.kind === "news") { if (topics.news) out.push(Object.assign(bothNews(ev), { kind: "news", urgency: "high", ttl: 24 * 3600 })); return; }
    if (ev.kind !== "sched" || !topics.sched) return;
    const f = mine(ev); if (!f.length || covered.has(ev.id)) return;
    out.push(Object.assign(eventMessage(ev, lang, f), { kind: ev.kind, urgency: "normal", ttl: 6 * 3600 }));
  });
  /* a flood of results and changes for one phone becomes one summary; reminders, events and news stay whole */
  const whole = out.filter(m => m.kind === "news" || m.kind === "remind" || m.kind === "finals" || m.kind === "event");
  const rest = out.filter(m => whole.indexOf(m) < 0);
  if (rest.length > 3) {
    const sum = { kind: "summary", title: say("more_t", { n: rest.length }, lang),
      body: rest.map(m => m.body.split("\n")[0]).slice(0, 6).join("\n"), tag: "summary", urgency: "high", ttl: 6 * 3600 };
    return whole.concat([sum]);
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
  /* a plain label for the organizers' device list ("iPhone app", "Android"), nothing that identifies a person */
  const dev = /^(iPhone|iPad|Android|Windows|Mac|Linux|Other)( app)?$/.test(body.dev || "") ? body.dev : "Other";
  return { follows: Array.from(new Set(follows)), topics, lang, dev };
}

/* minute-by-minute checks during the tournament; every 10 minutes the rest of the year */
export function shouldCheck(now) {
  const d = new Date(now), t = d.getTime();
  if (t >= Date.parse(TOURNEY_START) && t < Date.parse(TOURNEY_END)) return true;
  return d.getUTCMinutes() % 10 === 0;
}
