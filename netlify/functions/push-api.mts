/* SNF 2027 push notifications: the endpoints the app and the announcement page call.
     GET  /api/push/key          public VAPID key for subscribing
     POST /api/push/subscribe    save a phone's teams, topics and language
     POST /api/push/unsubscribe  forget a phone
     POST /api/push/test         send one test notification to that phone
   Organizer only (needs ANNOUNCE_KEY, set in Netlify > Environment variables):
     POST /api/push/announce     send an announcement to everyone who wants them
     POST /api/push/stats        subscriber counts, last sheet check, recent sends
     POST /api/push/check        check the sheet now (or start over with reset)   */
import type { Config, Context } from "@netlify/functions";
import { store, subId, vapidKeys, sendOne, queueJob, checkSheet, allSubIds, recentLog, sameSecret } from "../push-lib/server.mjs";
import { cleanSubscription, cleanPrefs, testMessage } from "../push-lib/notify.mjs";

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
    if (r === "gone") await s.delete(key);
    return json({ ok: r === "sent", result: r });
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
    const topics = { results: 0, sched: 0, news: 0 } as Record<string, number>;
    const langs: Record<string, number> = {};
    recs.forEach(r => {
      (r.follows || []).forEach((f: string) => { teams[f] = (teams[f] || 0) + 1; });
      Object.keys(topics).forEach(k => { if (r.topics && r.topics[k]) topics[k]++; });
      langs[r.lang || "en"] = (langs[r.lang || "en"] || 0) + 1;
    });
    const top = Object.keys(teams).sort((a, b) => teams[b] - teams[a]).slice(0, 25).map(k => ({ team: k, phones: teams[k] }));
    return json({ ok: true, subscribers: recs.length, topics, langs, top,
      lastCheck: await s.get("state/check", { type: "json" }), recent: await recentLog(10) });
  }
  return json({ ok: false }, 404);
};

export const config: Config = {
  path: "/api/push/:action",
  method: ["GET", "POST"],
  rateLimit: { windowLimit: 40, windowSize: 60, aggregateBy: ["ip", "domain"] }
};
