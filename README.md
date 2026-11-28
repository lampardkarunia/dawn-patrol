# DawnPatrol

**The daily briefing agent that never repeats itself.**

DawnPatrol is a personal agent that lives on a [Fly.io Sprite](https://fly.io/sprites/) —
a persistent, hardware-isolated Linux computer. Every morning it wakes up, reads your
configured opportunity sources (grants, hackathons, bounties, competitions, calls for
entry), and produces one clean briefing containing **only what is genuinely new**.

Its secret is long-term semantic memory. Every item it has ever reported is stored as
an embedding in [Pinecone](https://www.pinecone.io/), reached through a
[Sprites Connector](https://docs.fly.io/sprites/concepts/connectors/) — so the agent
never holds a single API token. Re-announcements, extended deadlines, and reworded
reposts are recognized as old news by vector similarity and quietly dropped.

Built for **Fly.io Hacksgiving 2026**.

## How it works

1. **Wake** — a free external scheduler (GitHub Actions cron) calls `GET /run` on the
   Sprite's URL each morning. The Sprite wakes; outside runs it sleeps and bills nothing.
2. **Gather** — RSS/Atom feeds from `sources.json`, plus optional web search through
   the Tavily Sprites Connector.
3. **Filter by memory** — exact dedup by canonical URL hash, then semantic dedup:
   Pinecone similarity search over everything ever reported (local fallback: token
   Jaccard over a JSON file on the Sprite's persistent disk).
4. **Summarize** — Gemini free tier writes a 1–2 sentence (via the Gemini
   Sprites Connector in production — no key inside the Sprite — or a direct
   AI Studio key locally)
   summary + "why it matters" per item. No key? A deterministic extractive fallback
   keeps the pipeline fully working.
5. **Serve & remember** — the briefing is stored on the Sprite's persistent disk and
   served as a web page at the Sprite's URL, with a per-date archive. Reported items
   are written back to memory: today's briefing is tomorrow's filter.

## Quick start (local)

Requires Node ≥ 22. No npm dependencies.

```bash
cp .env.example .env        # all values optional — see below
node src/run.mjs            # one-shot briefing run, prints Markdown
node src/server.mjs         # HTTP service (what runs on the Sprite)
npm run smoke               # end-to-end smoke test with fixture feeds
```

With **no keys at all** the agent still runs end-to-end: local file memory +
extractive summaries. Keys only upgrade parts:

| Env var | Upgrades |
|---|---|
| `GEMINI_API_KEY` | LLM summaries (Gemini free tier, from Google AI Studio) |
| `SPRITES_GATEWAY_GEMINI_BASE` | LLM summaries via the Sprites Connector — no key inside the Sprite (production) |
| `MEMORY_BACKEND=pinecone` + `PINECONE_API_KEY` | Semantic memory via Pinecone direct API (local dev) |
| `SPRITES_GATEWAY_PINECONE_BASE` | Semantic memory via the Sprites Connector — no key inside the Sprite (production) |
| `TAVILY_API_KEY` / `SPRITES_GATEWAY_TAVILY_BASE` | Web-search augmentation via Tavily (direct or connector) |

Edit `sources.json` to configure your own feeds, interests, and watch queries.

## On the Sprite

The agent runs as a Sprite **service** so it starts on boot, restarts on crash, and
wakes on HTTP requests:

```bash
sprite exec -- sprite-env services create dawn-patrol \
  --cmd node --args "src/server.mjs" \
  --dir /home/sprite/dawn-patrol --http-port 8080
```

See the project notes for the full deploy checklist (connector setup, access policy,
gateway verification, scheduler).

## Layout

```
src/
  agent.mjs            pipeline: fetch -> dedup -> rank -> summarize -> persist
  fetchers.mjs         RSS/Atom fetching + parsing (zero deps)
  llm.mjs              Gemini free tier + extractive fallback
  server.mjs           HTTP service: /, /briefings, /run, /health
  run.mjs              one-shot CLI run
  memory/
    index.mjs          Memory factory (local | pinecone)
    local.mjs          LocalFileMemory — JSON on persistent disk, Jaccard dedup
    pinecone.mjs       PineconeMemory — connector gateway or direct transport
  connectors/
    tavily.mjs         Tavily search — connector gateway or direct transport
test/smoke.mjs         end-to-end smoke test (fixture server, no external calls)
fixtures/              RSS fixtures used by the smoke test
```

## Cost

Designed to run at **$0**: Fly.io Free plan (Sprites bill per second, only while
active), Pinecone Starter (free), Tavily Researcher (free, 1,000 credits/month),
Gemini API free tier. A daily run takes minutes of compute; the Sprite sleeps the
rest of the day.
