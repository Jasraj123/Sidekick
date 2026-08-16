import { convertToModelMessages, stepCountIs, streamText, type UIMessage } from "ai";

import { chatModel } from "@/lib/ai/provider";
import { buildSystemPrompt } from "@/lib/ai/system-prompt";
import { buildSidekickTools } from "@/lib/ai/tools";
import { getCalendarAdapter } from "@/lib/calendar";
import { env } from "@/lib/env";
import { checkGuestRateLimit } from "@/lib/rate-limit";
import { resolveSession, tenantKey } from "@/lib/session";
import { getTenantStore } from "@/lib/store";

export const maxDuration = 60;

/** Ceiling on the tool loop: enough for recall -> reason -> multiple writes. */
const MAX_STEPS = 10;

interface ChatRequestBody {
  messages?: UIMessage[];
  timeZone?: string;
}

export async function POST(request: Request) {
  let body: ChatRequestBody;
  try {
    body = (await request.json()) as ChatRequestBody;
  } catch {
    return Response.json({ error: "Malformed request body." }, { status: 400 });
  }

  const messages = body.messages;
  if (!Array.isArray(messages) || messages.length === 0) {
    return Response.json({ error: "No messages provided." }, { status: 400 });
  }

  const session = await resolveSession(body.timeZone);

  // Anonymous traffic runs on the app's own Gemini key, so it gets a budget.
  // Solo mode is the owner talking to their own deployment, so it is exempt.
  if (session.mode === "guest" && !env.soloOwner()) {
    const limit = checkGuestRateLimit(tenantKey(session));
    if (!limit.allowed) {
      return Response.json(
        {
          error:
            limit.reason === "per-minute"
              ? "You're sending messages faster than the demo allows. Give it a moment."
              : "You've hit the hourly limit for the demo. Sign in for your own workspace.",
          retryAfterSeconds: limit.retryAfterSeconds,
        },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        },
      );
    }
  }

  const [store, calendar] = await Promise.all([
    getTenantStore(session),
    getCalendarAdapter(session),
  ]);

  const system = buildSystemPrompt({
    session,
    calendarLabel: calendar.label,
    calendarIsLive: calendar.kind !== "mock",
  });

  const result = streamText({
    model: chatModel(),
    system,
    // File parts (images, PDFs) ride along here as data URLs and go straight
    // into Gemini's multimodal context.
    messages: await convertToModelMessages(messages),
    tools: buildSidekickTools({ session, store, calendar }),
    stopWhen: stepCountIs(MAX_STEPS),
    onError: ({ error }) => {
      console.error("[api/chat] stream error", error);
    },
    onFinish: async () => {
      // Releases the MCP transport once every step has run.
      await calendar.close();
    },
    onAbort: async () => {
      await calendar.close();
    },
  });

  return result.toUIMessageStreamResponse({
    sendReasoning: false,
    onError: (error) => {
      console.error("[api/chat] response error", error);
      return error instanceof Error
        ? `Something broke on my side: ${error.message}`
        : "Something broke on my side. Try that again.";
    },
  });
}
