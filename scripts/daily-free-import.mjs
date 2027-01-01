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
    .filter(s => s.length >= 40 && s.length <= 600 && !/^(Image|Credit|Illustration|Photo|Graphic|Source)\b/i.test(s))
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

const SYSTEM = `你係一位幫香港讀者做英文精讀嘅老師。請根據提供嘅文章標題同句子，輸出一個 Markdown 檔案，格式必須完全跟足：

# 每日英文精讀 · 自然逐句陪讀版

## 先一齊睇標題

**<English title>**
**中文標題：<簡潔自然嘅繁體中文標題>**

<3-4 段粵語解釋個標題>

---

## 逐句陪讀

### 第 1 句 · <短標題>

> <英文第 1 句，原封不動>

**譯**：<港式書面語中文翻譯>

<3-4 段自然香港粵語解釋，每段至少 60 字；講字詞、句式、語氣、上下文；唔好列點、唔好用「譯文」「詞彙」「語法」呢啲標籤>

---

### 第 2 句 · <短標題>

...

（直到最後一句）

---

- **<原文出現嘅詞語>**：<自然解釋>
（3-6 個）

規則：
- 每句英文原文必須原封不動照抄，放在「> 」之後；唔可以改寫、刪減或加字。
- 「### 第 X 句」數量必須等於輸入句子數量，每句一節，順序相同。
- 只可分析輸入提供嘅句子；唔好補寫原文冇嘅事實、數據、人物、引言。
- 全部解釋用自然香港粵語、繁體字。
- 唔好輸出任何 JSON 或額外說明，只輸出 Markdown。`

async function callDeepSeek(key, model, title, source, sentences) {
  const res = await fetch('https://api.deepseek.com/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(240000),
    body: JSON.stringify({
      model, ...(model === 'deepseek-v4-flash' ? { thinking: { type: 'disabled' } } : {}), temperature: 0.4, max_tokens: 8000,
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
  const sentences = splitSentences(text).slice(0, 12)
  if (sentences.length < 5) throw new Error(`全文句子太少（${sentences.length}）`)
  console.log(`📰 ${title}（${sentences.length} 句）`)
  let markdown = ''
  for (const model of ['deepseek-v4-flash', 'deepseek-chat']) {
    try {
      console.log(`🤖 DeepSeek ${model}…`)
      markdown = await callDeepSeek(key, model, title, feed.source, sentences)
      if (markdown) break
    } catch (e) { console.log('  !', String(e.message || e).slice(0, 150)) }
  }
  if (!markdown) throw new Error('DeepSeek 冇回應')
  const parsed = parseReading(markdown)
  if (parsed.sections.length !== sentences.length) throw new Error(`段數不符：${parsed.sections.length} vs ${sentences.length}`)
  const titleZh = (markdown.match(/^\*\*中文標題[：:]\s*(.+?)\*\*$/m) || [])[1] || title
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
