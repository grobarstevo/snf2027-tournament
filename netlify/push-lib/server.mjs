/* ============================================================================
   SNF 2027 push notifications: storage and sending (Netlify Blobs + Web Push).
   ----------------------------------------------------------------------------
   Store "snf-push" (site-wide, persists across deploys):
     subs/<sha256 of endpoint>  {sub, follows, topics, lang, dev, created, updated}
     dead/<sha256 of endpoint>  a push address the phone's push service said is gone (404/410):
                                never signed up again, so the app makes a fresh one
     state/info                 the Days, Places, Events, Updates, Facts and News tabs (read every 10 minutes)
     state/infoBase             Events and Places as they were at the last update (for "What's changed")
     state/infoPrev             the sheet read before the current one
     state/reminded             reminders, countdown updates and facts already sent, so none goes out twice
     state/vapid                the VAPID key pair, made once on first use
     state/secret               a random secret the functions use to call each other
     state/last                 the last snapshot of the sheet (for diffs)
     state/check                when and how the last sheet check went
     jobs/<id>                  a batch of events waiting to be sent
     log/<time>                 what each batch sent (last few kept)
   No names, emails or accounts: a subscriber is a browser push address plus
   the teams and topics it picked.
   ========================================================================== */
import { getStore } from "@netlify/blobs";
import * as webpush from "web-push";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { SHEET_ID, buildTournament, snapshot, diff, messagesFor, testMessage, parseInfo, dueReminders, infoSnap } from "./notify.mjs";

export const SUBJECT = "https://snf2027.netlify.app";
const STORE = "snf-push";
export const store = () => getStore({ name: STORE, consistency: "strong" });

export const subId = endpoint => createHash("sha256").update(endpoint).digest("hex").slice(0, 40);

export async function vapidKeys() {
  const s = store();
  let k = await s.get("state/vapid", { type: "json" });
  if (k && k.publicKey && k.privateKey) return k;
  const fresh = webpush.generateVAPIDKeys();
  await s.setJSON("state/vapid", fresh, { onlyIfNew: true });
  k = await s.get("state/vapid", { type: "json" });   /* whoever wrote first wins */
  return k;
}

export async function internalSecret() {
  const s = store();
  let v = await s.get("state/secret");
  if (v) return v;
  await s.set("state/secret", randomBytes(24).toString("hex"), { onlyIfNew: true });
  return s.get("state/secret");
}

export function sameSecret(a, b) {
  const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || ""));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}

/* ---------- sending ---------- */
export async function sendOne(rec, msg, keys) {
  const payload = JSON.stringify({ title: msg.title, body: msg.body, tag: msg.tag, url: msg.url || "/?from=push" });
  try {
    await webpush.sendNotification(rec.sub, payload, {
      vapidDetails: { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: msg.ttl || 6 * 3600, urgency: msg.urgency || "normal"
    });
    return "sent";
  } catch (e) {
    const code = e && e.statusCode;
    if (code === 404 || code === 410) return "gone";      /* the phone unsubscribed or reinstalled */
    console.log("push failed", code || "", (e && e.body) || (e && e.message) || e);
    return "failed";
  }
}

async function eachLimit(items, n, fn) {
  let i = 0;
  const run = async () => { while (i < items.length) { const x = items[i++]; await fn(x); } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
}

export async function allSubIds() {
  const { blobs } = await store().list({ prefix: "subs/" });
  return blobs.map(b => b.key);
}

/* The push service says this address is gone: forget it, and remember that it is gone,
   so a phone that sends it again is told to make a new one instead of looking signed up. */
export async function markDead(id) {
  const s = store();
  await s.delete("subs/" + id);
  await s.setJSON("dead/" + id, { at: Date.now() });
}
export async function isDead(id) { return !!(await store().get("dead/" + id)); }

/* Send one batch of events to everyone who asked for them. */
export async function fanOut(events) {
  const s = store(), keys = await vapidKeys(), ids = await allSubIds();
  const tally = { subscribers: ids.length, phones: 0, sent: 0, gone: 0, failed: 0 };
  await eachLimit(ids, 25, async key => {
    const rec = await s.get(key, { type: "json" });
    if (!rec || !rec.sub) return;
    const msgs = messagesFor(rec, events);
    if (!msgs.length) return;
    tally.phones++;
    for (const m of msgs) {
      const r = await sendOne(rec, m, keys);
      tally[r]++;
      if (r === "gone") { await markDead(key.slice(5)); break; }
    }
  });
  return tally;
}

/* ---------- jobs: the sheet check (or an announcement) hands a batch to the background sender ---------- */
export async function queueJob(events, origin, note) {
  const s = store(), id = Date.now() + "-" + randomBytes(4).toString("hex");
  await s.setJSON("jobs/" + id, { events, note: note || "", at: Date.now() });
  const secret = await internalSecret();
  const res = await fetch(origin.replace(/\/$/, "") + "/api/push-sender", {
    method: "POST", headers: { "content-type": "application/json", "x-snf-secret": secret },
    body: JSON.stringify({ job: id })
  }).catch(e => ({ ok: false, status: String(e && e.message || e) }));
  return { id, started: !!(res && (res.ok || res.status === 202)), status: res && res.status };
}

export async function writeLog(entry) {
  const s = store();
  await s.setJSON("log/" + String(9e15 - Date.now()).padStart(16, "0"), entry);   /* newest first when listed */
  const { blobs } = await s.list({ prefix: "log/" });
  const old = blobs.map(b => b.key).sort().slice(30);
  await Promise.all(old.map(k => s.delete(k)));
}

export async function recentLog(n) {
  const s = store(), { blobs } = await s.list({ prefix: "log/" });
  const keys = blobs.map(b => b.key).sort().slice(0, n || 10);
  return Promise.all(keys.map(k => s.get(k, { type: "json" })));
}

/* ---------- the sheet check ---------- */
function gviz(tab) {
  return "https://docs.google.com/spreadsheets/d/" + SHEET_ID + "/gviz/tq?tqx=out:csv&headers=1&sheet=" + encodeURIComponent(tab);
}
async function fetchTab(tab) {
  const r = await fetch(gviz(tab), { cache: "no-store" });
  if (!r.ok) throw new Error(tab + " tab: HTTP " + r.status);
  const t = await r.text();
  if (!t || /^\s*<(!doctype|html)/i.test(t)) throw new Error(tab + " tab: not shared as CSV");
  return t;
}

/* The Days, Places, Events and Updates tabs change rarely: read them every 10 minutes and keep a copy.
   A tab that isn't there yet just means no reminders for what it would describe. */
async function readInfo(force) {
  const s = store(), old = await s.get("state/info", { type: "json" });
  if (!force && old && old.at && Date.now() - old.at < 10 * 60000) return old;
  const get = tab => fetchTab(tab).catch(() => "");
  const [d, p, e, u, f, n] = await Promise.all([get("Days"), get("Places"), get("Events"), get("Updates"), get("Facts"), get("News")]);
  const info = Object.assign(parseInfo(d, p, e, u, f, n), { at: Date.now() });
  if (old) await s.setJSON("state/infoPrev", infoSnap(old));   /* the read before: a change must show in two reads in a row */
  await s.setJSON("state/info", info);
  return info;
}

/* Read the sheet, compare with the last check, queue notifications.
   opts.reset: take the sheet as it is now as the new starting point, send nothing. */
export async function checkSheet(origin, opts) {
  opts = opts || {};
  const s = store(), started = Date.now();
  let result;
  try {
    const [g, t] = await Promise.all([fetchTab("Games"), fetchTab("Teams")]);
    const tour = buildTournament(g, t);
    if (tour.missingColumns && tour.missingColumns.length) throw new Error("sheet is missing " + tour.missingColumns.join(", "));
    if (!tour.games.length) throw new Error("no games in the sheet");
    const cur = snapshot(tour);
    const prev = opts.reset ? null : await s.get("state/last", { type: "json" });
    const d = diff(prev, cur);
    await s.setJSON("state/last", cur);
    /* reminders: games and gatherings starting in about an hour */
    const info = await readInfo(!!opts.reset);
    const sent = (await s.get("state/reminded", { type: "json" })) || {};
    /* base: the Events and Places tabs as they were when the last update went out */
    let base = await s.get("state/infoBase", { type: "json" });
    if (!base && !opts.reset) { base = infoSnap(info); await s.setJSON("state/infoBase", base); }
    const prev = await s.get("state/infoPrev", { type: "json" });
    const r = dueReminders(cur, info, Date.now(), sent, { base, prev });
    const events = d.events.concat(opts.reset ? [] : r.events);
    if (r.events.length && !opts.reset) {
      /* facts that went out are kept for good, so none is sent twice; the rest is kept 3 days */
      const keep = {}; Object.keys(sent).forEach(k => { if (k.startsWith("f|") || k.startsWith("n|") || Date.now() - sent[k] < 3 * 864e5) keep[k] = sent[k]; });
      let upd = false;
      r.events.forEach(e => {   /* marked before sending, so a retry can't send twice */
        keep[e.key] = Date.now(); if (e.factKey) keep[e.factKey] = Date.now();
        if (e.dayKey) { keep[e.dayKey] = Date.now(); upd = true; }
        (e.newsKeys || []).forEach(k => { keep[k] = Date.now(); });
      });
      await s.setJSON("state/reminded", keep);
      if (upd) await s.setJSON("state/infoBase", infoSnap(info));   /* the next update reports changes from here */
    }
    result = { ok: true, games: tour.games.length, events: events.length, reminders: opts.reset ? 0 : r.events.length,
      bulk: d.bulk || "", found: d.found || 0, held: r.held.length, heldSample: r.held.slice(0, 5),
      infoProblems: (info.problems || []).slice(0, 10), tabs: info.tabs,
      factsLeft: (info.facts || []).filter(f => !sent[f.key]).length };
    if (events.length) {
      const job = await queueJob(events, origin, "sheet");
      result.job = job;
    }
  } catch (e) {
    result = { ok: false, error: String(e && e.message || e) };
  }
  result.at = started; result.ms = Date.now() - started;
  await s.setJSON("state/check", result);
  return result;
}

export { messagesFor, testMessage };
