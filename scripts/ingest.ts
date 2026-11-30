// Chunks the policy KB, embeds it and upserts into the configured vector store.
// Usage: npm run ingest   (reads .env.local / .env via --env-file)

import { ALL_CHUNKS, collectionName, indexChunks } from "../src/lib/rag/retriever";
import { getEmbedder } from "../src/lib/rag/embeddings";
import { createVectorStore } from "../src/lib/rag/vectorstore";

async function main() {
  const embedder = getEmbedder();
  const store = createVectorStore(embedder.dimensions, collectionName());
  console.log(`Embedding ${ALL_CHUNKS.length} chunks with ${embedder.model} → ${store.name} (${collectionName()})`);
  for (const c of ALL_CHUNKS) {
    console.log(`  ${c.id.padEnd(58)} ${String(c.body.length).padStart(4)} chars  tiers=${c.tiers.join(",")}`);
  }
  const t0 = Date.now();
  await indexChunks(store, ALL_CHUNKS);
  console.log(`Done in ${Date.now() - t0}ms. Store now has ${await store.count()} points.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
