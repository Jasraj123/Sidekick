import { createGoogleGenerativeAI } from "@ai-sdk/google";

import { env } from "@/lib/env";

let cached: ReturnType<typeof createGoogleGenerativeAI> | null = null;

function provider() {
  cached ??= createGoogleGenerativeAI({ apiKey: env.googleApiKey() });
  return cached;
}

/**
 * Chat model. Gemini handles text, images and PDFs in one context window,
 * which is what lets a single upload path serve all three.
 */
export function chatModel() {
  return provider().languageModel(env.chatModel());
}

export function embeddingModel() {
  return provider().textEmbeddingModel(env.embeddingModel());
}
