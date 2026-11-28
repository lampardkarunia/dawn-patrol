import { fetchText, stripHtml, itemId } from './util.mjs';

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? stripHtml(m[1]) : '';
}

function atomLink(block) {
  const links = [...block.matchAll(/<link[^>]*href="([^"]+)"[^>]*>/gi)];
  for (const m of links) {
    if (!/rel="self"/i.test(m[0])) return m[1];
  }
  return links.length ? links[0][1] : '';
}

function parseDate(s) {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Parse an RSS 2.0 or Atom feed into normalized items. */
export function parseFeed(xml, source) {
  const items = [];
  const blocks =
    xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ||
    xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) ||
    [];
  for (const block of blocks) {
    const isAtom = /^<entry/i.test(block);
    const title = tag(block, 'title');
    const url = isAtom ? atomLink(block) : tag(block, 'link') || tag(block, 'guid');
    const summary = tag(block, 'description') || tag(block, 'summary') || tag(block, 'content');
    const publishedAt = parseDate(
      tag(block, 'pubDate') || tag(block, 'published') || tag(block, 'updated') || tag(block, 'dc:date'),
    );
    if (!title || !url || !/^https?:\/\//i.test(url)) continue;
    items.push({
      id: itemId(url),
      title,
      url,
      source: source.name,
      sourcePriority: source.priority ?? 3,
      publishedAt,
      summary: summary.slice(0, 1200),
    });
  }
  return items;
}

export async function fetchFeed(source) {
  const xml = await fetchText(source.url);
  return parseFeed(xml, source);
}

/** Fetch every configured feed; failures are isolated per source. */
export async function fetchAllFeeds(feeds) {
  const results = await Promise.allSettled(feeds.map((f) => fetchFeed(f)));
  const items = [];
  const errors = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') items.push(...r.value);
    else errors.push(`${feeds[i].name}: ${r.reason.message}`);
  });
  return { items, errors };
}
