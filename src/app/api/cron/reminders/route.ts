import { env } from "@/lib/env";
import { SOLO_OWNER_GUEST_ID } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { REMINDER_COLUMNS, type DueReminderRow, type ReminderRow } from "@/lib/supabase/types";

export const maxDuration = 60;

const BATCH_SIZE = 100;
const DEFAULT_LOOKAHEAD_MINUTES = 5;

/**
 * Vercel Cron entry point.
 *
 * Vercel sends `Authorization: Bearer $CRON_SECRET` on scheduled invocations.
 * In production the secret is mandatory — without it this endpoint would let
 * anyone mark every user's reminders as delivered.
 */
function authorize(request: Request): Response | null {
  const secret = env.cronSecret();

  if (!secret) {
    if (env.isProduction()) {
      return Response.json(
        { error: "CRON_SECRET is not configured." },
        { status: 500 },
      );
    }
    return null; // Local development convenience only.
  }

  const provided = request.headers.get("authorization");
  if (provided !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  return null;
}

async function deliver(reminders: DueReminderRow[]): Promise<number> {
  const webhook = env.notifyWebhookUrl();
  if (!webhook || reminders.length === 0) return 0;

  try {
    const response = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "sidekick.reminders.due",
        firedAt: new Date().toISOString(),
        reminders: reminders.map((reminder) => ({
          id: reminder.id,
          userId: reminder.user_id,
          topic: reminder.topic,
          person: reminder.person,
          scheduledFor: reminder.scheduled_for,
          notes: reminder.notes,
          calendarEventId: reminder.calendar_event_id,
        })),
      }),
    });

    if (!response.ok) {
      console.error("[cron] webhook rejected delivery", response.status);
      return 0;
    }

    return reminders.length;
  } catch (error) {
    console.error("[cron] webhook delivery failed", error);
    return 0;
  }
}

export async function GET(request: Request) {
  const denied = authorize(request);
  if (denied) return denied;

  const lookahead = Number.parseInt(
    new URL(request.url).searchParams.get("lookaheadMinutes") ?? "",
    10,
  );
  const lookaheadMinutes = Number.isFinite(lookahead)
    ? Math.min(Math.max(lookahead, 0), 60)
    : DEFAULT_LOOKAHEAD_MINUTES;

  const cutoff = new Date(Date.now() + lookaheadMinutes * 60_000).toISOString();
  const admin = supabaseAdmin();

  // Cross-tenant scan: the only place Sidekick reads every user's rows, and the
  // reason this route needs the service-role key.
  const { data: due, error } = await admin
    .from("reminders")
    .select("*")
    .eq("status", "pending")
    .lte("scheduled_for", cutoff)
    .order("scheduled_for", { ascending: true })
    .limit(BATCH_SIZE)
    .returns<DueReminderRow[]>();

  if (error) {
    console.error("[cron] failed to read due reminders", error);
    return Response.json({ error: error.message }, { status: 500 });
  }

  const reminders = due ?? [];
  let soloDue: DueReminderRow[] = [];

  if (env.soloOwner()) {
    const { data, error: soloError } = await admin
      .from("demo_reminders")
      .select(REMINDER_COLUMNS)
      .eq("guest_id", SOLO_OWNER_GUEST_ID)
      .eq("status", "pending")
      .lte("scheduled_for", cutoff)
      .order("scheduled_for", { ascending: true })
      .limit(BATCH_SIZE);

    if (soloError) {
      console.error("[cron] failed to read solo reminders", soloError);
    } else {
      soloDue = ((data ?? []) as ReminderRow[]).map((row) => ({
        ...row,
        user_id: SOLO_OWNER_GUEST_ID,
      }));
    }
  }

  const delivered = await deliver([...reminders, ...soloDue]);

  // Flip status only after a delivery attempt, so a webhook outage doesn't
  // silently swallow reminders. Without a webhook configured we still advance
  // the status — the row has been surfaced, and re-notifying forever is worse.
  let marked = 0;
  if (reminders.length > 0) {
    const { error: updateError } = await admin
      .from("reminders")
      .update({ status: "notified", notified_at: new Date().toISOString() })
      .in(
        "id",
        reminders.map((reminder) => reminder.id),
      );

    if (updateError) {
      console.error("[cron] failed to mark reminders notified", updateError);
    } else {
      marked = reminders.length;
    }
  }

  if (soloDue.length > 0) {
    const { error: soloUpdateError } = await admin
      .from("demo_reminders")
      .update({ status: "notified" })
      .in(
        "id",
        soloDue.map((reminder) => reminder.id),
      );
    if (soloUpdateError) {
      console.error("[cron] failed to mark solo reminders notified", soloUpdateError);
    } else {
      marked += soloDue.length;
    }
  }

  // Keep the guest sandbox from growing without bound. Solo-owner memory
  // lives in those same tables, so never prune it on a personal deployment.
  let pruned = null;
  if (!env.soloOwner()) {
    const result = await admin.rpc("prune_demo_data", {
      older_than: "24 hours",
    });
    pruned = result.data;
    if (result.error) console.error("[cron] demo prune failed", result.error);
  }

  return Response.json({
    ok: true,
    checkedAt: new Date().toISOString(),
    lookaheadMinutes,
    due: reminders.length + soloDue.length,
    delivered,
    marked,
    webhookConfigured: Boolean(env.notifyWebhookUrl()),
    demoPruned: pruned ?? null,
  });
}
