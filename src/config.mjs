import { readFile } from 'node:fs/promises';
import path from 'node:path';

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * All configuration comes from the environment (never hardcoded keys).
 * See .env.example for the full list.
 */
export async function loadConfig(env = process.env) {
  const sourcesFile = env.SOURCES_FILE || './sources.json';
  let sources = { interests: [], feeds: [], searches: [] };
  try {
    sources = JSON.parse(await readFile(path.resolve(sourcesFile), 'utf8'));
  } catch (err) {
    console.error(`[config] could not read sources file ${sourcesFile}: ${err.message}`);
  }
  return {
    interests: sources.interests || [],
    feeds: sources.feeds || [],
    searches: sources.searches || [],
    dataDir: path.resolve(env.DATA_DIR || './data'),
    briefingsDir: path.resolve(env.BRIEFINGS_DIR || './briefings'),
    port: num(env.PORT, 8080),
    maxItems: num(env.MAX_ITEMS, 12),
    memory: {
      backend: (env.MEMORY_BACKEND || 'local').toLowerCase(),
      localSimThreshold: num(env.LOCAL_SIM_THRESHOLD, 0.55),
      pinecone: {
        apiKey: env.PINECONE_API_KEY || '',
        index: env.PINECONE_INDEX || 'dawn-patrol-memory',
        gatewayBase: (env.SPRITES_GATEWAY_PINECONE_BASE || '').replace(/\/$/, ''),
        simThreshold: num(env.PINECONE_SIM_THRESHOLD, 0.92),
      },
    },
    llm: {
      geminiApiKey: env.GEMINI_API_KEY || '',
      geminiModel: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      geminiGatewayBase: (env.SPRITES_GATEWAY_GEMINI_BASE || '').replace(/\/$/, ''),
    },
    tavily: {
      apiKey: env.TAVILY_API_KEY || '',
      gatewayBase: (env.SPRITES_GATEWAY_TAVILY_BASE || '').replace(/\/$/, ''),
    },
  };
}
