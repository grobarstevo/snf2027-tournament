/* SNF 2027 push notifications: the endpoints the app and the announcement page call.
     GET  /api/push/key          public VAPID key for subscribing
     POST /api/push/subscribe    save a phone's teams, topics and language
     POST /api/push/unsubscribe  forget a phone
     POST /api/push/test         send one test notification to that phone
     POST /api/push/status       is this phone's push address still signed up (or gone)?
     POST /api/push/move         the browser changed the push address by itself: move the choices over
     POST /api/push/dryrun       made-up games and a made-up time in, the alerts that would go out back.
                                 Sends nothing and saves nothing (for testing on a preview)
   Organizer only (needs ANNOUNCE_KEY, set in Netlify > Environment variables):
     POST /api/push/announce     send an announcement to everyone who wants them
     POST /api/push/stats        subscriber counts, signed-up devices, last sheet check, recent sends
     POST /api/push/check        check the sheet now (or start over with reset)   */
import type { Config, Context } from "@netlify/functions";
import { store, subId, vapidKeys, sendOne, queueJob, checkSheet, allSubIds, recentLog, sameSecret, markDead, isDead } from "../push-lib/server.mjs";
import { cleanSubscription, cleanPrefs, testMessage, buildTournament, snapshot, diff, parseInfo, dueReminders, messagesFor, infoSnap } from "../push-lib/notify.mjs";

const json = (o: unknown, status = 200) => Response.json(o, { status, headers: { "cache-control": "no-store" } });

function organizer(body: any) {
  const key = Netlify.env.get("ANNOUNCE_KEY") || "";
  if (!key) return json({ ok: false, error: "not-set-up" }, 503);
  if (!sameSecret(body && body.key, key)) return json({ ok: false, error: "wrong-key" }, 403);
  return null;
}

export default async (req: Request, context: Context) => {
  const action = (new URL(req.url).pathname.split("/").pop() || "").toLowerCase();
  const origin = new URL(req.url).origin;
  const s = store();

  if (req.method === "GET") {
    if (action !== "key") return json({ ok: false }, 404);
    const k = await vapidKeys();
    return json({ publicKey: k.publicKey });
  }
  if (req.method !== "POST") return json({ ok: false }, 405);
  let body: any = {};
  try { body = await req.json(); } catch (e) { return json({ ok: false, error: "bad-json" }, 400); }

  if (action === "subscribe") {
    const sub = cleanSubscription(body.subscription);
    if (!sub) return json({ ok: false, error: "bad-subscription" }, 400);
    const prefs = cleanPrefs(body);
    /* an address the push service already called gone would never ring: the app makes a new one */
    if (await isDead(subId(sub.endpoint))) return json({ ok: false, error: "gone" }, 410);
    const key = "subs/" + subId(sub.endpoint);
    const old = await s.get(key, { type: "json" }) as any;
    /* the browser can hand out a new push address: move the old record over */
    if (body.oldEndpoint && typeof body.oldEndpoint === "string" && body.oldEndpoint !== sub.endpoint) await s.delete("subs/" + subId(body.oldEndpoint));
    await s.setJSON(key, { sub, ...prefs, created: (old && old.created) || Date.now(), updated: Date.now() });
    return json({ ok: true, follows: prefs.follows.length });
  }
  if (action === "unsubscribe") {
    if (typeof body.endpoint !== "string") return json({ ok: false }, 400);
    await s.delete("subs/" + subId(body.endpoint));
    return json({ ok: true });
  }
  if (action === "test") {
    if (typeof body.endpoint !== "string") return json({ ok: false }, 400);
    const key = "subs/" + subId(body.endpoint);
    const rec = await s.get(key, { type: "json" }) as any;
    if (!rec) return json({ ok: false, error: "not-subscribed" }, 404);
    if (rec.lastTest && Date.now() - rec.lastTest < 15000) return json({ ok: false, error: "too-soon" }, 429);
    rec.lastTest = Date.now();
    await s.setJSON(key, rec);
    const r = await sendOne(rec, testMessage(rec), await vapidKeys());
    if (r === "gone") { await markDead(subId(body.endpoint)); return json({ ok: false, error: "gone" }, 410); }
    return json({ ok: r === "sent", result: r });
  }
  if (action === "status") {
    if (typeof body.endpoint !== "string") return json({ ok: false }, 400);
    const id = subId(body.endpoint);
    if (await isDead(id)) return json({ ok: false, known: false, dead: true });
    const rec = await s.get("subs/" + id, { type: "json" }) as any;
    return json({ ok: !!rec, known: !!rec, dead: false, follows: rec ? (rec.follows || []).length : 0, lang: rec ? rec.lang : null });
  }
  if (action === "move") {
    const sub = cleanSubscription(body.subscription);
    if (!sub || typeof body.oldEndpoint !== "string") return json({ ok: false }, 400);
    const oldKey = "subs/" + subId(body.oldEndpoint), rec = await s.get(oldKey, { type: "json" }) as any;
    if (!rec) return json({ ok: false, error: "not-subscribed" }, 404);
    await s.setJSON("subs/" + subId(sub.endpoint), Object.assign(rec, { sub, updated: Date.now() }));
    if (body.oldEndpoint !== sub.endpoint) await s.delete(oldKey);
    return json({ ok: true });
  }
  if (action === "dryrun") {
    /* made-up games in, the alerts out: nothing is sent and nothing is stored */
    const txt = (x: any) => (typeof x === "string" ? x.slice(0, 120000) : "");
    const at = Date.parse(String(body.at || ""));
    if (!txt(body.games) || !txt(body.teams) || isNaN(at)) return json({ ok: false, error: "needs games, teams and at" }, 400);
    const cur = snapshot(buildTournament(txt(body.games), txt(body.teams)));
    const prev = txt(body.before) ? snapshot(buildTournament(txt(body.before), txt(body.teams))) : null;
    const info = parseInfo(txt(body.days), txt(body.places), txt(body.events), txt(body.updates), txt(body.facts), txt(body.news));
    /* eventsBefore / placesBefore: the tabs as they were at the last update, to show "What's changed" */
    const base = (txt(body.eventsBefore) || txt(body.placesBefore))
      ? infoSnap(parseInfo(txt(body.days), txt(body.placesBefore) || txt(body.places), txt(body.eventsBefore) || txt(body.events))) : null;
    const d = prev ? diff(prev, cur) : { events: [] as any[], bulk: "" };
    const r = dueReminders(cur, info, at, {}, { base });
    const events = d.events.concat(r.events);
    const who = Array.isArray(body.phones) ? body.phones.slice(0, 6) : [{ follows: [], lang: "en" }];
    const phones = who.map((p: any) => {
      const pr = cleanPrefs(p || {});
      return { follows: pr.follows, topics: pr.topics, lang: pr.lang, alerts: messagesFor(pr, events).map(m => ({ kind: m.kind, title: m.title, body: m.body, tag: m.tag, url: m.url || "/?from=push" })) };
    });
    return json({ ok: true, reminders: r.events.length, held: r.held.slice(0, 20), infoProblems: info.problems, tabs: info.tabs, phones });
  }

  /* ---------- organizer ---------- */
  const deny = organizer(body);
  if (deny) return deny;

  if (action === "announce") {
    const t = (x: any) => (typeof x === "string" ? x.trim().slice(0, 300) : "");
    const ev = { kind: "news", at: Date.now(),
      title: { en: t(body.titleEn), sr: t(body.titleSr) || t(body.titleEn) },
      body: { en: t(body.bodyEn), sr: t(body.bodySr) || t(body.bodyEn) } };
    if (!ev.body.en && !ev.body.sr) return json({ ok: false, error: "empty" }, 400);
    if (!ev.body.en) ev.body.en = ev.body.sr;
    const ids = await allSubIds();
    if (body.dryRun) return json({ ok: true, subscribers: ids.length });
    const job = await queueJob([ev], origin, "announcement");
    return json({ ok: job.started, subscribers: ids.length, job });
  }
  if (action === "check") {
    return json(await checkSheet(origin, { reset: !!body.reset }));
  }
  if (action === "stats") {
    const ids = await allSubIds();
    const recs = (await Promise.all(ids.map(k => s.get(k, { type: "json" })))).filter(Boolean) as any[];
    const teams: Record<string, number> = {};
    const topics = { remind: 0, results: 0, sched: 0, finals: 0, events: 0, news: 0 } as Record<string, number>;
    const langs: Record<string, number> = {};
    recs.forEach(r => {
      (r.follows || []).forEach((f: string) => { teams[f] = (teams[f] || 0) + 1; });
      Object.keys(topics).forEach(k => { if (!(r.topics && r.topics[k] === false)) topics[k]++; });
      langs[r.lang || "en"] = (langs[r.lang || "en"] || 0) + 1;
    });
    const top = Object.keys(teams).sort((a, b) => teams[b] - teams[a]).slice(0, 25).map(k => ({ team: k, phones: teams[k] }));
    /* every signed-up device, newest first: what it is, its language, how many teams, when it last checked in */
    const devices = recs.map(r => ({ dev: r.dev || "Other", lang: r.lang || "en", follows: (r.follows || []).length,
      created: r.created || 0, updated: r.updated || 0 })).sort((a, b) => b.updated - a.updated).slice(0, 300);
    const gone = (await s.list({ prefix: "dead/" })).blobs.length;
    return json({ ok: true, subscribers: recs.length, topics, langs, top, devices, gone,
      lastCheck: await s.get("state/check", { type: "json" }), recent: await recentLog(10) });
  }
  return json({ ok: false }, 404);
};

export const config: Config = {
  path: "/api/push/:action",
  method: ["GET", "POST"],
  rateLimit: { windowLimit: 40, windowSize: 60, aggregateBy: ["ip", "domain"] }
};
