import type { BookData, ChapterMark } from './storage'

export interface DailyReadingMeta {
  id: string
  date: string
  title: string
  titleZh: string
  source: string
  publishedDate: string
  authors: string[]
  url: string
  verification: 'verified' | 'unverified'
  notice: string
  sentenceCount: number
  articlePath: string
  markdownPath: string
  revision: string
  coverage?: 'public-rss-summary'
}
export interface DailyReadingArticle extends DailyReadingMeta {
  sections: { heading: string; en: string; zh?: string; explanation: string }[]
  extras: { heading: string; text: string; position: 'before' | 'after' }[]
  glossary: { word: string; note: string }[]
  readingSource?: import('./recentNews').RecentNewsSource
}
export interface DailyReadingManifest { schemaVersion: 1; articles: DailyReadingMeta[] }

// A shelf folder is a view over existing chapters, not another book to sync.
export function dailyFolderContents(entries: DailyReadingMeta[], book?: BookData) {
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  const rows: { key: string; title: string; date: string; startIndex?: number; entry?: DailyReadingMeta;
    sourceUrl?: string; source?: string; coverage?: 'public-rss-summary' }[] = []
  const chapters = book?.chapters || []
  for (const chapter of [...chapters].reverse()) {
    const id = chapter.externalArticleId
    const entry = id ? byId.get(id) : undefined
    if (id) byId.delete(id)
    rows.push({ key: `chapter-${chapter.startIndex}`, title: entry?.titleZh || chapter.title,
      date: entry?.date || chapter.externalPublishedDate || id?.match(/^daily-(\d{4}-\d{2}-\d{2})$/)?.[1] || '',
      startIndex: chapter.startIndex, entry, sourceUrl: chapter.externalSourceUrl,
      source: chapter.externalSource, coverage: chapter.externalCoverage })
  }
  if (book?.sentences.length && !chapters.length) {
    rows.push({ key: 'legacy', title: book.title, date: '', startIndex: 0 })
  }
  for (const entry of byId.values()) {
    rows.push({ key: entry.id, title: entry.titleZh, date: entry.date, entry })
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date))
}

// Continue inside the selected chapter, not from its heading and not from another issue.
// Uses the existing synced book progress; explicit restart is a separate user action.
export function dailyReadingResumeIndex(book: BookData, startIndex: number, restart = false): number {
  if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex >= book.sentences.length) {
    throw new Error('章節已更新，請重新整理資料夾再試。')
  }
  if (restart) return startIndex
  const chapters = book.chapters || []
  const chapterIndex = chapters.findIndex(chapter => chapter.startIndex === startIndex)
  const endIndex = chapterIndex >= 0 ? chapters[chapterIndex + 1]?.startIndex ?? book.sentences.length : book.sentences.length
  return Number.isInteger(book.currentIndex) && book.currentIndex >= startIndex && book.currentIndex < endIndex
    ? book.currentIndex : startIndex
}

export function readingDate(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}
// 允許預先顯示聽日攞到嘅文章（每日自動導入會早一日準備）
export function readingDateAhead(days = 1): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + days * 86400000))
}
export function validateManifest(value: unknown): DailyReadingManifest {
  const data = value as DailyReadingManifest
  if (data?.schemaVersion !== 1 || !Array.isArray(data.articles)) throw new Error('每日文章目錄格式不正確')
  const dates = new Set<string>()
  for (const item of data.articles) {
    if (!item || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || item.id !== `daily-${item.date}` ||
      item.articlePath !== `/daily-reading/${item.date}.json` || item.markdownPath !== `/daily-reading/${item.date}.md` ||
      typeof item.title !== 'string' || typeof item.notice !== 'string' || typeof item.revision !== 'string' ||
      !Array.isArray(item.authors) || !['verified', 'unverified'].includes(item.verification) ||
      !Number.isInteger(item.sentenceCount) || item.sentenceCount < 1 || dates.has(item.date)) {
      throw new Error('每日文章目錄資料不完整')
    }
    dates.add(item.date)
  }
  return { schemaVersion: 1, articles: [...data.articles].sort((a, b) => b.date.localeCompare(a.date)) }
}
export async function loadDailyManifest(signal?: AbortSignal): Promise<DailyReadingManifest> {
  const response = await fetch('/daily-reading/index.json', { cache: 'no-store', signal })
  if (!response.ok) throw new Error('未能讀取每日文章目錄，請稍後再試')
  return validateManifest(await response.json())
}
export async function loadDailyArticle(meta: DailyReadingMeta, signal?: AbortSignal): Promise<DailyReadingArticle> {
  const response = await fetch(meta.articlePath, { cache: 'no-store', signal })
  if (!response.ok) throw new Error('未能讀取這篇陪讀文章，請稍後再試')
  const data = await response.json() as DailyReadingArticle
  if (data.id !== meta.id || data.revision !== meta.revision || !Array.isArray(data.sections) ||
    data.sections.length !== meta.sentenceCount || !Array.isArray(data.extras) || !Array.isArray(data.glossary) ||
    data.sections.some(section => typeof section.en !== 'string' || !section.en.trim() || typeof section.explanation !== 'string' || !section.explanation.trim())) {
    throw new Error('文章與目錄版本不一致，請重新載入')
  }
  return { ...data, ...meta }
}
function plain(text: string): string {
  return text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1')
}
// Same short-clause reading rhythm as epubParser: commas, colons and semicolons
// are page boundaries too, not just full stops. Protect embedded English terms
// and decimal numbers so explanations keep A.I., Dr. and 6.1% intact.
export function splitDailyCommentary(text: string): string[] {
  const dot = '\uE000'
  const comma = '\uE001'
  return plain(text).split(/\n+/).flatMap(line => {
    const protectedLine = line.trim()
      .replace(/\b(?:[A-Za-z]\.){2,}/g, word => word.replace(/\./g, dot))
      .replace(/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr)\./g, word => word.replace(/\./g, dot))
      .replace(/(\d)([.,])(?=\d)/g, (_, digit, punctuation) => digit + (punctuation === '.' ? dot : comma))
    const chunks = protectedLine.match(/[^.!?。！？;；,，:：]+(?:[.!?。！？;；,，:：]+[」』”’"')）]*|$)/g) || []
    return chunks.map(chunk => chunk.replace(/\uE000/g, '.').replace(/\uE001/g, ',').trim()).filter(Boolean)
  })
}
export function dailyReadingCards(article: DailyReadingArticle): string[] {
  const commentary = (heading: string, text: string) =>
    // Show the section heading once; subsequent short-clause pages are body only.
    splitDailyCommentary(text).map((chunk, index) => index === 0 ? `💡 ${heading}\n\n${chunk}` : chunk)
  const cards = [
    `📰 ${article.date}｜${article.title}\n${article.titleZh}`,
    `💡 ${article.source}｜${article.publishedDate}\n${article.authors.join('、')}\n${article.url}`,
    ...commentary('來源提示', article.notice),
    ' ',
  ]
  for (const extra of article.extras.filter(item => item.position === 'before')) {
    cards.push(...commentary(extra.heading, extra.text), ' ')
  }
  // Keep each quoted English sentence paired with its full translation.
  // All reader-facing commentary follows the site's short-clause page rhythm.
  for (const section of article.sections) {
    const sentence = section.zh ? `${section.en}\n\n${section.zh}` : section.en
    cards.push(sentence, ...commentary(section.heading, section.explanation), ' ')
  }
  for (const extra of article.extras.filter(item => item.position === 'after')) {
    cards.push(...commentary(extra.heading, extra.text), ' ')
  }
  return cards
}
// Pure immutable merge: a date/revision is imported once; updated chapters retain relative reading progress.
export function mergeDailyReading(book: BookData, article: DailyReadingArticle): { book: BookData; startIndex: number; changed: boolean } {
  const chapters = (book.chapters || []).map(chapter => ({ ...chapter }))
  if (!chapters.length && book.sentences.length) chapters.push({ title: book.title, startIndex: 0 })
  const chapterIndex = chapters.findIndex(chapter => chapter.externalArticleId === article.id)
  if (chapterIndex >= 0 && chapters[chapterIndex].externalRevision === article.revision) {
    return { book, startIndex: chapters[chapterIndex].startIndex, changed: false }
  }
  const cards = dailyReadingCards(article)
  const startIndex = chapterIndex < 0 ? book.sentences.length : chapters[chapterIndex].startIndex
  const endIndex = chapterIndex < 0 ? startIndex : (chapters[chapterIndex + 1]?.startIndex ?? book.sentences.length)
  const difference = cards.length - (endIndex - startIndex)
  const chapter: ChapterMark = { title: `${article.date} ${article.titleZh}`, startIndex,
    externalArticleId: article.id, externalRevision: article.revision,
    externalSourceUrl: article.url, externalPublishedDate: article.publishedDate,
    externalSource: article.source, ...(article.coverage ? { externalCoverage: article.coverage } : {}),
    ...(article.readingSource ? { externalReadingSource: article.readingSource } : {}) }
  if (chapterIndex < 0) chapters.push(chapter)
  else {
    chapters[chapterIndex] = chapter
    for (let index = chapterIndex + 1; index < chapters.length; index++) chapters[index].startIndex += difference
  }
  let currentIndex = book.currentIndex
  if (chapterIndex >= 0 && currentIndex >= endIndex) currentIndex += difference
  else if (chapterIndex >= 0 && currentIndex >= startIndex) currentIndex = startIndex + Math.min(currentIndex - startIndex, cards.length - 1)
  return { book: { ...book, chapters, currentIndex, sentences: [...book.sentences.slice(0, startIndex), ...cards, ...book.sentences.slice(endIndex)] }, startIndex, changed: true }
}
