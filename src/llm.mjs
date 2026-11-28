import { fetchJson } from './util.mjs';

/**
 * Summarization via Google Gemini's free tier.
 *
 * The API key is read from the environment (GEMINI_API_KEY) — never hardcoded.
 * Free tier (AI Studio key, no billing): flash-lite models allow hundreds of
 * requests/day; one daily briefing needs a single batched call.
 *
 * If no key is configured (or the call fails), an extractive fallback produces
 * a deterministic summary so the pipeline still runs end-to-end with $0 setup.
 */
export function createLlm(config) {
  const { geminiApiKey, geminiModel, geminiGatewayBase } = config.llm;
  // Gateway transport (inside a Sprite): the Sprites Connector attaches the
  // stored Gemini key; the agent never holds it. Direct key is the fallback.
  const enabled = Boolean(geminiGatewayBase || geminiApiKey);
  return {
    backend: geminiGatewayBase
      ? `gemini-gateway:${geminiModel}`
      : geminiApiKey
        ? `gemini:${geminiModel}`
        : 'extractive-fallback',
    async summarize(items, interests) {
      if (!items.length) return new Map();
      if (!enabled) return new Map(items.map((i) => [i.id, extractive(i, interests)]));
      try {
        return await geminiSummarize(items, interests, { apiKey: geminiApiKey, model: geminiModel, gatewayBase: geminiGatewayBase });
      } catch (err) {
        console.error(`[llm] Gemini call failed, using fallback: ${err.message}`);
        return new Map(items.map((i) => [i.id, extractive(i, interests)]));
      }
    },
  };
}

function extractive(item, interests) {
  const text = (item.summary || '').replace(/\s+/g, ' ').trim();
  const firstSentence = text.split(/(?<=[.!?])\s+/)[0] || item.title;
  const summary = firstSentence.length > 220 ? `${firstSentence.slice(0, 217)}...` : firstSentence;
  const lower = `${item.title} ${text}`.toLowerCase();
  const hit = interests.find((k) => lower.includes(k.toLowerCase()));
  return {
    summary,
    why: hit ? `Matches your interest: ${hit}.` : `New from ${item.source}.`,
  };
}

async function geminiSummarize(items, interests, { apiKey, model, gatewayBase = '' }) {
  const list = items
    .map((item, i) => `${i + 1}. TITLE: ${item.title}\nSOURCE: ${item.source}\nTEXT: ${(item.summary || '').slice(0, 600)}`)
    .join('\n\n');
  const prompt = [
    'You write a daily opportunity briefing. The reader tracks these interests:',
    interests.join(', ') || '(general tech opportunities)',
    '',
    'For each item below, write a 1-2 sentence factual summary and one short',
    '"why it matters" line. Do not invent facts, dates, or amounts that are not',
    'in the text. Reply with ONLY a JSON array, one object per item, in order:',
    '[{"summary": "...", "why": "..."}, ...]',
    '',
    list,
  ].join('\n');

  const url = gatewayBase
    ? `${gatewayBase}/v1beta/models/${model}:generateContent`
    : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const res = await fetchJson(
    url,
    {
      method: 'POST',
      headers: gatewayBase ? {} : { 'x-goog-api-key': apiKey },
      body: {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
      },
    },
  );
  const text = res?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '[]';
  const parsed = JSON.parse(text);
  const out = new Map();
  items.forEach((item, i) => {
    const entry = parsed[i];
    out.set(item.id, {
      summary: entry?.summary || extractive(item, interests).summary,
      why: entry?.why || extractive(item, interests).why,
    });
  });
  return out;
}
