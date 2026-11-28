import { LocalFileMemory } from './local.mjs';
import { PineconeMemory } from './pinecone.mjs';

/**
 * Memory factory. The agent only ever sees the Memory interface:
 *   init() / check(item) / remember(items) / stats()
 *
 * Backend selection (MEMORY_BACKEND):
 *   pinecone -> PineconeMemory (Sprites Connector gateway when
 *               SPRITES_GATEWAY_PINECONE_BASE is set, else direct API key)
 *   local    -> LocalFileMemory (JSON file on the Sprite's persistent disk)
 */
export function createMemory(config) {
  if (config.memory.backend === 'pinecone') {
    return new PineconeMemory({
      apiKey: config.memory.pinecone.apiKey,
      index: config.memory.pinecone.index,
      gatewayBase: config.memory.pinecone.gatewayBase,
      simThreshold: config.memory.pinecone.simThreshold,
    });
  }
  return new LocalFileMemory({
    dataDir: config.dataDir,
    simThreshold: config.memory.localSimThreshold,
  });
}
