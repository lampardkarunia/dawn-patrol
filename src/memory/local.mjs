import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tokenize, jaccard } from '../util.mjs';

/**
 * LocalFileMemory — the local stand-in for the Pinecone connector.
 *
 * Implements the exact Memory interface used by the agent:
 *   init()                       -> prepare storage
 *   check(item)                  -> { seen, kind: 'exact'|'similar'|null, match? }
 *   remember(items)              -> persist items as "already reported"
 *   stats()                      -> { backend, count }
 *
 * Dedup is two-layered, mirroring the Pinecone implementation:
 * exact match on the canonical URL hash, then near-duplicate detection via
 * Jaccard similarity over title+summary tokens.
 */
export class LocalFileMemory {
  constructor({ dataDir, simThreshold = 0.55 }) {
    this.file = path.join(dataDir, 'memory.json');
    this.simThreshold = simThreshold;
    this.entries = [];
  }

  async init() {
    await mkdir(path.dirname(this.file), { recursive: true });
    try {
      this.entries = JSON.parse(await readFile(this.file, 'utf8'));
    } catch {
      this.entries = [];
    }
    this.byId = new Map(this.entries.map((e) => [e.id, e]));
  }

  async check(item) {
    if (this.byId.has(item.id)) {
      return { seen: true, kind: 'exact', match: { title: this.byId.get(item.id).title, score: 1 } };
    }
    const tokens = tokenize(`${item.title} ${item.summary || ''}`);
    let best = null;
    for (const entry of this.entries) {
      const score = jaccard(tokens, entry.tokens);
      if (score >= this.simThreshold && (!best || score > best.score)) {
        best = { title: entry.title, score };
      }
    }
    if (best) return { seen: true, kind: 'similar', match: best };
    return { seen: false, kind: null };
  }

  async remember(items) {
    const now = new Date().toISOString();
    for (const item of items) {
      if (this.byId.has(item.id)) continue;
      const entry = {
        id: item.id,
        title: item.title,
        url: item.url,
        source: item.source,
        tokens: tokenize(`${item.title} ${item.summary || ''}`),
        firstSeen: now,
      };
      this.entries.push(entry);
      this.byId.set(item.id, entry);
    }
    await writeFile(this.file, JSON.stringify(this.entries, null, 2));
  }

  async stats() {
    return { backend: 'local-file', count: this.entries.length };
  }
}
