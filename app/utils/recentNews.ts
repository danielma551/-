// Public publisher RSS only: this is a headline/summary reading, never an article-body scraper.
export interface RecentNewsSource {
  id: string
  title: string
  url: string
  source: string
  publishedAt: string
  authors: string[]
  sentences: string[]
  coverage: 'public-rss-summary'
  olderFallback: boolean
}
export const RECENT_NEWS_FEEDS = [
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/Business.xml', source: 'The New York Times' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml', source: 'The New York Times' },
  { url: 'https://feeds.a.dj.com/rss/WSJcomUSBusiness.xml', source: 'The Wall Street Journal' },
]
function decode(value: string): string {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([\da-f]+);/gi, (_, number) => String.fromCodePoint(parseInt(number, 16)))
    .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(Number(number)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}
function tag(block: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return decode(block.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i'))?.[1] || '')
}
export function canonicalNewsUrl(value: string): string | null {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || !['www.nytimes.com', 'nytimes.com', 'www.wsj.com', 'wsj.com'].includes(url.hostname) || url.username || url.password) return null
    url.hostname = url.hostname.replace(/^www\./, '')
    url.search = ''
    url.hash = ''
    return url.href
  } catch { return null }
}
// Never cut a quotation mid-sentence or split A.I., names or decimals.
export function shortSourceSentences(title: string, summary: string): string[] {
  const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })
  const result: string[] = []
  let words = 0
  for (const value of [title, ...Array.from(segmenter.segment(summary), item => item.segment.trim())]) {
    if (!value || result.includes(value)) continue
    const count = value.split(/\s+/).length
    if (words + count > 80) break
    result.push(value)
    words += count
  }
  return result
}
export function parseRecentFeed(xml: string, source: string): Omit<RecentNewsSource, 'id' | 'olderFallback'>[] {
  const items: Omit<RecentNewsSource, 'id' | 'olderFallback'>[] = []
  for (const match of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    const block = match[1]
    const title = tag(block, 'title')
    const summary = tag(block, 'description')
    const url = canonicalNewsUrl(tag(block, 'link'))
    const time = Date.parse(tag(block, 'pubDate'))
    if (!title || !summary || !url || !Number.isFinite(time)) continue
    const sentences = shortSourceSentences(title, summary)
    if (sentences.length < 2) continue
    const author = tag(block, 'dc:creator') || tag(block, 'author')
    items.push({ title, url, source, publishedAt: new Date(time).toISOString(), authors: author ? [author] : [], sentences, coverage: 'public-rss-summary' })
  }
  return items
}
export function selectRecentNews(items: Omit<RecentNewsSource, 'id' | 'olderFallback'>[], excluded: string[], now: number) {
  const seen = new Set(excluded.map(canonicalNewsUrl).filter(Boolean))
  const candidates = items.filter(item => !seen.has(item.url) && Date.parse(item.publishedAt) <= now && now - Date.parse(item.publishedAt) <= 7 * 86400000)
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  const selected = candidates[0]
  return selected ? { ...selected, olderFallback: now - Date.parse(selected.publishedAt) > 48 * 3600000 } : null
}
