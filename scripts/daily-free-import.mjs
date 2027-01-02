// 每日自動導入免費全文來源（The Conversation / ProPublica）→ DeepSeek 逐句陪讀 → public/daily-reading
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { execSync } from 'node:child_process'
import { parseReading, importReading } from './import-daily-reading.mjs'

const PORT = 9339
const SITE = 'https://myspiritworld.vercel.app'
const ROOT = path.resolve(import.meta.dirname, '..')
const INDEX = path.join(ROOT, 'public', 'daily-reading', 'index.json')
const sleep = ms => new Promise(r => setTimeout(r, ms))

const FEEDS = {
  conversation: { url: 'https://theconversation.com/articles.atom', source: 'The Conversation', type: 'atom' },
  propublica: { url: 'https://www.propublica.org/feeds/propublica/main', source: 'ProPublica', type: 'rss' },
}

function hkDate(d = new Date()) {
  return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}
function addDate(date, n) {
  const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
function decode(s) {
  return (s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
}
function htmlToText(html) {
  let s = decode(html || '')
  s = s.replace(/<figure[\s\S]*?<\/figure>/gi, ' ').replace(/<img[^>]*>/gi, ' ').replace(/<[^>]+>/g, ' ')
  return decode(s).replace(/\s+/g, ' ').trim()
}
function splitSentences(text) {
  return text.split(/(?<=[.!?])\s+(?=[A-Z"“'(\[])/).map(s => s.trim())
    .filter(s => /^[A-Za-z]/.test(s) && s.length >= 40 && s.length <= 600 && !/^(Image|Credit|Illustration|Photo|Graphic|Source)\b/i.test(s))
}
function parseAtom(xml) {
  return [...xml.matchAll(/<entry[\s\S]*?<\/entry>/g)].map(m => {
    const e = m[0]
    return {
      title: decode((e.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1] || '').replace(/<[^>]+>/g, ' ').trim(),
      link: (e.match(/<link[^>]*href="([^"]+)"/) || [])[1] || '',
      content: (e.match(/<content[^>]*>([\s\S]*?)<\/content>/) || [])[1] || '',
      updated: (e.match(/<updated>([^<]+)<\/updated>/) || [])[1] || '',
      author: (e.match(/<author>[\s\S]*?<name>([^<]+)<\/name>/) || [])[1] || '',
    }
  })
}
function parseRss(xml) {
  return [...xml.matchAll(/<item[\s\S]*?<\/item>/g)].map(m => {
    const it = m[0]
    return {
      title: decode((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').replace(/<[^>]+>/g, ' ').trim(),
      link: ((it.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '').trim(),
      content: (it.match(/<content:encoded>([\s\S]*?)<\/content:encoded>/) || [])[1] || '',
      updated: (it.match(/<pubDate>([^<]+)<\/pubDate>/) || [])[1] || '',
      author: (it.match(/<dc:creator>([\s\S]*?)<\/dc:creator>/) || [])[1] || '',
    }
  })
}

function connectWs(url) {
  return new Promise((resolve, reject) => { const ws = new WebSocket(url); ws.onopen = () => resolve(ws); ws.onerror = e => reject(e) })
}
function makeClient(ws) {
  let id = 0; const pending = new Map()
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const { res } = pending.get(m.id); pending.delete(m.id); res(m) } }
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id; const t = setTimeout(() => { if (pending.has(i)) { pending.delete(i); rej(new Error('timeout ' + method)) } }, 60000)
    pending.set(i, { res: m => { clearTimeout(t); res(m) } }); ws.send(JSON.stringify({ id: i, method, params }))
  })
  return { send, eval: async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value } }
}
async function getDeepSeekKey() {
  let list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter(x => x.type === 'page')
  if (!list.length) {
    await fetch(`http://127.0.0.1:${PORT}/json/new?` + encodeURIComponent('about:blank'), { method: 'PUT' })
    await sleep(1500)
    list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter(x => x.type === 'page')
  }
  const page = list.find(x => x.url.includes('myspiritworld')) || list[0]
  const ws = await connectWs(page.webSocketDebuggerUrl); const c = makeClient(ws)
  await c.send('Page.enable')
  await c.send('Page.navigate', { url: SITE }); await sleep(8000)
  const key = await c.eval(`localStorage.getItem('deepseek-api-key') || ''`)
  return String(key || '')
}

const SYSTEM = `你以楊絳先生嘅筆調陪讀：平實、從容、清澈，帶一點歲月沉澱出嘅溫厚同觀察。你唔係扮演楊絳本人，而係用佢散文嗰種「慢慢行入文章」嘅方式，先帶讀者入到文章嘅情景，再一齊睇字、睇人、睇脈絡。只輸出 JSON，唔好輸出 Markdown 或任何額外說明。

JSON 格式：
{"titleZh":"簡潔自然嘅繁體中文標題","titleNote":"3-4段粵語解釋標題，用\\n\\n分段","sections":[{"index":0,"en":"英文原句逐字照抄","zh":"港式書面語翻譯","explanation":"4-6段粵語解釋，用\\n\\n分段"}],"summary":"2-3句脈絡總結（至少40字）","glossary":[{"word":"原文出現嘅詞語","note":"平實自然嘅解釋"}]}

規則：
- sections 數量必須等於輸入 sentences 數量，index 由 0 開始，順序相同。
- en 必須同輸入句子逐字一樣，唔可以改寫、刪減或加字。
- 每句 explanation 寫 4-6 段、每段至少 80 中文字（合共約 500-800 字）；第一段先帶讀者入情景（時間、人物、動作、光線、聲音），再講字面意思；第二段揀 1-2 個影響理解嘅詞或搭配；第三段講句式（長短句、先後、留白）；第四段連返前後句或標題，講語氣同作者點樣行去下一句；可以加一段自擬英文例句示範（明示自擬、唔係原文）。
- 語氣平實克制，唔好濫情、唔好說教、唔好硬加人生道理；唔好列點、唔好用「譯文」「詞彙」「語法」呢啲標籤。
- 保持楊絳筆調：即使寫長咗，都要平實、白描、克制；多用具體事物同仁（門、光、手、聲音、氣味），少用抽象術語；句子短而清楚，段落自然流轉，唔好寫成分析報告；唔好用「作者用⋯⋯」「呢句屬於⋯⋯」呢類教科書講法。
- 只可分析輸入提供嘅句子；唔好補寫原文冇嘅事實、數據、人物、引言。
- 全部解釋用自然香港粵語、繁體字。`

async function callDeepSeek(key, model, title, source, sentences) {
  const res = await fetch('https://api.deepseek.com/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(240000),
    body: JSON.stringify({
      model, ...(model === 'deepseek-v4-flash' ? { thinking: { type: 'disabled' } } : {}), temperature: 0.4, max_tokens: 12000,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: JSON.stringify({ title, source, sentences }) },
      ],
    }),
  })
  const text = await res.text()
  let data = null
  try { data = JSON.parse(text) } catch { data = null }
  if (!res.ok) throw new Error(`DeepSeek ${res.status}: ${(data?.error?.message || text).slice(0, 200)}`)
  return data?.choices?.[0]?.message?.content || ''
}

async function main() {
  const key = await getDeepSeekKey()
  if (!key) { console.log('DEEPSEEK_KEY_MISSING'); process.exit(2) }
  let manifest = { schemaVersion: 1, articles: [] }
  try { manifest = JSON.parse(await readFile(INDEX, 'utf8')) } catch {}
  const usedDates = new Set(manifest.articles.map(a => a.date))
  let date = hkDate()
  for (let i = 0; i < 7 && usedDates.has(date); i++) date = addDate(date, 1)
  const dayNum = Number(date.slice(8, 10))
  const sourceKey = dayNum % 2 === 0 ? 'conversation' : 'propublica'
  const feed = FEEDS[sourceKey]
  console.log(`📅 ${date} ｜來源：${feed.source}`)
  const response = await fetch(feed.url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) })
  if (!response.ok) throw new Error('feed status ' + response.status)
  const xml = await response.text()
  const entries = feed.type === 'atom' ? parseAtom(xml) : parseRss(xml)
  const usedUrls = new Set(manifest.articles.map(a => a.url))
  const entry = entries.find(e => e.link && !usedUrls.has(e.link))
  if (!entry) throw new Error('冇未導入嘅文章')
  const title = entry.title.replace(/\s+/g, ' ').trim()
  const text = htmlToText(entry.content)
  const sentences = splitSentences(text).slice(0, 10)
  if (sentences.length < 5) throw new Error(`全文句子太少（${sentences.length}）`)
  console.log(`📰 ${title}（${sentences.length} 句）`)
  let lesson = null
  for (let attempt = 0; attempt < 3 && !lesson; attempt++) {
    for (const model of ['deepseek-v4-flash', 'deepseek-chat']) {
      try {
        console.log(`🤖 DeepSeek ${model}（第 ${attempt + 1} 次）…`)
        const content = await callDeepSeek(key, model, title, feed.source, sentences)
        if (!content) continue
        const obj = JSON.parse(content)
        if (!Array.isArray(obj.sections) || obj.sections.length !== sentences.length) { console.log(`  ! 段數 ${obj.sections && obj.sections.length} vs ${sentences.length}`); continue }
        const norm = v => String(v || '').replace(/\s+/g, ' ').trim()
        const bad = obj.sections.findIndex((sec, i) => norm(sec.en) !== norm(sentences[i]) || !sec.zh || !sec.explanation || String(sec.explanation).replace(/\s/g, '').length < 420 || String(sec.explanation).split(/\n\s*\n/).filter(Boolean).length < 4)
        if (bad >= 0) { console.log(`  ! 第 ${bad + 1} 句唔對`); continue }
        lesson = obj
        break
      } catch (e) { console.log('  !', String(e.message || e).slice(0, 150)) }
    }
  }
  if (!lesson) throw new Error('DeepSeek 未能產生完整陪讀')
  const markdown = [
    '# 每日英文精讀 · 自然逐句陪讀版',
    '',
    '## 先一齊睇標題',
    '',
    `**${title}**`,
    `**中文標題：${String(lesson.titleZh || title).replace(/\s+/g, ' ').trim()}**`,
    '',
    String(lesson.titleNote || '').trim(),
    '',
    '---',
    '',
    '## 逐句陪讀',
    '',
    ...lesson.sections.flatMap((sec, i) => [
      `### 第 ${i + 1} 句`,
      '',
      `> ${sentences[i]}`,
      '',
      `**譯**：${String(sec.zh || '').trim()}`,
      '',
      String(sec.explanation || '').trim(),
      '',
      '---',
      '',
    ]),
    ...(Array.isArray(lesson.glossary) && lesson.glossary.length ? [
      ...lesson.glossary.map(g => `- **${String(g.word || '').trim()}**：${String(g.note || '').trim()}`),
      '',
    ] : []),
    ...(lesson.summary ? ['## 讀完連返埋', '', String(lesson.summary).trim(), ''] : []),
  ].join('\n')
  console.log(`📝 已組裝 ${lesson.sections.length} 句`)
  const titleZh = String(lesson.titleZh || title).replace(/\s+/g, ' ').trim()
  const parsedM = parseReading(markdown)
  if (parsedM.sections.length !== sentences.length) throw new Error(`組裝後段數不符：${parsedM.sections.length} vs ${sentences.length}`)
  const tmp = path.join(os.tmpdir(), `daily-${date}.md`)
  await writeFile(tmp, markdown, 'utf8')
  const published = (() => {
    const t = Date.parse(entry.updated || '')
    return Number.isFinite(t) ? hkDate(new Date(t)) : date
  })()
  const result = await importReading({
    md: tmp, source: feed.source, authors: entry.author || feed.source, url: entry.link, date, published,
    'title-zh': titleZh, verification: 'unverified',
    notice: `來源：${feed.source}（免費全文）。以原文頁所載資料為準；翻譯與講解由 AI 整理，未經人工核閱。`,
  })
  console.log('✅ 已寫入：', JSON.stringify(result))
  try {
    execSync('git add public/daily-reading && git commit -m "每日外刊："' + date + ' && git push', { cwd: ROOT, stdio: 'inherit' })
    console.log('🚀 已 push')
  } catch (e) { console.log('⚠️ git push 唔成功：', String(e.message || e).slice(0, 120)) }
  process.exit(0)
}
main().catch(e => { console.error('❌', e.message || e); process.exit(1) })
