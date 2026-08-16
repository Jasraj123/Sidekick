import { embed, embedMany } from "ai";

import { embeddingModel } from "@/lib/ai/provider";
import { env } from "@/lib/env";

const MAX_CHUNK_CHARS = 1_400;
const CHUNK_OVERLAP_CHARS = 180;
const MAX_CHUNKS_PER_DOCUMENT = 40;

/**
 * `RETRIEVAL_DOCUMENT` and `RETRIEVAL_QUERY` are asymmetric task types: stored
 * text and search text get embedded differently on purpose, which measurably
 * improves recall over using one type for both.
 */
function options(taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY") {
  return {
    google: {
      outputDimensionality: env.embeddingDimensions(),
      taskType,
    },
  };
}

/**
 * Paragraph-aware splitter with a character overlap so a fact spanning a
 * boundary is still retrievable. Oversized paragraphs are hard-split.
 */
export function chunkText(input: string): string[] {
  const text = input.replace(/\r\n/g, "\n").trim();
  if (!text) return [];
  if (text.length <= MAX_CHUNK_CHARS) return [text];

  const paragraphs = text.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = "";

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) chunks.push(trimmed);
    current = trimmed.length > CHUNK_OVERLAP_CHARS ? trimmed.slice(-CHUNK_OVERLAP_CHARS) : "";
  };

  for (const paragraph of paragraphs) {
    if (paragraph.length > MAX_CHUNK_CHARS) {
      flush();
      for (let i = 0; i < paragraph.length; i += MAX_CHUNK_CHARS - CHUNK_OVERLAP_CHARS) {
        chunks.push(paragraph.slice(i, i + MAX_CHUNK_CHARS).trim());
      }
      current = "";
      continue;
    }

    if (current.length + paragraph.length + 2 > MAX_CHUNK_CHARS) flush();
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }

  flush();

  return chunks.filter(Boolean).slice(0, MAX_CHUNKS_PER_DOCUMENT);
}

export async function embedDocuments(chunks: string[]): Promise<number[][]> {
  if (chunks.length === 0) return [];

  const { embeddings } = await embedMany({
    model: embeddingModel(),
    values: chunks,
    providerOptions: options("RETRIEVAL_DOCUMENT"),
  });

  return embeddings as number[][];
}

export async function embedQuery(query: string): Promise<number[]> {
  const { embedding } = await embed({
    model: embeddingModel(),
    value: query,
    providerOptions: options("RETRIEVAL_QUERY"),
  });

  return embedding as number[];
}
