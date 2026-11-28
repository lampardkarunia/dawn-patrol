import http from 'node:http';
import { mkdtemp, readFile, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadConfig } from '../src/config.mjs';
import { createMemory } from '../src/memory/index.mjs';
import { createLlm } from '../src/llm.mjs';
import { createTavily } from '../src/connectors/tavily.mjs';
import { runBriefing } from '../src/agent.mjs';

/**
 * Smoke test — proves the core loop end-to-end with zero external services:
 * a local fixture RSS server, local file memory, extractive LLM fallback.
 *
 * Run 1: feed1 (4 items) -> all 4 reported, memory grows to 4.
 * Run 2: feed2 (1 exact repeat, 1 reworded re-announcement, 2 new)
 *        -> repeat dropped as exact, re-announcement dropped as similar,
 *           only the 2 genuinely new items are reported.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const feed1 = await readFile(path.join(here, '..', 'fixtures', 'feed1.xml'), 'utf8');
const feed2 = await readFile(path.join(here, '..', 'fixtures', 'feed2.xml'), 'utf8');
let currentFeed = feed1;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/rss+xml' });
  res.end(currentFeed);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const feedUrl = `http://127.0.0.1:${server.address().port}/feed.xml`;

const tmp = await mkdtemp(path.join(tmpdir(), 'dawnpatrol-smoke-'));
const sourcesFile = path.join(tmp, 'sources.json');
await writeFile(sourcesFile, JSON.stringify({
  interests: ['grant', 'hackathon', 'bug bounty', 'residency', 'fellowship'],
  feeds: [{ name: 'Opportunity Wire (fixture)', url: feedUrl, priority: 5 }],
  searches: [],
}));

const env = {
  SOURCES_FILE: sourcesFile,
  DATA_DIR: path.join(tmp, 'data'),
  BRIEFINGS_DIR: path.join(tmp, 'briefings'),
  MEMORY_BACKEND: 'local',
  // GEMINI_API_KEY intentionally absent -> extractive fallback path.
};

let failures = 0;
function assert(cond, label) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) failures++;
}

const config = await loadConfig(env);
const memory = createMemory(config);
await memory.init();
const llm = createLlm(config);
const tavily = createTavily(config);
assert(tavily.enabled === false, 'tavily disabled without key/gateway (feeds-only mode)');
assert(llm.backend === 'extractive-fallback', 'llm falls back without GEMINI_API_KEY');

// --- Run 1 -----------------------------------------------------------------
const run1 = await runBriefing({ config, memory, llm, tavily, now: new Date('2026-11-23T12:00:00Z') });
assert(run1.stats.fetched === 4, `run1 fetched 4 items (got ${run1.stats.fetched})`);
assert(run1.stats.reported === 4, `run1 reported 4 items (got ${run1.stats.reported})`);
assert(run1.stats.memoryAfter === 4, `run1 memory holds 4 items (got ${run1.stats.memoryAfter})`);
assert(run1.briefingMd.includes('Nova Grant Program'), 'run1 briefing includes Nova Grant');
assert(run1.briefingMd.includes('CityHack 2026'), 'run1 briefing includes CityHack');
await access(run1.file).then(() => assert(true, 'run1 briefing file written'), () => assert(false, 'run1 briefing file written'));

// --- Run 2 -----------------------------------------------------------------
currentFeed = feed2;
const run2 = await runBriefing({ config, memory, llm, tavily, now: new Date('2026-11-24T12:00:00Z') });
assert(run2.stats.dropped.exact === 1, `run2 dropped 1 exact repeat (got ${run2.stats.dropped.exact})`);
assert(run2.stats.dropped.similar === 1, `run2 dropped 1 re-announcement as similar (got ${run2.stats.dropped.similar})`);
assert(run2.stats.reported === 2, `run2 reported only the 2 new items (got ${run2.stats.reported})`);
assert(run2.briefingMd.includes('Polaris AI Residency'), 'run2 briefing includes Polaris Residency');
assert(run2.briefingMd.includes('Maintainers Fund'), 'run2 briefing includes Maintainers Fund');
assert(!run2.briefingMd.includes('CityHack'), 'run2 briefing excludes the CityHack re-announcement');
assert(!run2.briefingMd.includes('Nova Grant Program Opens'), 'run2 briefing excludes the Nova repeat');
assert(run2.stats.memoryAfter === 6, `run2 memory holds 6 items (got ${run2.stats.memoryAfter})`);

// --- Run 3: same feed again -> nothing new --------------------------------
const run3 = await runBriefing({ config, memory, llm, tavily, now: new Date('2026-11-24T13:00:00Z') });
assert(run3.stats.reported === 0, `run3 reports nothing new (got ${run3.stats.reported})`);

server.close();
console.log(failures === 0 ? '\nSMOKE TEST: ALL PASS' : `\nSMOKE TEST: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
