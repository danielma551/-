// 每次跑：由得到「聽書」分類最新排序，將指定月份（預設 2026-11、2026-12）未喺書入面嘅聽書加入「每天听本书」
import { writeFileSync } from 'node:fs'

const PORT = 9339
const SITE = 'https://myspiritworld.vercel.app'
const DB = 'reading_website_books_db'
const STORE = 'books'
const PARA_SEP = '\u2029'
const MONTHS = (process.env.MSW_ODOB_MONTHS || '202611,202612').split(',').map(s => s.trim()).filter(Boolean)
const DATE_PREFIXES = MONTHS.map(m => `${m.slice(0, 4)}-${m.slice(4, 6)}`)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const CATEGORY_URL = 'https://www.dedao.cn/category/%E5%85%A8%E9%83%A8%E5%88%86%E7%B1%BB/eyJwcm9kdWN0VHlwZSI6IjEzLDEwMTMiLCJuYXZpZ2F0aW9uIjoiIiwic3ViTmF2aWdhdGlvbiI6IiJ9'

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    ws.onopen = () => resolve(ws)
    ws.onerror = e => reject(e)
  })
}
function makeClient(ws) {
  let id = 0
  const pending = new Map()
  ws.onmessage = e => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { const { res } = pending.get(m.id); pending.delete(m.id); res(m) }
  }
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id
    const t = setTimeout(() => { if (pending.has(i)) { pending.delete(i); rej(new Error('timeout ' + method)) } }, 60000)
    pending.set(i, { res: m => { clearTimeout(t); res(m) } })
    ws.send(JSON.stringify({ id: i, method, params }))
  })
  return {
    send,
    eval: async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value },
    nav: url => send('Page.navigate', { url }),
  }
}
async function newPage() {
  const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()
  const bws = await connectWs(ver.webSocketDebuggerUrl)
  const bc = makeClient(bws)
  const r = await bc.send('Target.createTarget', { url: 'about:blank' })
  const tid = r.result.targetId
  await bc.send('Target.activateTarget', { targetId: tid })
  for (let i = 0; i < 20; i++) {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    const t = list.find(x => x.id === tid)
    if (t) return makeClient(await connectWs(t.webSocketDebuggerUrl))
    await sleep(300)
  }
  throw new Error('no tab')
}

function splitSentences(text, title) {
  const out = []
  const pushSeg = (seg) => {
    const paras = seg.replace(/\r\n/g, '\n').split(/\n+/)
      .map(s => s.trim())
      .filter(s => s
        && !(title && s === String(title).trim())
        && !/^《.+》\s*[|｜]\s*.+解读/.test(s)
        && !/^.{1,6}\s*亲述$/.test(s)
        && !/^建议\s*WiFi/i.test(s)
        && !/^\d+分\d+秒$/.test(s)
        && !/\.mp3$/i.test(s))
    for (const p of paras) {
      const cleaned = p.replace(/\s+/g, ' ').trim()
      if (!cleaned) continue
      const re = /[^.!?。！？;；,，:：]+[.!?。！？;；,，:：]+/g
      const s = cleaned.match(re) || [cleaned]
      const ss = s.map(x => x.trim()).filter(x => x.length > 0)
      if (!ss.length) continue
      if (out.length) out.push(PARA_SEP)
      out.push(...ss)
    }
  }
  const re = /\[\[IMG:(https?:[^\]\s]+)\]\]/g
  let last = 0
  for (const m of text.matchAll(re)) {
    pushSeg(text.slice(last, m.index))
    out.push('img:' + m[1])
    last = m.index + m[0].length
  }
  pushSeg(text.slice(last))
  return out
}
function dateFromImg(u) {
  const m = (u || '').match(/(\d{4})(\d{2})\/(\d{2})/) || (u || '').match(/(\d{4})(\d{2})(\d{2})/)
  if (!m) return Date.now()
  return Date.UTC(+m[1], +m[2] - 1, +m[3])
}

const c = await newPage()
await c.send('Page.enable')
await c.nav(CATEGORY_URL); await sleep(8000)
await c.eval(`(()=>{const el=[...document.querySelectorAll('*')].find(e=>e.children.length===0&&e.textContent.trim()==='最新'); if(el)(el.closest('a,button,li,div')||el).click(); return true})()`)
await sleep(5000)
for (let i = 0; i < 5; i++) { await c.eval('window.scrollTo(0, document.body.scrollHeight)'); await sleep(3500) }
const itemsJson = await c.eval(`(()=>{const el=document.querySelector('.category-source-list'); const l=(el&&el.__vue__&&el.__vue__.$props&&el.__vue__.$props.list)||[]; return JSON.stringify(l.map(x=>({name:x.name,idOut:x.idOut,img:x.indexImg})))})()`)
let items = []
try { items = JSON.parse(itemsJson || '[]') } catch {}
const before = items.length
items = items.filter(x => MONTHS.some(m => (x.img || '').includes(m)))
console.log(`📋 列表 ${before} 本 → ${MONTHS.join('/')} 共 ${items.length} 本`)

// 先讀現有書，知道邊啲已經有
await c.nav(SITE); await sleep(6000)
const existingJson = await c.eval(`(async()=>{
  const db=await new Promise((res,rej)=>{const r=indexedDB.open('${DB}',1);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
  const books=await new Promise((res,rej)=>{const q=db.transaction('${STORE}','readonly').objectStore('${STORE}').getAll();q.onsuccess=()=>res(q.result||[]);q.onerror=()=>rej(q.error)});
  const b=books.find(x=>x.title==='每天听本书');
  return b?JSON.stringify(b):'null';
})()`)
const existing = JSON.parse(existingJson || 'null')
const have = new Set(((existing && existing.chapters) || []).map(ch => (ch.title || '').trim()))
const newItems = items.filter(it => it.idOut && !have.has((it.name || '').trim()))
console.log(`🆕 未加入：${newItems.length} 本`)

const nsNew = []
const ncNew = []
for (const it of newItems) {
  await c.nav(`https://www.dedao.cn/audioBook/detail?id=${it.idOut}`); await sleep(4500)
  const pageText = await c.eval(`document.body.innerText || ''`)
  const mDate = (pageText || '').match(/\n(\d{4}-\d{2}-\d{2})\n上架时间/)
  const upDate = mDate ? mDate[1] : ''
  if (upDate && !DATE_PREFIXES.some(p => upDate.startsWith(p))) { console.log(`  ↷ 唔喺指定月份：${it.name}（${upDate}）`); continue }
  await c.eval(`(()=>{const el=[...document.querySelectorAll('*')].find(e=>e.children.length===0&&e.textContent.trim()==='文稿'); if(el)(el.closest('div,span,li,a,button')||el).click(); return true})()`)
  await sleep(1500)
  const raw = await c.eval(`(()=>{
    const e=document.querySelector('.article-body')||document.querySelector('.article');
    if(!e) return '';
    const markers=[];
    e.querySelectorAll('img').forEach(img=>{
      const src=img.currentSrc||img.src||'';
      if(!/^https?:/i.test(src)) return;
      const sp=document.createElement('span'); sp.textContent='\\n[[IMG:'+src+']]\\n';
      img.parentNode.insertBefore(sp,img); markers.push(sp);
    });
    const t=e.innerText; markers.forEach(m=>m.remove()); return t;
  })()`)
  const cutAt = (raw || '').search(/\n\s*(展开|评论|分享)\s*\n/)
  const text = cutAt > 0 ? raw.slice(0, cutAt) : raw
  const ss = splitSentences(text || '', it.name)
  if (!ss.length) { console.log(`  ⚠️ 冇文稿：${it.name}`); continue }
  if (nsNew.length) nsNew.push(PARA_SEP)
  const start = nsNew.length
  nsNew.push(...ss)
  ncNew.push({ title: (it.name || '').trim(), startIndex: start, date: upDate ? Date.parse(upDate + 'T00:00:00Z') : dateFromImg(it.img), cover: (it.img || '').split('?')[0] })
  console.log(`  ✔ ${it.name}（${ss.length} 句）`)
  await sleep(300)
}

if (!ncNew.length) { console.log('冇新聽書，收工'); process.exit(0) }

await c.nav(SITE); await sleep(6000)
if (existing) {
  const base = existing.sentences.length
  const offset = base && nsNew.length ? 1 : 0
  const chapters = [...(existing.chapters || []), ...ncNew.map(ch => ({ ...ch, startIndex: ch.startIndex + base + offset }))]
  const sentences = nsNew.length ? [...existing.sentences, ...(base ? [PARA_SEP] : []), ...nsNew] : existing.sentences
  const saved = await c.eval(`(async()=>{
    const db=await new Promise((res,rej)=>{const r=indexedDB.open('${DB}',1);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
    const books=await new Promise((res,rej)=>{const q=db.transaction('${STORE}','readonly').objectStore('${STORE}').getAll();q.onsuccess=()=>res(q.result||[]);q.onerror=()=>rej(q.error)});
    const b=books.find(x=>x.title==='每天听本书'); if(!b) return 'no-book';
    b.sentences=${JSON.stringify(sentences)};
    b.chapters=${JSON.stringify(chapters)};
    await new Promise((res,rej)=>{const tx=db.transaction('${STORE}','readwrite');tx.objectStore('${STORE}').put(b);tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error)});
    return 'ok';
  })()`)
  console.log('💾 已加入現有書：', saved, `（${ncNew.length} 本）`)
} else {
  console.log('（搵唔到現有書，未支援新建）')
}
await c.eval(`(window.dispatchEvent(new Event('msw-local-change')), true)`)
await c.nav(SITE); await sleep(20000)
console.log('☁️ 已觸發同步')
process.exit(0)
