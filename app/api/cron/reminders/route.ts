import { paymentsDue } from "@/app/lib/core/card-plaid";
import { isoDate } from "@/app/lib/core/dates";
import { loadCardPlaidData } from "@/app/lib/finance-data";
import { indexPortfolio } from "@/app/lib/core/model";
import { dailyReminder } from "@/app/lib/core/reminders";
import { loadPortfolio } from "@/app/lib/data";
import { loadServerBankLogins } from "@/db/plaid";
import { sendPush } from "@/db/push";
import { adminClient, errorMessage, householdToday, isCronRequest } from "@/db/storage";
import type { SupabaseClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

/** Builds and sends one household's reminder for `today`, unless it already went out (or `force`). */
async function remindHousehold(db: SupabaseClient, householdId: string, today: Date, force: boolean) {
  const sentOn = isoDate(today);
  const portfolio = indexPortfolio(await loadPortfolio(db, householdId));
  // Payments due on Plaid-linked cards. If those can't be loaded, the card reminders still go
  // out and the error is logged and reported here.
  let paymentsError: string | undefined;
  // The service-role client reads logins from plaid_items (the member-only view returns nothing).
  const payments = await loadCardPlaidData({ db, householdId }, { today: sentOn, logins: loadServerBankLogins({ db, householdId }) })
    .then((plaid) => paymentsDue(portfolio, plaid, today))
    .catch((reason: unknown) => {
      console.error("Reminders: couldn't load payments due", householdId, reason);
      paymentsError = errorMessage(reason, "Couldn't load payments due");
      return [];
    });
  const extra = paymentsError ? { paymentsError } : {};
  const reminder = dailyReminder(portfolio, today, payments);
  if (!reminder) return { householdId, sent: 0, reason: "nothing due", ...extra };
  const { data: logged, error: logError } = await db.from("reminder_log").select("sent_on").eq("household_id", householdId).eq("sent_on", sentOn).maybeSingle();
  if (logError) return { householdId, sent: 0, error: `Couldn't read the reminder log: ${logError.message}`, ...extra };
  if (logged && !force) return { householdId, sent: 0, reason: "already sent today", ...extra };
  const { data: subscriptions, error: subscriptionsError } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("household_id", householdId);
  if (subscriptionsError) return { householdId, sent: 0, error: `Couldn't load devices: ${subscriptionsError.message}`, ...extra };
  const devices = await sendPush(db, subscriptions || [], { title: reminder.title, body: reminder.body, tag: `cardfolio-${sentOn}` });
  const { error: saveError } = await db.from("reminder_log").upsert({ household_id: householdId, sent_on: sentOn, summary: reminder.lines.join("\n"), devices });
  if (saveError) console.error("Reminders: couldn't save the reminder log", householdId, saveError);
  return { householdId, sent: devices, lines: reminder.lines.length, ...extra, ...(saveError ? { logError: saveError.message } : {}) };
}

/**
 * Daily job (see vercel.json). Vercel calls it with `Authorization: Bearer $CRON_SECRET`. One
 * household's failure (its cards can't be loaded, push isn't set up) doesn't stop the others.
 */
export async function GET(request: Request) {
  if (!isCronRequest(request)) return Response.json({ error: "Not authorized" }, { status: 401 });
  const db = adminClient();
  const today = householdToday();
  const force = new URL(request.url).searchParams.get("force") === "1";
  const { data: households, error } = await db.from("households").select("id");
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const results = [];
  for (const { id: householdId } of households || []) {
    try {
      results.push(await remindHousehold(db, householdId as string, today, force));
    } catch (reason) {
      console.error("Reminders failed", householdId, reason);
      // sendPush throws a Response when the VAPID keys aren't set.
      results.push({ householdId, sent: 0, error: reason instanceof Response ? await reason.text() : errorMessage(reason, "Reminders failed") });
    }
  }
  return Response.json({ date: isoDate(today), results });
}
