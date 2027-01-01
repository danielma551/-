import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
import { parseReading, upsertManifest, validDate } from './import-daily-reading.mjs'

const source = await readFile(new URL('../app/utils/dailyReading.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
const exports = {}
new Function('exports', compiled)(exports)
const { mergeDailyReading, dailyReadingCards, validateManifest, loadDailyManifest, loadDailyArticle } = exports
const meta = { id: 'daily-2027-01-01', date: '2027-01-01', title: 'A reading example', titleZh: '閱讀示例', source: 'NYT', publishedDate: '2026-12-31', authors: ['Writer'], url: 'https://www.nytimes.com/example', verification: 'unverified', notice: 'Source not verified', sentenceCount: 1, articlePath: '/daily-reading/2027-01-01.json', markdownPath: '/daily-reading/2027-01-01.md', revision: 'first' }
const article = { ...meta, sections: [{ heading: '第一句', en: 'A short example.', explanation: '自然講解。' }], extras: [], glossary: [] }
const book = { id: 'external-reading', title: '外刊', sentences: ['existing'], chapters: [{ title: 'old', startIndex: 0 }], currentIndex: 0, uploadDate: 1, lastReadDate: 1 }

test('reopening the selected daily chapter continues from saved book progress', () => {
  const reading = { ...book, sentences: Array.from({ length: 20 }, (_, index) => `Sentence ${index}`),
    chapters: [{ title: 'Older', startIndex: 0 }, { title: 'Selected', startIndex: 4 }, { title: 'Later', startIndex: 12 }], currentIndex: 8 }
  assert.equal(exports.dailyReadingResumeIndex(reading, 4), 8)
  assert.equal(exports.dailyReadingResumeIndex(reading, 4, true), 4)
  assert.equal(exports.dailyReadingResumeIndex(reading, 12), 12)
  assert.equal(exports.dailyReadingResumeIndex({ ...reading, currentIndex: 12 }, 4), 4)
  assert.equal(exports.dailyReadingResumeIndex({ ...reading, currentIndex: NaN }, 4), 4)
  assert.equal(exports.dailyReadingResumeIndex({ ...reading, currentIndex: 999 }, 4), 4)
  assert.equal(reading.currentIndex, 8)
})
test('legacy external books and updated chapters preserve valid resume positions', () => {
  const legacy = { ...book, sentences: ['One', 'Two', 'Three'], chapters: [], currentIndex: 2 }
  assert.equal(exports.dailyReadingResumeIndex(legacy, 0), 2)
  const initial = mergeDailyReading(book, article).book
  const reading = { ...initial, currentIndex: initial.chapters[1].startIndex + 2 }
  const updated = mergeDailyReading(reading, { ...article, revision: 'updated' }).book
  assert.equal(exports.dailyReadingResumeIndex(updated, updated.chapters[1].startIndex), updated.currentIndex)
  for (const invalid of [-1, 999, 0.5]) assert.throws(() => exports.dailyReadingResumeIndex(legacy, invalid), /章節已更新/)
})
test('daily UI uses resume logic and separates restarting from reading, and labels RSS as short summaries', async () => {
  const page = await readFile(new URL('../app/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /index: dailyReadingResumeIndex\(book, startIndex, restart\)/)
  assert.match(page, /handleOpenDailyChapter\(row\.startIndex, chapter\?\.externalArticleId\)/)
  assert.match(page, /由頭閱讀/)
  assert.match(page, /新增近期摘要/)
  assert.match(page, /最多80詞/)
})
test('translation line becomes the right column on the sentence page', () => {
  const parsed = parseReading('# Reading\n## Title\n**A title**\n### One\n> Example sentence.\n\n**譯**：示例句子。\n\nExplanation.\n')
  assert.equal(parsed.sections[0].zh, '示例句子。')
  assert.equal(parsed.sections[0].explanation, 'Explanation.')
  const cards = dailyReadingCards({ ...article, sections: parsed.sections })
  assert.ok(cards.includes('Example sentence.\n\n示例句子。'))
  assert.ok(!cards.some(card => card.includes('Explanation.') && card.includes('Example sentence.')))
})
test('each sentence gets its own page and explanation follows on a separate card', () => {
  const two = { ...article, sections: [...article.sections, { heading: '第二句', en: 'Another sentence.', explanation: '第二句講解。' }] }
  const cards = dailyReadingCards(two).filter(card => card !== ' ')
  assert.ok(cards.includes('A short example.'))
  assert.ok(cards.includes('Another sentence.'))
  assert.ok(!cards.some(card => card.includes('A short example.') && card.includes('自然講解')))
  const first = cards.indexOf('A short example.')
  assert.equal(cards[first + 1], '💡 第一句\n\n自然講解。')
  assert.equal(cards[first + 2], 'Another sentence.')
})

test('subtitle heading appears on the first explanation page only, never on later short clauses', () => {
  const heading = '副標題 · 先給你一個數字，再把它收回'
  const explanation = '先睇結果。再睇背景。市場正越嚟越懷疑AI投資故事。'
  const cards = dailyReadingCards({ ...article, sections: [{ ...article.sections[0], heading, explanation }] })
  const start = cards.indexOf('A short example.')
  assert.deepEqual(cards.slice(start + 1, start + 4), [`💡 ${heading}\n\n先睇結果。`, '再睇背景。', '市場正越嚟越懷疑AI投資故事。'])
  assert.equal(cards.filter(card => card.includes(heading)).length, 1)
})
test('screenshot regression: title guide uses the same comma and colon pages as regular books', () => {
  const text = '呢個標題有個幾巧妙嘅對比：投資者捱過咗2026年，但佢哋年初嗰啲想法，就未必經得起現實考驗。'
  const expected = ['呢個標題有個幾巧妙嘅對比：', '投資者捱過咗2026年，', '但佢哋年初嗰啲想法，', '就未必經得起現實考驗。']
  assert.deepEqual(exports.splitDailyCommentary(text), expected)
  const cards = dailyReadingCards({ ...article, extras: [{ heading: '先一齊睇標題', text, position: 'before' }] })
  const start = cards.indexOf(`💡 先一齊睇標題\n\n${expected[0]}`)
  assert.ok(start >= 0)
  assert.deepEqual(cards.slice(start, start + expected.length), [`💡 先一齊睇標題\n\n${expected[0]}`, ...expected.slice(1)])
  assert.equal(cards.filter(card => card.startsWith('💡 先一齊睇標題')).length, 1)
  assert.ok(!cards.some(card => card.includes(text)))
})
test('an already imported paragraph chapter is replaced, without duplicating or altering later books', () => {
  const text = '呢個標題有個幾巧妙嘅對比：投資者捱過咗2026年，但佢哋年初嗰啲想法，就未必經得起現實考驗。'
  const old = { ...book, sentences: ['existing', `💡 先一齊睇標題\n\n${text}`, 'later'], currentIndex: 2,
    chapters: [...book.chapters, { title: '舊版', startIndex: 1, externalArticleId: meta.id, externalRevision: 'cards-v3' }, { title: '後來章節', startIndex: 2 }] }
  const revised = { ...article, revision: 'cards-v4', extras: [{ heading: '先一齊睇標題', text, position: 'before' }] }
  const result = mergeDailyReading(old, revised)
  assert.equal(result.book.chapters.length, 3)
  assert.equal(result.book.chapters[1].externalRevision, 'cards-v4')
  assert.equal(result.book.sentences[0], 'existing')
  assert.equal(result.book.sentences.at(-1), 'later')
  assert.equal(result.book.sentences[result.book.currentIndex], 'later')
  assert.ok(!result.book.sentences.some(card => card.includes(text)))
  assert.equal(old.sentences[1], `💡 先一齊睇標題\n\n${text}`)
  assert.equal(mergeDailyReading(result.book, revised).changed, false)
})
test('all commentary types split into short pages and preserve trailing text', () => {
  const text = '第一小句，第二小句；第三小句。\n\n尾句未有標點'
  const expected = ['第一小句，', '第二小句；', '第三小句。', '尾句未有標點']
  assert.deepEqual(exports.splitDailyCommentary(text), expected)
  const cards = dailyReadingCards({ ...article, notice: text,
    sections: [{ ...article.sections[0], explanation: text }],
    extras: [{ heading: '總結', text, position: 'after' }] })
  for (const heading of ['來源提示', '第一句', '總結']) {
    const start = cards.indexOf(`💡 ${heading}\n\n${expected[0]}`)
    assert.ok(start >= 0)
    assert.deepEqual(cards.slice(start, start + expected.length), [`💡 ${heading}\n\n${expected[0]}`, ...expected.slice(1)])
    assert.equal(cards.filter(card => card.startsWith(`💡 ${heading}\n`)).length, 1)
  }
})
test('commentary preserves abbreviations, decimals, quotes and English sentence boundaries', () => {
  assert.deepEqual(exports.splitDailyCommentary('Dr. Kim講A.I.升6.1%，約1,000人受影響。下一句。'),
    ['Dr. Kim講A.I.升6.1%，', '約1,000人受影響。', '下一句。'])
  assert.deepEqual(exports.splitDailyCommentary('佢話「唔係咁。」再諗一諗。'), ['佢話「唔係咁。」', '再諗一諗。'])
  assert.deepEqual(exports.splitDailyCommentary('First clause, second clause. Last line'), ['First clause,', 'second clause.', 'Last line'])
})
test('real imported article never bundles a multi-clause guide or explanation on one page', async () => {
  const actual = JSON.parse(await readFile(new URL('../public/daily-reading/2027-01-01.json', import.meta.url), 'utf8'))
  const cards = dailyReadingCards(actual)
  for (const item of [...actual.extras, ...actual.sections.map(section => ({ heading: section.heading, text: section.explanation }))]) {
    const parts = exports.splitDailyCommentary(item.text)
    const expected = parts.map((part, index) => index === 0 ? `💡 ${item.heading}\n\n${part}` : part)
    const start = cards.indexOf(expected[0])
    assert.ok(start >= 0)
    assert.deepEqual(cards.slice(start, start + expected.length), expected)
    assert.equal(cards.filter(card => card.startsWith(`💡 ${item.heading}\n\n`)).length, 1)
  }
  assert.equal(cards.filter(card => card.includes('投資者捱過咗2026年，')).length, 1)
  for (const section of actual.sections) assert.ok(cards.includes(`${section.en}\n\n${section.zh}`))
})

test('daily folder shows new issues and older synced chapters without changing the book', () => {
  const saved = mergeDailyReading(book, article).book
  const next = { ...meta, date: '2027-01-02', id: 'daily-2027-01-02' }
  const rows = exports.dailyFolderContents([meta, next], saved)
  assert.deepEqual(rows.map(row => row.date), ['2027-01-02', '2027-01-01', ''])
  assert.equal(rows[0].startIndex, undefined)
  assert.equal(rows[1].startIndex, 1)
  assert.equal(rows[2].title, 'old')
  assert.equal(saved.chapters[0].title, 'old')
  assert.equal(exports.dailyFolderContents([], saved).length, 2)
})
test('folder stays available without a book or catalog, including older unchaptered books', () => {
  assert.equal(exports.dailyFolderContents([]).length, 0)
  assert.equal(exports.dailyFolderContents([meta]).length, 1)
  const legacy = { ...book, chapters: [] }
  assert.equal(exports.dailyFolderContents([], legacy)[0].startIndex, 0)
  const updated = mergeDailyReading(legacy, article).book
  assert.deepEqual(exports.dailyFolderContents([meta], updated).map(row => row.startIndex), [1, 0])
})
test('same date with a new revision remains a single shelf entry', () => {
  const saved = mergeDailyReading(book, article).book
  const rows = exports.dailyFolderContents([{ ...meta, revision: 'updated' }], saved)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].entry.revision, 'updated')
  assert.equal(rows[0].startIndex, 1)
})

test('parser preserves decimal and abbreviated words in one quoted sentence', () => {
  const parsed = parseReading('# Reading\n\n## Title\n**A reading example**\n\nIntroduction.\n\n### One\n> A.I. growth was 6.1 percent.\n\nA natural explanation.\n\n## Closing\nA summary.\n- **growth**：增長。')
  assert.equal(parsed.sections.length, 1)
  assert.equal(parsed.sections[0].en, 'A.I. growth was 6.1 percent.')
  assert.equal(parsed.sections[0].explanation, 'A natural explanation.')
  assert.equal(parsed.extras[0].position, 'before')
  assert.equal(parsed.extras[1].position, 'after')
  assert.equal(parsed.glossary[0].word, 'growth')
})
test('parser rejects incomplete material and removes Markdown escapes', () => {
  assert.throws(() => parseReading('# Empty'), /must include/)
  assert.throws(() => parseReading('# Reading\n## Title\n**A title**\n### One\n> Empty explanation.'), /Missing explanation/)
  assert.equal(parseReading('# Reading\n## Title\n**A title**\n### One\n> S\\&P is an example.\n\nExplanation.').sections[0].en, 'S&P is an example.')
})
test('calendar rejects impossible dates and traversal', () => {
  assert.ok(validDate('2028-02-29'))
  assert.ok(!validDate('2027-02-29'))
  assert.ok(!validDate('../2027-01-01'))
})
test('manifest replaces the same date and preserves previous articles', () => {
  const initial = { schemaVersion: 1, articles: [{ ...meta, revision: 'old' }, { ...meta, date: '2026-12-30' }] }
  const next = upsertManifest(initial, meta)
  assert.equal(next.articles.length, 2)
  assert.equal(next.articles[0].revision, 'first')
  assert.equal(initial.articles[0].revision, 'old')
  assert.throws(() => upsertManifest({}, meta), /Invalid/)
})
test('manifest rejects duplicate dates and unsafe asset paths', () => {
  assert.equal(validateManifest({ schemaVersion: 1, articles: [meta] }).articles.length, 1)
  assert.throws(() => validateManifest({ schemaVersion: 1, articles: [meta, meta] }))
  assert.throws(() => validateManifest({ schemaVersion: 1, articles: [{ ...meta, articlePath: 'https://example.com/content' }] }))
})
test('new reading appends without changing existing books or progress', () => {
  const result = mergeDailyReading(book, article)
  assert.equal(result.startIndex, 1)
  assert.equal(result.book.sentences[0], 'existing')
  assert.equal(result.book.currentIndex, 0)
  assert.equal(book.sentences.length, 1)
  assert.equal(result.book.chapters[1].externalArticleId, article.id)
  assert.ok(dailyReadingCards(article).some(card => card.includes(meta.notice)))
})
test('repeated sync does not duplicate a chapter', () => {
  const first = mergeDailyReading(book, article)
  const second = mergeDailyReading(first.book, article)
  assert.equal(second.changed, false)
  assert.equal(second.book.sentences.length, first.book.sentences.length)
  assert.equal(second.book.chapters.length, 2)
})
test('same-day revision replaces the old chapter and shifts later offsets', () => {
  const first = mergeDailyReading(book, article).book
  const later = { ...article, id: 'daily-2027-01-02', date: '2027-01-02' }
  const withLater = mergeDailyReading(first, later).book
  const start = withLater.chapters[2].startIndex
  const readingLater = { ...withLater, currentIndex: start + 1 }
  const revised = { ...article, revision: 'second', sections: [...article.sections, { heading: '第二句', en: 'Another example.', explanation: '多一句。' }] }
  const result = mergeDailyReading(readingLater, revised)
  assert.equal(result.book.chapters.length, 3)
  assert.equal(result.book.chapters[2].startIndex, start + 3)
  assert.equal(result.book.currentIndex, start + 4)
})
test('shorter revision clamps progress inside the changed chapter', () => {
  const long = { ...article, sections: [...article.sections, ...article.sections, ...article.sections] }
  const initial = mergeDailyReading(book, long).book
  initial.currentIndex = initial.sentences.length - 1
  const result = mergeDailyReading(initial, { ...article, revision: 'shorter' })
  assert.ok(result.book.currentIndex < result.book.sentences.length)
  assert.equal(result.book.sentences[0], 'existing')
})
test('failed fetch and mismatched revisions are surfaced rather than silently reused', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => ({ ok: false })
    await assert.rejects(loadDailyManifest(), /未能/)
    await assert.rejects(loadDailyArticle(meta), /未能/)
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ ...article, revision: 'different' }) })
    await assert.rejects(loadDailyArticle(meta), /版本不一致/)
  } finally { globalThis.fetch = originalFetch }
})
