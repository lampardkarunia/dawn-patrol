import { fetchJson } from '../util.mjs';

const EMBED_MODEL = 'multilingual-e5-large';
const EMBED_DIM = 1024;

/**
 * PineconeMemory — long-term semantic memory backed by Pinecone, reached
 * through the Sprites Connector when running inside a Sprite.
 *
 * Implements the same Memory interface as LocalFileMemory:
 *   init() / check(item) / remember(items) / stats()
 *
 * Two transports, one interface:
 *  - "gateway" (preferred on a Sprite): SPRITES_GATEWAY_PINECONE_BASE is set.
 *    Requests go to https://api.sprites.dev/v1/gateway/pinecone/<connection_id>/...
 *    with NO Api-Key header — the Sprites gateway identifies the calling Sprite
 *    and attaches the stored Pinecone credential. The agent never holds the key.
 *  - "direct" (local dev / fallback): PINECONE_API_KEY is used against
 *    api.pinecone.io (control + inference) and the index data-plane host.
 *
 * Dedup mirrors LocalFileMemory: exact match by canonical URL-hash id, then
 * semantic near-duplicate detection via cosine similarity over embeddings
 * produced by Pinecone's hosted inference (no separate embedding service).
 *
 * NOTE (deploy): the gateway forwards provider paths after the connection id.
 * Confirm the exact forwarded paths for the Pinecone connector once, in the
 * dashboard's Gateway Playground, before first run — see DEPLOY-CHECKLIST.md.
 */
export class PineconeMemory {
  constructor({ apiKey = '', index = 'dawn-patrol-memory', gatewayBase = '', simThreshold = 0.92 }) {
    this.apiKey = apiKey;
    this.indexName = index;
    this.gatewayBase = gatewayBase;
    this.simThreshold = simThreshold;
    this.transport = gatewayBase ? 'gateway' : 'direct';
    this.host = null; // data-plane host, resolved in init()
  }

  #headers() {
    return this.transport === 'direct' ? { 'Api-Key': this.apiKey, 'X-Pinecone-API-Version': '2025-04' } : {};
  }

  #control(pathname) {
    return this.transport === 'gateway'
      ? `${this.gatewayBase}${pathname}`
      : `https://api.pinecone.io${pathname}`;
  }

  #data(pathname) {
    // Gateway data-plane paths are index-scoped (verified live 2026-11-28 via
    // the connector's Gateway Playground pattern):
    //   <base>/indexes/<index-name>/query, /vectors/upsert, ...
    return this.transport === 'gateway'
      ? `${this.gatewayBase}/indexes/${this.indexName}${pathname}`
      : `https://${this.host}${pathname}`;
  }

  async #embed(texts, inputType) {
    const url = this.transport === 'gateway'
      ? `${this.gatewayBase}/embed`
      : 'https://api.pinecone.io/embed';
    const res = await fetchJson(url, {
      method: 'POST',
      headers: this.#headers(),
      body: {
        model: EMBED_MODEL,
        inputs: texts.map((text) => ({ text })),
        parameters: { input_type: inputType, truncate: 'END' },
      },
    });
    return res.data.map((d) => d.values);
  }

  async init() {
    if (this.transport === 'direct' && !this.apiKey) {
      throw new Error('PineconeMemory: PINECONE_API_KEY is required for direct transport');
    }
    // Describe the index; create it (serverless, us-east-1 — the only region
    // on Pinecone's free Starter plan) when missing.
    let described = null;
    try {
      described = await fetchJson(this.#control(`/indexes/${this.indexName}`), { headers: this.#headers() });
    } catch { /* not found -> create below */ }
    if (!described) {
      described = await fetchJson(this.#control('/indexes'), {
        method: 'POST',
        headers: this.#headers(),
        body: {
          name: this.indexName,
          dimension: EMBED_DIM,
          metric: 'cosine',
          spec: { serverless: { cloud: 'aws', region: 'us-east-1' } },
        },
      });
    }
    this.host = described.host;
  }

  async check(item) {
    // Exact: fetch the vector stored under the item's canonical id.
    try {
      const res = await fetchJson(this.#data(`/vectors/fetch?ids=${encodeURIComponent(item.id)}`), {
        headers: this.#headers(),
      });
      const found = res?.vectors?.[item.id];
      if (found) return { seen: true, kind: 'exact', match: { title: found.metadata?.title || '', score: 1 } };
    } catch { /* fall through to similarity */ }

    // Similar: semantic search over everything ever reported.
    const [vector] = await this.#embed([`${item.title}\n${item.summary || ''}`], 'query');
    const res = await fetchJson(this.#data('/query'), {
      method: 'POST',
      headers: this.#headers(),
      body: { vector, topK: 1, includeMetadata: true },
    });
    const top = res?.matches?.[0];
    if (top && top.score >= this.simThreshold) {
      return { seen: true, kind: 'similar', match: { title: top.metadata?.title || '', score: top.score } };
    }
    return { seen: false, kind: null };
  }

  async remember(items) {
    if (!items.length) return;
    const vectors = await this.#embed(items.map((i) => `${i.title}\n${i.summary || ''}`), 'passage');
    await fetchJson(this.#data('/vectors/upsert'), {
      method: 'POST',
      headers: this.#headers(),
      body: {
        vectors: items.map((item, i) => ({
          id: item.id,
          values: vectors[i],
          metadata: {
            title: item.title.slice(0, 500),
            url: item.url,
            source: item.source,
            firstSeen: new Date().toISOString(),
          },
        })),
      },
    });
  }

  async stats() {
    try {
      const res = await fetchJson(this.#data('/describe_index_stats'), {
        method: 'POST',
        headers: this.#headers(),
        body: {},
      });
      return { backend: `pinecone-${this.transport}`, count: res?.totalVectorCount ?? 0 };
    } catch {
      return { backend: `pinecone-${this.transport}`, count: -1 };
    }
  }
}
