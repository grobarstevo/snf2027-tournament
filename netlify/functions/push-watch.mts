/* SNF 2027 push notifications: the sheet watcher.
   Runs every minute (cron in UTC). During the tournament (TOURNEY_START to
   TOURNEY_END in push-lib/notify.mjs) it reads the sheet every minute; the rest
   of the year every 10 minutes, so practice entries still notify. New results,
   schedule changes and newly set games go to the background sender. */
import type { Config, Context } from "@netlify/functions";
import { checkSheet } from "../push-lib/server.mjs";
import { shouldCheck } from "../push-lib/notify.mjs";

export default async (req: Request, context: Context) => {
  if (!shouldCheck(Date.now())) return;
  const origin = Netlify.env.get("URL") || (context.site && context.site.url) || "https://snf2027.netlify.app";
  const r = await checkSheet(origin);
  if (!r.ok || r.events || r.bulk) console.log("sheet check", JSON.stringify(r));
};

export const config: Config = { schedule: "* * * * *" };
