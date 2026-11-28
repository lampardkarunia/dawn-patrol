import { fetchJson, itemId } from '../util.mjs';

/**
 * Tavily search augmentation — reached through the Sprites Connector
 * (community connector, added Nov 2026) when running inside a Sprite.
 *
 * Same transport pattern as PineconeMemory:
 *  - gateway: SPRITES_GATEWAY_TAVILY_BASE set -> POST <base>/search, no key header.
 *  - direct:  TAVILY_API_KEY set -> POST https://api.tavily.com/search (Bearer).
 *  - neither: search is disabled and the agent runs on RSS/Atom feeds alone.
 *
 * Free tier: Tavily's Researcher plan gives 1,000 API credits/month with no
 * credit card (1 credit per basic search) — a daily briefing uses a handful.
 */
export function createTavily(config) {
  const { apiKey, gatewayBase } = config.tavily;
  const enabled = Boolean(apiKey || gatewayBase);
  return {
    enabled,
    async search(query, topic, maxResults = 5) {
      const url = gatewayBase ? `${gatewayBase}/search` : 'https://api.tavily.com/search';
      const headers = gatewayBase ? {} : { authorization: `Bearer ${apiKey}` };
      const res = await fetchJson(url, {
        method: 'POST',
        headers,
        body: {
          query,
          search_depth: 'basic',
          max_results: maxResults,
          include_answer: false,
        },
      });
      return (res?.results || []).map((r) => ({
        id: itemId(r.url),
        title: r.title || r.url,
        url: r.url,
        source: `Tavily: ${topic || query}`,
        sourcePriority: 3,
        publishedAt: r.published_date || null,
        summary: (r.content || '').slice(0, 1200),
      }));
    },
  };
}
