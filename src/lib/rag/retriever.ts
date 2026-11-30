import { config, retrievalThresholds } from "../config";
import { POLICY_DOCS } from "../kb/policies";
import type { Confidence, Tier } from "../types";
import { chunkDoc, type Chunk } from "./chunker";
import { getEmbedder } from "./embeddings";
import { createVectorStore, type ScoredChunk, type VectorStore } from "./vectorstore";

export const ALL_CHUNKS: Chunk[] = POLICY_DOCS.flatMap(chunkDoc);

let store: VectorStore | null = null;
let indexing: Promise<VectorStore> | null = null;
let storeDegraded: string | null = null;

// Collection name includes the embedding model so switching providers never
// mixes vector spaces (or dimensions) in one collection.
export function collectionName() {
  return `${config.qdrantCollection}__${getEmbedder().model.replace(/[^a-z0-9]+/gi, "_")}`;
}

export async function getStore(): Promise<VectorStore> {
  if (store) return store;
  if (!indexing) {
    indexing = (async () => {
      const dims = getEmbedder().dimensions;
      let s = createVectorStore(dims, collectionName());
      try {
        if ((await s.count()) < ALL_CHUNKS.length) await indexChunks(s, ALL_CHUNKS);
      } catch (err) {
        if (s.name !== "qdrant") throw err;
        storeDegraded = `Qdrant unavailable (${(err as Error).message}); using in-memory index`;
        console.warn(storeDegraded);
        s = createVectorStore(dims, collectionName(), true);
        await indexChunks(s, ALL_CHUNKS);
      }
      store = s;
      return s;
    })().catch((err) => {
      indexing = null;
      throw err;
    });
  }
  return indexing;
}

export async function indexChunks(s: VectorStore, chunks: Chunk[]) {
  const embedder = getEmbedder();
  const batch = 64;
  for (let i = 0; i < chunks.length; i += batch) {
    const slice = chunks.slice(i, i + batch);
    const { vectors } = await embedder.embed(slice.map((c) => c.text));
    await s.upsert(slice, vectors);
  }
}

export interface RetrievalResult {
  results: ScoredChunk[];
  topScore: number;
  confidence: Confidence;
  threshold: number;
  store: string;
  embeddingModel: string;
  embeddingTokens: number;
}

export async function retrieve(query: string, opts: { tier?: Tier; limit?: number } = {}) {
  const embedder = getEmbedder();
  const s = await getStore();
  const { vectors, tokens } = await embedder.embed([query]);
  const results = await s.search(vectors[0], { limit: opts.limit ?? 4, tier: opts.tier });
  const t = retrievalThresholds[embedder.provider];
  const topScore = results[0]?.score ?? 0;
  const confidence: Confidence =
    topScore >= t.answer ? "high" : topScore >= t.floor ? "low" : "none";
  return {
    // Drop chunks that are far below the best hit; they add noise to the prompt.
    results: results.filter((r) => r.score >= Math.max(t.floor, topScore * 0.6)),
    topScore,
    confidence,
    threshold: t.answer,
    store: s.name,
    embeddingModel: embedder.model,
    embeddingTokens: tokens,
  } satisfies RetrievalResult;
}

export function describeBackends() {
  const embedder = getEmbedder();
  return {
    vectorStore: store?.name ?? (config.qdrantUrl ? "qdrant" : "memory"),
    embeddingModel: embedder.model,
    chunks: ALL_CHUNKS.length,
    degraded: storeDegraded,
  };
}
