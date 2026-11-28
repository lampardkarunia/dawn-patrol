import http from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from './config.mjs';
import { createMemory } from './memory/index.mjs';
import { createLlm } from './llm.mjs';
import { createTavily } from './connectors/tavily.mjs';
import { runBriefing } from './agent.mjs';
import { mdToHtml, escapeHtml } from './util.mjs';

/**
 * DawnPatrol HTTP service — the process registered as a Sprite service with
 * --http-port. The Sprite sleeps while idle; any request wakes it.
 *
 *   GET /                latest briefing (HTML)
 *   GET /briefings       archive index
 *   GET /briefings/<d>   briefing for date YYYY-MM-DD (HTML)
 *   GET /run             trigger a briefing run now (the daily scheduler
 *                        and the demo both use this), returns JSON stats
 *   GET /health          liveness + memory stats
 */

const config = await loadConfig();
const memory = createMemory(config);
await memory.init();
const llm = createLlm(config);
const tavily = createTavily(config);

let running = false;
let lastRun = null;

async function triggerRun() {
  if (running) return { status: 'already-running' };
  running = true;
  try {
    const result = await runBriefing({ config, memory, llm, tavily });
    lastRun = { at: new Date().toISOString(), stats: result.stats };
    return { status: 'ok', date: result.dateStr, stats: result.stats };
  } finally {
    running = false;
  }
}

function page(title, bodyHtml) {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;line-height:1.55}
a{color:#6d28d9}h1{font-size:1.5rem}h2{font-size:1.12rem;margin-top:1.6rem}hr{border:none;border-top:1px solid #ccc;margin:2rem 0}</style>
</head><body>${bodyHtml}</body></html>`;
}

async function readBriefing(name) {
  try {
    return await readFile(path.join(config.briefingsDir, name), 'utf8');
  } catch {
    return null;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/health') {
      const stats = await memory.stats();
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, memory: stats, llm: llm.backend, lastRun }));
    }
    if (url.pathname === '/run') {
      const result = await triggerRun();
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(result));
    }
    if (url.pathname === '/briefings') {
      let files = [];
      try {
        files = (await readdir(config.briefingsDir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f)).sort().reverse();
      } catch { /* none yet */ }
      const list = files.map((f) => `<li><a href="/briefings/${f.slice(0, 10)}">${f.slice(0, 10)}</a></li>`).join('');
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(page('DawnPatrol archive', `<h1>Briefing archive</h1><ul>${list || '<li>No briefings yet — hit /run</li>'}</ul>`));
    }
    const m = url.pathname.match(/^\/briefings\/(\d{4}-\d{2}-\d{2})$/);
    if (url.pathname === '/' || m) {
      const md = await readBriefing(m ? `${m[1]}.md` : 'latest.md');
      res.writeHead(200, { 'content-type': 'text/html' });
      if (!md) {
        return res.end(page('DawnPatrol', '<h1>DawnPatrol</h1><p>No briefing yet. <a href="/run">Run one now</a>.</p>'));
      }
      return res.end(page(`DawnPatrol — ${m ? m[1] : 'latest'}`, mdToHtml(md)));
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('not found');
  } catch (err) {
    res.writeHead(500, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: err.message }));
  }
});

server.listen(config.port, () => {
  console.log(`[dawn-patrol] listening on :${config.port} (memory=${config.memory.backend}, llm=${llm.backend})`);
});
