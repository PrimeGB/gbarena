import { getCloudflareContext } from "@opennextjs/cloudflare";

/*
  GameBattles AI Brain — embeddings (SERVER ONLY).

  Uses the existing Cloudflare Workers AI binding (env.AI) already configured for
  the Discord bot. No new provider, no paid service. The model below produces
  768-dimensional vectors that match the ai_knowledge.embedding vector(768) column.

  This module must only be imported from server code (API routes / server actions).
  It relies on getCloudflareContext(), which is unavailable in the browser.
*/

export const AI_EMBEDDING_MODEL = "@cf/baai/bge-base-en-v1.5";
export const AI_EMBEDDING_DIMENSIONS = 768;

interface EmbeddingRun {
  run(
    model: string,
    inputs: { text: string | string[] },
  ): Promise<{ data?: number[][] | number[]; shape?: number[] }>;
}

interface EmbeddingEnv {
  AI?: EmbeddingRun;
}

const MAX_EMBED_INPUT_LENGTH = 2000;

export async function embedText(text: string): Promise<number[]> {
  const input = text.trim().slice(0, MAX_EMBED_INPUT_LENGTH);
  if (!input) throw new Error("Cannot embed empty text.");

  const { env } = getCloudflareContext();
  const ai = (env as unknown as EmbeddingEnv).AI;
  if (!ai) throw new Error("Workers AI binding is not configured.");

  const result = await ai.run(AI_EMBEDDING_MODEL, { text: input });
  const vector = Array.isArray(result.data?.[0])
    ? (result.data as number[][])[0]
    : (result.data as number[] | undefined);

  if (!Array.isArray(vector) || vector.length !== AI_EMBEDDING_DIMENSIONS) {
    throw new Error("Workers AI returned an invalid embedding.");
  }
  return vector;
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  const cleaned = texts
    .map((t) => t.trim().slice(0, MAX_EMBED_INPUT_LENGTH))
    .filter((t) => t.length > 0);
  if (cleaned.length === 0) return [];

  const { env } = getCloudflareContext();
  const ai = (env as unknown as EmbeddingEnv).AI;
  if (!ai) throw new Error("Workers AI binding is not configured.");

  const result = await ai.run(AI_EMBEDDING_MODEL, { text: cleaned });
  const data = result.data;
  const vectors = Array.isArray(data?.[0])
    ? (data as number[][])
    : typeof data?.[0] === "number"
      ? [data as number[]]
      : [];

  if (vectors.length !== cleaned.length || vectors.some((v) => v.length !== AI_EMBEDDING_DIMENSIONS)) {
    throw new Error("Workers AI returned an invalid embedding batch.");
  }
  return vectors;
}