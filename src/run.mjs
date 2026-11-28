import { loadConfig } from './config.mjs';
import { createMemory } from './memory/index.mjs';
import { createLlm } from './llm.mjs';
import { createTavily } from './connectors/tavily.mjs';
import { runBriefing } from './agent.mjs';

/** One-shot CLI run: node src/run.mjs  (used by the smoke test and sprite exec). */
const config = await loadConfig();
const memory = createMemory(config);
await memory.init();
const llm = createLlm(config);
const tavily = createTavily(config);

const result = await runBriefing({ config, memory, llm, tavily });
console.log(result.briefingMd);
console.error(`[dawn-patrol] stats: ${JSON.stringify(result.stats)}`);
