import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'node:crypto'
import { RECENT_NEWS_FEEDS, parseRecentFeed, selectRecentNews } from '../../../utils/recentNews'

export const runtime = 'nodejs'
export const maxDuration = 30
export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin')
  if (origin && origin !== req.nextUrl.origin) return NextResponse.json({ error: '請從閱讀網站新增文章。' }, { status: 403 })
  const body = await req.text()
  if (body.length > 64000) return NextResponse.json({ error: '文章排除清單太長。' }, { status: 400 })
  let excluded: string[]
  try {
    const input = JSON.parse(body)
    if (!Array.isArray(input.excludeUrls) || input.excludeUrls.length > 250 || input.excludeUrls.some((url: unknown) => typeof url !== 'string' || url.length > 2000)) throw new Error('Invalid input')
    excluded = input.excludeUrls
  } catch { return NextResponse.json({ error: '文章排除清單格式不正確。' }, { status: 400 }) }
  // Only these fixed publisher feeds are fetched. Client URLs are never fetch targets.
  const results = await Promise.allSettled(RECENT_NEWS_FEEDS.map(async feed => {
    const response = await fetch(feed.url, { next: { revalidate: 300 }, signal: AbortSignal.timeout(12000), redirect: 'error' })
    if (!response.ok) throw new Error('Feed unavailable')
    const xml = await response.text()
    if (xml.length > 3000000) throw new Error('Feed too large')
    return parseRecentFeed(xml, feed.source)
  }))
  const available = results.filter((result): result is PromiseFulfilledResult<ReturnType<typeof parseRecentFeed>> => result.status === 'fulfilled')
  if (!available.length) return NextResponse.json({ error: '新聞來源暫時未能連接，未新增任何文章，請稍後再試。' }, { status: 502 })
  const selected = selectRecentNews(available.flatMap(result => result.value), excluded, Date.now())
  if (!selected) return NextResponse.json({ error: '過去7日未有可新增、未收入書架的公開摘要；舊文章仍保留。' }, { status: 404 })
  const id = `recent-${createHash('sha256').update(selected.url).digest('hex').slice(0, 20)}`
  return NextResponse.json({ article: { ...selected, id } }, { headers: { 'Cache-Control': 'no-store' } })
}
