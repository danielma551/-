// 由 flomo 網頁版（已登入）嘅 IndexedDB 攞筆記，加入網站「温習筆記」
// 用法：node scripts/flomo-sync.mjs [since=2026-11-01]
const PORT = 9339
const SITE = 'https://myspiritworld.vercel.app'
const SINCE = process.env.MSW_FLOMO_SINCE || '2026-11-01'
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

function htmlToText(html) {
  return (html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const c = await newPage()
await c.send('Page.enable')

// 1) 去 flomo（需要已登入）
await c.nav('https://v.flomoapp.com/mine'); await sleep(8000)
const flomoUrl = await c.eval('location.href')
if (String(flomoUrl).includes('/login')) {
  console.log('🔐 FLOMO_NOT_LOGGED_IN')
  process.exit(2)
}
const raw = await c.eval(`(async()=>{
  const db=await new Promise((res,rej)=>{const r=indexedDB.open('flomo');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
  if(!db.objectStoreNames.contains('memos')) return '[]';
  const all=await new Promise((res,rej)=>{const q=db.transaction('memos','readonly').objectStore('memos').getAll();q.onsuccess=()=>res(q.result||[]);q.onerror=()=>rej(q.error)});
  return JSON.stringify(all.map(m=>({id:m.slug,created:m.created_at,createdLong:m.created_at_long,deleted:m.deleted_at,content:m.content,tags:m.tags||[]})));
})()`)
let memos = []
try { memos = JSON.parse(raw || '[]') } catch {}
console.log(`📓 flomo 全部：${memos.length} 條`)
const rows = []
for (const m of memos) {
  if (m.deleted) continue
  const created = String(m.created || '')
  if (created && created.slice(0, 10) < SINCE) continue
  const text = htmlToText(m.content)
  if (!text) continue
  rows.push({ id: m.id || `${m.createdLong}`, text, created, createdLong: m.createdLong || 0, tags: m.tags })
}
console.log(`🔎 ${SINCE} 之後：${rows.length} 條`)

// 2) 去網站，讀現有温習筆記，加入未見過嘅
await c.nav(SITE); await sleep(6000)
const result = await c.eval(`(()=>{
  const notes=JSON.parse(localStorage.getItem('review-notes')||'[]');
  const seen=new Set(notes.map(n=>(n.text||'').trim()));
  const incoming=${JSON.stringify(rows.map(r => ({ text: r.text, created: r.created, createdLong: r.createdLong, id: r.id, tags: r.tags })))};
  let added=0;
  const now=Date.now();
  for(const r of incoming){
    const t=(r.text||'').trim();
    if(!t || seen.has(t)) continue;
    seen.add(t);
    const meta=[r.created?('Flomo '+r.created.slice(0,16)):'Flomo', ...(r.tags||[]).map(x=>'#'+x)].filter(Boolean).join(' · ');
    notes.push({ id:'flomo-'+r.id, text:t, source:'Flomo', createdAt: r.createdLong ? r.createdLong*1000 : now, box:0, due:now, reviewCount:0, device:'Mac', meta });
    added++;
  }
  localStorage.setItem('review-notes', JSON.stringify(notes));
  return JSON.stringify({added, total: notes.length});
})()`)
let res = {}
try { res = JSON.parse(result || '{}') } catch {}
console.log(`✅ 加入網站筆記：${res.added || 0} 條（總共 ${res.total || 0} 條）`)

// 3) 觸發同步
await c.eval(`(window.dispatchEvent(new Event('msw-local-change')), true)`)
await sleep(1500)
await c.nav(SITE); await sleep(20000)
console.log('☁️ 已觸發同步')
process.exit(0)
