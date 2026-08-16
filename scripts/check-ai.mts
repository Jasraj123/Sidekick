/**
 * Verifies the Gemini configuration independently of Supabase.
 *
 *   node --env-file=.env.local scripts/check-ai.mts
 *
 * Checks the chat model answers, that tool calling works, and that embeddings
 * come back at exactly the width the vector(768) columns expect.
 */
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { embed, generateText, stepCountIs, tool } from "ai";
import { z } from "zod";

const CHAT_MODEL = process.env.SIDEKICK_CHAT_MODEL ?? "gemini-3.5-flash";
const EMBEDDING_MODEL = process.env.SIDEKICK_EMBEDDING_MODEL ?? "gemini-embedding-001";
const DIMENSIONS = Number(process.env.SIDEKICK_EMBEDDING_DIMENSIONS ?? 768);

const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY!,
});

let failures = 0;
const pass = (msg: string) => console.log(`  ok    ${msg}`);
const fail = (msg: string) => {
  failures += 1;
  console.log(`  FAIL  ${msg}`);
};

console.log(`\nchat model: ${CHAT_MODEL}`);
try {
  const { text } = await generateText({
    model: google.languageModel(CHAT_MODEL),
    prompt: "Reply with exactly the word: ready",
  });
  text.toLowerCase().includes("ready")
    ? pass(`responded: ${text.trim()}`)
    : fail(`unexpected reply: ${text.trim()}`);
} catch (error) {
  fail(`${(error as Error).message}`);
}

console.log("\ntool calling");
try {
  let captured: { topic?: string; iso?: string } = {};
  const result = await generateText({
    model: google.languageModel(CHAT_MODEL),
    system: `Current instant: 2026-08-14T05:30:00Z. User time zone: Europe/Berlin (UTC+02:00).
Resolve relative times into exact ISO-8601 and call the tool.`,
    prompt: "Remind me to call Arshdeep about the contract at 7 PM next Tuesday.",
    stopWhen: stepCountIs(3),
    tools: {
      create_reminder: tool({
        description: "Create a time-bound reminder.",
        inputSchema: z.object({
          topic: z.string(),
          person: z.string().optional(),
          scheduled_for: z.string().describe("Exact ISO-8601 timestamp"),
        }),
        execute: async ({ topic, scheduled_for }) => {
          captured = { topic, iso: scheduled_for };
          return { ok: true };
        },
      }),
    },
  });

  if (!captured.iso) {
    fail(`no tool call was made (text: ${result.text.slice(0, 80)})`);
  } else {
    pass(`called create_reminder → "${captured.topic}"`);
    // 2026-08-14 is a Friday, so "next Tuesday" is the 18th at 19:00 local.
    captured.iso.startsWith("2026-08-18T19:00")
      ? pass(`resolved relative time correctly: ${captured.iso}`)
      : fail(`expected 2026-08-18T19:00, model said: ${captured.iso}`);
  }
} catch (error) {
  fail(`${(error as Error).message}`);
}

console.log(`\nembeddings: ${EMBEDDING_MODEL} @ ${DIMENSIONS}d`);
try {
  const { embedding } = await embed({
    model: google.textEmbeddingModel(EMBEDDING_MODEL),
    value: "The Q3 pricing model was agreed at 12 dollars per seat.",
    providerOptions: {
      google: { outputDimensionality: DIMENSIONS, taskType: "RETRIEVAL_DOCUMENT" },
    },
  });

  embedding.length === DIMENSIONS
    ? pass(`returned ${embedding.length} dimensions`)
    : fail(
        `returned ${embedding.length} dimensions, but the vector column expects ${DIMENSIONS}`,
      );
} catch (error) {
  fail(`${(error as Error).message}`);
}

console.log(failures === 0 ? "\nall checks passed\n" : `\n${failures} check(s) failed\n`);
process.exit(failures === 0 ? 0 : 1);
