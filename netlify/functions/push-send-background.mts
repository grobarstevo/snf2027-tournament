/* SNF 2027 push notifications: the sender. A background function (up to 15
   minutes), so a batch can reach thousands of phones. Only the other push
   functions can start it: they send the secret kept in the push store. */
import type { Config } from "@netlify/functions";
import { store, internalSecret, sameSecret, fanOut, writeLog } from "../push-lib/server.mjs";

export default async (req: Request) => {
  if (req.method !== "POST") return;
  if (!sameSecret(req.headers.get("x-snf-secret"), await internalSecret())) { console.log("sender: bad secret"); return; }
  let body: any = {};
  try { body = await req.json(); } catch (e) { return; }
  if (typeof body.job !== "string" || !/^[\w-]+$/.test(body.job)) return;
  const s = store(), key = "jobs/" + body.job;
  const job = await s.get(key, { type: "json" }) as any;
  if (!job) return;
  await s.delete(key);   /* claim it first so a retry can't send twice */
  const tally = await fanOut(job.events || []);
  const kinds: Record<string, number> = {};
  (job.events || []).forEach((e: any) => { kinds[e.kind] = (kinds[e.kind] || 0) + 1; });
  const entry = { at: Date.now(), queued: job.at, note: job.note, kinds, ...tally,
    sample: (job.events || []).slice(0, 3).map((e: any) => e.kind === "news" ? (e.body && e.body.en) : [e.kind, e.id, e.div].join(" ")) };
  await writeLog(entry);
  console.log("sent", JSON.stringify(entry));
};

export const config: Config = { background: true, path: "/api/push-sender" };
