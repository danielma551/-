// 將得到「聽書書架」嘅書（封面＋文稿）匯入成一本專欄書「每天听本书」
import { writeFileSync } from 'node:fs'

const PORT = 9339
const SITE = 'https://myspiritworld.vercel.app'
const DB = 'reading_website_books_db'
const STORE = 'books'
const PARA_SEP = '\u2029'
const sleep = ms => new Promise(r => setTimeout(r, ms))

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
  // 跟網站 import 工具：逐段處理，段與段之間插入 PARA_SEP；段內用同一個 regex 斷句
  const paras = text.replace(/\r\n/g, '\n').split(/\n+/)
    .map(s => s.trim())
    .filter(s => s
      && !(title && s === String(title).trim())
      && !/^《.+》\s*[|｜]\s*.+解读/.test(s)
      && !/^.{1,6}\s*亲述$/.test(s)
      && !/^建议\s*WiFi/i.test(s)
      && !/^\d+分\d+秒$/.test(s)
      && !/\.mp3$/i.test(s))
  const out = []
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
  return out
}

const c = await newPage()
await c.send('Page.enable')

// 1) 攞聽書書架
await c.nav('https://www.dedao.cn/'); await sleep(6000)
const listJson = await c.eval(`fetch('/api/hades/v2/product/list',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({category:'odob',display_group:true,filter:'all',filter_complete:0,group_id:0,order:'study',page:1,page_size:100,sort_type:'desc'})}).then(r=>r.json()).then(j=>JSON.stringify(((j.c&&j.c.list)||[]).map(x=>({enid:x.enid,title:x.title,icon:x.icon,create:x.create_time}))))`)
let items = []
try { items = JSON.parse(listJson || '[]') } catch {}
items.sort((a, b) => (b.create || 0) - (a.create || 0))
// 只保留「最新一個月」（以最新一本嘅月份為準）
const newest = items[0] ? new Date((items[0].create || 0) * 1000) : null
const before = items.length
if (newest) items = items.filter(it => {
  const d = new Date((it.create || 0) * 1000)
  return d.getFullYear() === newest.getFullYear() && d.getMonth() === newest.getMonth()
})
console.log(`📚 聽書書架：${before} 本，最新一個月（${newest ? newest.getFullYear() + '-' + String(newest.getMonth() + 1).padStart(2, '0') : '-'}）${items.length} 本`)

// 2) 逐本開文稿
const ns = []
const nc = []
const missing = []
for (let i = 0; i < items.length; i++) {
  const it = items[i]
  await c.nav(`https://www.dedao.cn/audioBook/detail?id=${it.enid}`)
  await sleep(4500)
  await c.eval(`(()=>{const el=[...document.querySelectorAll('*')].find(e=>e.children.length===0&&e.textContent.trim()==='文稿'); if(el)(el.closest('div,span,li,a,button')||el).click(); return true})()`)
  await sleep(1500)
  const rawText = await c.eval(`(()=>{const e=document.querySelector('.article-body')||document.querySelector('.article')||document.querySelector('.content');return e?e.innerText:''})()`)
  const cutAt = (rawText || '').search(/\n\s*(展开|评论|分享)\s*\n/)
  const text = cutAt > 0 ? rawText.slice(0, cutAt) : rawText
  const ss = splitSentences(text || '', it.title)
  if (!ss.length) { missing.push(it.title); console.log(`  ⚠️ 冇文稿：${it.title}`); continue }
  if (ns.length) ns.push(PARA_SEP)
  const start = ns.length
  ns.push(...ss)
  nc.push({ title: it.title, startIndex: start, date: (it.create || 0) * 1000, cover: (it.icon || '').split('?')[0] })
  console.log(`  ✔ ${it.title}（${ss.length} 句）`)
  await sleep(400)
}

console.log(`✍️ 共 ${nc.length} 本、${ns.length} 句`)
if (!nc.length) { console.log('冇內容，收工'); process.exit(1) }

// 3) 寫入網站 IndexedDB
await c.nav(SITE); await sleep(6000)
const book = {
  id: `每天听本书_${Date.now()}`,
  title: '每天听本书',
  sentences: ns,
  currentIndex: 0,
  uploadDate: Date.now(),
  lastReadDate: Date.now(),
  chapters: nc,
}
const saved = await c.eval(`(async()=>{
  const db=await new Promise((res,rej)=>{const r=indexedDB.open('${DB}',1);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('${STORE}'))d.createObjectStore('${STORE}',{keyPath:'id'})};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
  const books=await new Promise((res,rej)=>{const q=db.transaction('${STORE}','readonly').objectStore('${STORE}').getAll();q.onsuccess=()=>res(q.result||[]);q.onerror=()=>rej(q.error)});
  const old=books.find(x=>x.title==='每天听本书');
  if(old) await new Promise((res,rej)=>{const tx=db.transaction('${STORE}','readwrite');tx.objectStore('${STORE}').delete(old.id);tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error)});
  await new Promise((res,rej)=>{const tx=db.transaction('${STORE}','readwrite');tx.objectStore('${STORE}').put(${JSON.stringify(book)});tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error)});
  return 'ok';
})()`)
console.log('💾', saved)
await c.eval(`(window.dispatchEvent(new Event('msw-local-change')), true)`)
await c.nav(SITE); await sleep(20000)
console.log('☁️ 已觸發同步')
if (missing.length) console.log('⚠️ 冇文稿：', missing.join('、'))
process.exit(0)
