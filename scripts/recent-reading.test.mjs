import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { NextRequest } = require('next/server')

async function load(file, dependencies = {}) {
  const code = ts.transpileModule(await readFile(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  new Function('exports', 'require', code)(exports, id => { if (!(id in dependencies)) throw Error(`Unmocked import: ${id}`); return dependencies[id] })
  return exports
}
const news = await load('../app/utils/recentNews.ts')
const daily = await load('../app/utils/dailyReading.ts')
const recent = await load('../app/utils/recentReading.ts', { './dailyReading': daily, './recentNews': news })
const base = { title: 'A recent technology report', url: 'https://nytimes.com/2027/01/01/technology/example.html',
  source: 'The New York Times', publishedAt: new Date().toISOString(), authors: [],
  sentences: ['A recent technology report', 'A.I. demand grew by 6.1 percent.'], coverage: 'public-rss-summary' }
const source = { ...base, id: 'recent-0123456789abcdef0123', olderFallback: false }
const explanation = '呢句先講需求點樣變，先捉住意思，再睇用字。你可以先將主句讀通，數字係比較嘅結果，唔係每個人嘅情況。作者用短句放低一個起點，後面先慢慢補返背景，所以唔使一次過記晒每個字。\n\n再睇demand，喺呢度講嘅係需求，唔係某個人發命令。grow就係慢慢增加嘅意思；兩個字連埋，就寫出咗變化。你可以先理解佢想講乜，再留意數字幫句子加咗幾多具體資訊。\n\n連返標題睇，呢句開始幫你知道報道關注邊一種轉變。不过我哋手上只得摘要，唔可以由呢句推到所有公司都一樣。先保留呢個分別，讀落去先唔會將未講嘅部分當成定論。'
const lesson = { titleZh: '近期科技報道', sections: source.sentences.map((_, index) => ({ index, zh: `翻譯${index}。`, explanation })),
  summary: '標題先帶出今次想睇嘅變化，摘要再交代一個具體數字，讀者可以先比較兩句各自做緊乜。不過手上仍然只係公開摘要，未有全文資料，唔應該擴大成其他結論。',
  glossary: [{ word: 'demand', note: '需求。' }], practice: [{ pattern: 'At first, I expected …, but …', note: '先講預期再講轉變。' }, { pattern: 'Although …, it remained …', note: '先承認結果，再講限制。' }] }

test('recent API rejects cross-origin and malformed exclusions before fetching any feeds', async () => {
  const api = await load('../app/api/daily-reading/recent/route.ts', { 'next/server': require('next/server'), 'node:crypto': require('node:crypto'), '../../../utils/recentNews': news })
  const original = globalThis.fetch
  let calls = 0
  try {
    globalThis.fetch = async () => { calls++; throw Error('must not fetch') }
    assert.equal((await api.POST(new NextRequest('https://reading.test/api/daily-reading/recent', { method: 'POST', headers: { origin: 'https://evil.test' }, body: JSON.stringify({ excludeUrls: [] }) }))).status, 403)
    assert.equal((await api.POST(new NextRequest('https://reading.test/api/daily-reading/recent', { method: 'POST', body: JSON.stringify({ excludeUrls: ['x'.repeat(2001)] }) }))).status, 400)
    assert.equal(calls, 0)
  } finally { globalThis.fetch = original }
})
test('recent API uses only fixed publisher feeds and tolerates one unavailable publisher', async () => {
  const api = await load('../app/api/daily-reading/recent/route.ts', { 'next/server': require('next/server'), 'node:crypto': require('node:crypto'), '../../../utils/recentNews': news })
  const original = globalThis.fetch
  const targets = []
  try {
    const xml = `<rss><item><title>A recent report</title><link>${base.url}</link><pubDate>${new Date().toUTCString()}</pubDate><description>A public summary.</description></item></rss>`
    globalThis.fetch = async url => { targets.push(url); if (url.includes('feeds.a.dj')) throw Error('unavailable'); return { ok: true, text: async () => xml } }
    const response = await api.POST(new NextRequest('https://reading.test/api/daily-reading/recent', { method: 'POST', body: JSON.stringify({ excludeUrls: ['https://evil.test/private'] }) }))
    assert.equal(response.status, 200)
    const data = await response.json()
    assert.match(data.article.id, /^recent-[a-f0-9]{20}$/)
    assert.equal(data.article.coverage, 'public-rss-summary')
    assert.deepEqual(targets, news.RECENT_NEWS_FEEDS.map(feed => feed.url))
    const excluded = await api.POST(new NextRequest('https://reading.test/api/daily-reading/recent', { method: 'POST', body: JSON.stringify({ excludeUrls: [base.url] }) }))
    assert.equal(excluded.status, 404)
  } finally { globalThis.fetch = original }
})
test('RSS parser decodes public metadata, dates and authors without treating it as full text', () => {
  const xml = '<rss><item><title><![CDATA[Tech &amp; demand]]></title><link>https://www.nytimes.com/2027/01/01/technology/example.html?utm_source=feed</link><pubDate>Fri, 01 Jan 2027 10:01:46 +0000</pubDate><dc:creator>A Writer</dc:creator><description><![CDATA[<p>A.I. demand grew by 6.1 percent.</p>]]></description></item></rss>'
  const [item] = news.parseRecentFeed(xml, base.source)
  assert.equal(item.title, 'Tech & demand')
  assert.equal(item.url, base.url)
  assert.equal(item.publishedAt, '2027-01-01T10:01:46.000Z')
  assert.deepEqual(item.authors, ['A Writer'])
  assert.equal(item.coverage, 'public-rss-summary')
  assert.ok(item.sentences.includes('A.I. demand grew by 6.1 percent.'))
})
test('canonical URL blocks unsafe hosts, credentials and protocols; query variants deduplicate', () => {
  assert.equal(news.canonicalNewsUrl(base.url + '?tracking=1#part'), base.url)
  for (const url of ['http://nytimes.com/a', 'https://nytimes.com.evil.test/a', 'https://127.0.0.1/a', 'https://user:pass@wsj.com/a', 'file:///private/data']) assert.equal(news.canonicalNewsUrl(url), null)
})
test('selection uses newest unimported source within 48 hours and flags seven-day fallback', () => {
  const now = Date.parse('2027-01-01T12:00:00Z')
  const older = { ...base, url: 'https://wsj.com/older', publishedAt: '2026-12-29T12:00:00Z' }
  const fresh = { ...base, publishedAt: '2027-01-01T10:00:00Z' }
  assert.equal(news.selectRecentNews([older, fresh], [], now).url, base.url)
  assert.equal(news.selectRecentNews([older, fresh], [base.url + '?x=1'], now).olderFallback, true)
  assert.equal(news.selectRecentNews([{ ...older, publishedAt: '2026-12-01T00:00:00Z' }], [], now), null)
  assert.equal(news.selectRecentNews([{ ...fresh, publishedAt: '2027-01-02T00:00:00Z' }], [], now), null)
})
test('quote budget stops at complete sentences within 80 words', () => {
  const sentences = news.shortSourceSentences('A title', 'A short public sentence. Another ' + 'word '.repeat(100) + '.')
  assert.deepEqual(sentences, ['A title', 'A short public sentence.'])
})
test('bad feed items without date, allowed URL or summary are never selected', () => {
  for (const body of ['<title>Title</title>', '<title>Title</title><link>https://evil.test/a</link><description>A summary.</description><pubDate>Jan 1 2027</pubDate>']) assert.deepEqual(news.parseRecentFeed(`<item>${body}</item>`, base.source), [])
})
test('lesson locks source English, URL and dates instead of accepting invented model quotations', () => {
  const article = recent.recentLessonArticle(source, { ...lesson, en: 'Invented quote', url: 'https://evil.test' })
  assert.deepEqual(article.sections.map(section => section.en), source.sentences)
  assert.equal(article.url, source.url)
  assert.ok(article.notice.includes('不是文章全文'))
  assert.ok(article.notice.includes('未提供作者'))
  assert.equal(article.coverage, 'public-rss-summary')
  const book = { id: 'external-reading', title: '外刊', sentences: ['Old book'], currentIndex: 0, uploadDate: 1, lastReadDate: 1 }
  const saved = daily.mergeDailyReading(book, article).book
  const rows = daily.dailyFolderContents([], saved)
  assert.equal(rows[0].sourceUrl, source.url)
  assert.equal(rows[0].coverage, 'public-rss-summary')
  assert.ok(saved.sentences.includes('再睇用字。'))
  assert.equal(daily.mergeDailyReading(saved, article).changed, false)
})
test('incomplete, reordered or non-source model vocabulary rejects the entire lesson', () => {
  const cases = [
    [{ ...lesson, sections: [] }, /自然講解要求/],
    [{ ...lesson, sections: [...lesson.sections].reverse() }, /未新增/],
    [{ ...lesson, glossary: [{ word: 'invented-word', note: 'wrong' }] }, /未新增/],
    [{ ...lesson, summary: '' }, /自然講解要求/],
  ]
  for (const [invalid, message] of cases) assert.throws(() => recent.recentLessonArticle(source, invalid), message)
})
test('reader style uses concrete examples, connected paragraphs, summary and self-written practice', () => {
  assert.match(recent.READER_STYLE_PROMPT, /具體語氣示範/)
  assert.match(recent.READER_STYLE_PROMPT, /唔使急住背時態名稱/)
  assert.match(recent.READER_STYLE_PROMPT, /3至4個連貫段落/)
  const article = recent.recentLessonArticle(source, lesson)
  assert.match(article.revision, /reader-style-v2/)
  assert.deepEqual(article.readingSource.sentences, source.sentences)
  assert.ok(article.extras.some(item => item.heading === '想試寫，就由一件小事開始' && item.text.includes('唔係報道原句')))
  const updated = recent.recentLessonArticle(source, { ...lesson, summary: lesson.summary + '再留意前後句點接。' })
  assert.notEqual(updated.revision, article.revision)
})
test('thin dictionary-style explanations and absent practice fail before saving', () => {
  for (const value of [{ ...lesson, sections: lesson.sections.map(section => ({ ...section, explanation: '詞彙：需求。語法：過去時。' })) },
    { ...lesson, sections: lesson.sections.map(section => ({ ...section, explanation: explanation.replace(/\n\n/g, '') })) },
    { ...lesson, sections: lesson.sections.map(section => ({ ...section, explanation: '詞彙：demand\n\n' + explanation })) }, { ...lesson, practice: [] }]) {
    assert.throws(() => recent.recentLessonArticle(source, value), /自然講解要求/)
  }
})
test('stored source and legacy bilingual cards can be rewritten without inventing English', () => {
  const article = recent.recentLessonArticle(source, lesson)
  const book = { id: 'external-reading', title: '外刊', sentences: [], chapters: [], currentIndex: 0, uploadDate: 1, lastReadDate: 1 }
  const saved = daily.mergeDailyReading(book, article).book
  assert.deepEqual(recent.savedRecentSource(saved, source.id).sentences, source.sentences)
  const legacy = { ...saved, chapters: saved.chapters.map(chapter => ({ ...chapter, externalReadingSource: undefined })) }
  assert.deepEqual(recent.savedRecentSource(legacy, source.id).sentences, source.sentences)
  assert.equal(recent.savedRecentSource(legacy, source.id).url, source.url)
  assert.throws(() => recent.savedRecentSource({ ...saved, sentences: [], chapters: legacy.chapters }, source.id), /不能安全重寫/)
})
test('rewriting a saved issue replaces only its lesson and keeps later chapters and original quotations', async () => {
  let book = { id: 'external-reading', title: '外刊', sentences: ['Keep previous'], chapters: [{ title: 'Previous', startIndex: 0 }], currentIndex: 0, uploadDate: 1, lastReadDate: 1 }
  const oldArticle = recent.recentLessonArticle(source, lesson)
  book = daily.mergeDailyReading(book, oldArticle).book
  book = { ...book, sentences: [...book.sentences, 'Keep later'], chapters: [...book.chapters, { title: 'Later', startIndex: book.sentences.length }], currentIndex: book.sentences.length }
  const revised = recent.recentLessonArticle(source, { ...lesson, summary: lesson.summary + '新風格講解。' })
  let writes = 0
  const external = await load('../app/utils/externalReading.ts', { './bookDB': { getAllBooksFromIDB: async () => [book], saveBookToIDB: async value => { book = value; writes++ } },
    './dailyReading': daily, './recentReading': { savedRecentSource: recent.savedRecentSource, rewriteRecentSource: async actual => { assert.deepEqual(actual.sentences, source.sentences); return revised } }, './recentNews': news })
  const result = await external.rewriteRecentReading(source.id, 'test-only', () => {})
  assert.equal(writes, 1)
  assert.equal(book.chapters.length, 3)
  assert.equal(book.sentences[0], 'Keep previous')
  assert.equal(book.sentences[book.currentIndex], 'Keep later')
  assert.deepEqual(book.chapters[1].externalReadingSource.sentences, source.sentences)
  assert.equal(result.startIndex, 1)
})
test('a source metadata change during rewriting is not overwritten', async () => {
  const article = recent.recentLessonArticle(source, lesson)
  let book = daily.mergeDailyReading({ id: 'external-reading', title: '外刊', sentences: [], chapters: [], currentIndex: 0, uploadDate: 1, lastReadDate: 1 }, article).book
  let writes = 0
  const external = await load('../app/utils/externalReading.ts', { './bookDB': { getAllBooksFromIDB: async () => [book], saveBookToIDB: async () => { writes++ } },
    './dailyReading': daily, './recentReading': { savedRecentSource: recent.savedRecentSource, rewriteRecentSource: async () => {
      book = { ...book, chapters: book.chapters.map(chapter => ({ ...chapter, externalReadingSource: { ...source, authors: ['A corrected author'] } })) }
      return article
    } }, './recentNews': news })
  await assert.rejects(external.rewriteRecentReading(source.id, 'test-only', () => {}), /原文版本已改/)
  assert.equal(writes, 0)
  assert.deepEqual(book.chapters[0].externalReadingSource.authors, ['A corrected author'])
})
test('failed rewriting leaves the old lesson untouched', async () => {
  const article = recent.recentLessonArticle(source, lesson)
  const book = daily.mergeDailyReading({ id: 'external-reading', title: '外刊', sentences: [], chapters: [], currentIndex: 0, uploadDate: 1, lastReadDate: 1 }, article).book
  let writes = 0
  const external = await load('../app/utils/externalReading.ts', { './bookDB': { getAllBooksFromIDB: async () => [book], saveBookToIDB: async () => { writes++ } },
    './dailyReading': daily, './recentReading': { savedRecentSource: recent.savedRecentSource, rewriteRecentSource: async () => { throw Error('model failed') } }, './recentNews': news })
  await assert.rejects(external.rewriteRecentReading(source.id, 'test-only', () => {}), /model failed/)
  assert.equal(writes, 0)
})
test('stored sources can be older than seven days but cannot change chapter provenance', () => {
  const article = recent.recentLessonArticle(source, lesson)
  const saved = daily.mergeDailyReading({ id: 'external-reading', title: '外刊', sentences: [], chapters: [], currentIndex: 0, uploadDate: 1, lastReadDate: 1 }, article).book
  const olderSource = { ...source, publishedAt: new Date(Date.now() - 10 * 86400000).toISOString() }
  const olderBook = { ...saved, chapters: saved.chapters.map(chapter => ({ ...chapter, externalReadingSource: olderSource })) }
  assert.throws(() => recent.validateRecentSource(olderSource), /來源資料/)
  assert.equal(recent.savedRecentSource(olderBook, source.id).publishedAt, olderSource.publishedAt)
  for (const replacement of [{ ...source, url: 'https://wsj.com/different' }, { ...source, sentences: [source.title, 'word '.repeat(90)] }]) {
    assert.throws(() => recent.savedRecentSource({ ...saved, chapters: saved.chapters.map(chapter => ({ ...chapter, externalReadingSource: replacement })) }, source.id))
  }
})
test('legacy recovery preserves quoted and numeric-leading English headlines', () => {
  for (const title of ['2027: A year to watch', '“Another year” begins']) {
    const article = recent.recentLessonArticle({ ...source, title, sentences: [title, source.sentences[1]] }, lesson)
    const saved = daily.mergeDailyReading({ id: 'external-reading', title: '外刊', sentences: [], chapters: [], currentIndex: 0, uploadDate: 1, lastReadDate: 1 }, article).book
    const legacy = { ...saved, chapters: saved.chapters.map(chapter => ({ ...chapter, externalReadingSource: undefined })) }
    assert.deepEqual(recent.savedRecentSource(legacy, source.id).sentences, [title, source.sentences[1]])
  }
})
test('malformed model items are rejected with a recoverable message', () => {
  for (const invalid of [{ ...lesson, sections: [null] }, { ...lesson, practice: [null, null] }, { ...lesson, glossary: [null] }]) {
    assert.throws(() => recent.recentLessonArticle(source, invalid), /自然講解要求|未新增/)
  }
})
test('source validator rejects future and oversized quotations', () => {
  assert.equal(recent.validateRecentSource(source).id, source.id)
  assert.throws(() => recent.validateRecentSource({ ...source, publishedAt: '2100-01-01T00:00:00Z' }))
  assert.throws(() => recent.validateRecentSource({ ...source, sentences: [source.title, 'word '.repeat(90)] }))
})
test('missing key, source failure and model failure do not return a fake lesson', async () => {
  const original = globalThis.fetch
  try {
    await assert.rejects(recent.fetchRecentReading([], '', () => {}), /先在/)
    globalThis.fetch = async () => ({ ok: false, json: async () => ({ error: '新聞來源暫時未能連接' }) })
    await assert.rejects(recent.fetchRecentReading([], 'test-only', () => {}), /新聞來源/)
    let count = 0
    globalThis.fetch = async () => ++count === 1 ? { ok: true, json: async () => ({ article: source }) } : { ok: false, status: 429 }
    await assert.rejects(recent.fetchRecentReading([], 'test-only', () => {}), /額度不足/)
  } finally { globalThis.fetch = original }
})
test('successful source and model responses preserve one-to-one translations', async () => {
  const original = globalThis.fetch
  const stages = []
  let count = 0
  try {
    globalThis.fetch = async () => ++count === 1 ? { ok: true, json: async () => ({ article: source }) } : { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(lesson) } }] }) }
    const article = await recent.fetchRecentReading([], 'test-only', text => stages.push(text))
    assert.equal(article.sections.length, source.sentences.length)
    assert.equal(stages.length, 2)
    assert.equal(count, 2)
  } finally { globalThis.fetch = original }
})
test('a failed lesson never writes to the original book', async () => {
  const old = { id: 'external-reading', title: '外刊', sentences: ['Keep original'], chapters: [], currentIndex: 0, uploadDate: 1, lastReadDate: 1 }
  let saves = 0
  const external = await load('../app/utils/externalReading.ts', { './bookDB': { getAllBooksFromIDB: async () => [old], saveBookToIDB: async () => { saves++ } },
    './dailyReading': daily, './recentReading': { fetchRecentReading: async () => { throw Error('upstream failure') } }, './recentNews': news })
  await assert.rejects(external.addRecentReading('test-only', [], () => {}), /upstream/)
  assert.equal(saves, 0)
  assert.deepEqual(old.sentences, ['Keep original'])
})
test('concurrent additions share a queue and a fresh source URL never creates duplicate chapters', async () => {
  let book = { id: 'external-reading', title: '外刊', sentences: ['Keep original'], chapters: [], currentIndex: 0, uploadDate: 1, lastReadDate: 1 }
  let saves = 0
  const article = recent.recentLessonArticle(source, lesson)
  const external = await load('../app/utils/externalReading.ts', { './bookDB': { getAllBooksFromIDB: async () => [book], saveBookToIDB: async value => { book = value; saves++ } },
    './dailyReading': daily, './recentReading': { fetchRecentReading: async () => article }, './recentNews': news })
  await Promise.all([external.addRecentReading('test-only', [], () => {}), external.addRecentReading('test-only', [], () => {})])
  assert.equal(saves, 1)
  assert.equal(book.chapters.filter(chapter => chapter.externalArticleId === source.id).length, 1)
  assert.equal(book.sentences[0], 'Keep original')
})
