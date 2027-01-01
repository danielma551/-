import { createHash } from 'node:crypto'
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || '') &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
}
export function plainMarkdown(text) {
  return text.replace(/\\([&*_`])/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim()
}
// Keep complete quoted sentences intact: never split on periods in A.I., names or decimals.
export function parseReading(markdown) {
  const blocks = markdown.replace(/\r\n/g, '\n').split(/(?=^#{2,3} )/m)
  const sections = []
  const extras = []
  let title = ''
  for (const block of blocks.slice(1)) {
    const lines = block.trim().split('\n')
    const heading = plainMarkdown(lines.shift().replace(/^#{2,3} /, ''))
    const body = lines.join('\n').replace(/^---\s*$/gm, '').trim()
    const quote = body.match(/^> [A-Za-z][\s\S]*?(?=\n\s*\n|$)/m)
    if (quote) {
      const en = plainMarkdown(quote[0].replace(/^> ?/gm, '').replace(/\n/g, ' '))
      let explanation = body.slice(quote.index + quote[0].length).trim()
      const translation = explanation.match(/^\*\*譯\*\*[：:]\s*(.+?)(?:\n\s*\n|$)/)
      let zh
      if (translation) {
        zh = plainMarkdown(translation[1])
        explanation = explanation.slice(translation[0].length).trim()
      }
      if (!explanation) throw new Error(`Missing explanation: ${heading}`)
      sections.push({ heading, en, ...(zh ? { zh } : {}), explanation })
    } else if (body) {
      const titleLine = body.match(/^\*\*([A-Za-z].+)\*\*$/m)
      if (!title && titleLine) {
        title = titleLine[1]
        extras.push({ heading, text: body.replace(titleLine[0], '').trim(), position: 'before' })
      } else {
        extras.push({ heading, text: body, position: sections.length ? 'after' : 'before' })
      }
    }
  }
  if (!title || !sections.length) throw new Error('Markdown must include an English title and quoted sentences with explanations')
  const glossary = [...markdown.matchAll(/^- \*\*([^*]+)\*\*[：:]\s*(.+)$/gm)]
    .map(match => ({ word: match[1].trim(), note: match[2].trim() }))
  return { title, sections, extras, glossary }
}
export function upsertManifest(manifest, entry) {
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.articles)) throw new Error('Invalid existing manifest')
  return { schemaVersion: 1, articles: [...manifest.articles.filter(item => item.date !== entry.date), entry]
    .sort((a, b) => b.date.localeCompare(a.date)) }
}
async function atomicWrite(target, text) {
  const temporary = `${target}.tmp`
  await writeFile(temporary, text, 'utf8')
  await rename(temporary, target)
}
export async function importReading(options) {
  if (!validDate(options.date) || !validDate(options.published)) throw new Error('Use valid YYYY-MM-DD reading and publication dates')
  if (!options.md || !options.source || !options.authors || !options.url) throw new Error('Missing --md, --source, --authors or --url')
  const url = new URL(options.url)
  if (url.protocol !== 'https:' || !/^(www\.)?(nytimes\.com|wsj\.com|theconversation\.com|propublica\.org)$/.test(url.hostname)) throw new Error('Use the original NYT, WSJ, The Conversation or ProPublica HTTPS article URL')
  const verification = options.verification || 'unverified'
  if (!['verified', 'unverified'].includes(verification)) throw new Error('Invalid verification status')
  const markdown = await readFile(path.resolve(options.md), 'utf8')
  const parsed = parseReading(markdown)
  const notice = options.notice || (verification === 'unverified'
    ? '此篇沿用既有收錄文字作語言學習；報道來源及數據未重新核實，請勿當作已核實新聞或投資依據。'
    : '只分析合法取得的可見文字，並以原文頁所載資料為準。')
  const meta = { id: `daily-${options.date}`, date: options.date, title: parsed.title,
    titleZh: options['title-zh'] || '每日英文精讀', source: options.source,
    publishedDate: options.published, authors: options.authors.split('|').map(name => name.trim()).filter(Boolean),
    url: url.href, verification, notice, sentenceCount: parsed.sections.length,
    articlePath: `/daily-reading/${options.date}.json`, markdownPath: `/daily-reading/${options.date}.md` }
  // Bump this when the reader card layout changes so existing devices replace the old cards.
  const revision = createHash('sha256').update('cards-v5:section-heading-once\n').update(markdown).update(JSON.stringify(meta)).digest('hex').slice(0, 16)
  const entry = { ...meta, revision }
  const article = { ...entry, sections: parsed.sections, extras: parsed.extras, glossary: parsed.glossary }
  const directory = path.join(ROOT, 'public', 'daily-reading')
  await mkdir(directory, { recursive: true })
  let manifest
  try { manifest = JSON.parse(await readFile(path.join(directory, 'index.json'), 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error; manifest = { schemaVersion: 1, articles: [] } }
  // Validate the existing index before writing anything; publish the index last.
  const next = upsertManifest(manifest, entry)
  await atomicWrite(path.join(directory, `${options.date}.md`), markdown)
  await atomicWrite(path.join(directory, `${options.date}.json`), JSON.stringify(article, null, 2) + '\n')
  await atomicWrite(path.join(directory, 'index.json'), JSON.stringify(next, null, 2) + '\n')
  return { date: entry.date, sentenceCount: entry.sentenceCount, verification, totalArticles: next.articles.length, articlePath: entry.articlePath }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = {}
  for (let i = 2; i < process.argv.length; i += 2) {
    if (!process.argv[i].startsWith('--') || !process.argv[i + 1]) throw new Error('Pass options as --name value')
    options[process.argv[i].slice(2)] = process.argv[i + 1]
  }
  try { console.log(JSON.stringify(await importReading(options))) }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
