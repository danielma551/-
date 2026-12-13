// 【靜音快速收筆記收件箱（Upstash Redis）】
// 用途：Android「傳送到筆記」App（或 macOS 捷徑 / curl）唔使開瀏覽器，直接 POST 筆記入暫存隊列。
// Redis key：msw2:inbox:<SYNC_ID> → JSON array of ReviewNote
// 網站下次同步（開頁／切返分頁／每 2 分鐘輪詢）會自動拉走、合併入本機同 Vercel Blob 清單，成功後先原子性 ack 清走已收嘅 id。

import { NextRequest, NextResponse } from 'next/server'

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN
const SYNC_PREFIX = 'msw2:'
const INBOX_PREFIX = 'msw2:inbox:'
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'   // 同 sync2 一致，冇 0/O/1/I
const MAX_TEXT_LEN = 20000
const MAX_INBOX = 500

interface QuickNote {
  id: string
  text: string
  source: string
  createdAt: number
  box: number
  due: number
  reviewCount: number
  device: string
}

async function redis(command: unknown[]) {
  const res = await fetch(REDIS_URL!, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`Redis 請求失敗（${res.status}）`)
  return res.json()
}

const normId = (s: unknown) => (typeof s === 'string' ? s.toUpperCase().replace(/[^A-Z0-9]/g, '') : '')
const validId = (id: string) => id.length === 10 && [...id].every(c => ALPHABET.includes(c))

const jsonNoStore = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } })

async function syncIdExists(id: string): Promise<boolean> {
  const r = await redis(['EXISTS', SYNC_PREFIX + id])
  return Number(r?.result || 0) === 1
}

// 原子性新增筆記並依全文去重，避免同時連發兩條時互相覆蓋
const ADD_LUA = `
local raw = redis.call('GET', KEYS[1])
local list = {}
if raw and raw ~= '' then
  local ok, decoded = pcall(cjson.decode, raw)
  if ok and type(decoded) == 'table' then
    for i = 1, #decoded do
      list[i] = decoded[i]
    end
  end
end
local item = cjson.decode(ARGV[1])
local maxLen = tonumber(ARGV[2]) or 500
for i = 1, #list do
  if type(list[i]) == 'table' and list[i].text == item.text then
    return 'DUP'
  end
end
while #list >= maxLen do
  table.remove(list, 1)
end
list[#list + 1] = item
redis.call('SET', KEYS[1], cjson.encode(list))
return 'OK'
`

// 原子性移除已被網站合併並同步嘅筆記 ID，唔會誤刪同步期間啱啱新到嘅筆記
const ACK_LUA = `
local raw = redis.call('GET', KEYS[1])
if not raw or raw == '' then return '0:0' end
local ok, decoded = pcall(cjson.decode, raw)
if not ok or type(decoded) ~= 'table' then return '0:0' end
local ok2, ids = pcall(cjson.decode, ARGV[1])
if not ok2 or type(ids) ~= 'table' then return '0:' .. tostring(#decoded) end
local drop = {}
for i = 1, #ids do
  drop[tostring(ids[i])] = true
end
local kept = {}
local removed = 0
for i = 1, #decoded do
  local it = decoded[i]
  if type(it) == 'table' and it.id and drop[tostring(it.id)] then
    removed = removed + 1
  else
    kept[#kept + 1] = it
  end
end
if #kept == 0 then
  redis.call('DEL', KEYS[1])
elseif removed > 0 then
  redis.call('SET', KEYS[1], cjson.encode(kept))
end
return tostring(removed) .. ':' .. tostring(#kept)
`

export async function GET(request: NextRequest) {
  if (!REDIS_URL || !REDIS_TOKEN) return jsonNoStore({ error: '伺服器尚未設定同步功能' }, 503)
  try {
    const id = normId(request.nextUrl.searchParams.get('id'))
    if (!validId(id)) return jsonNoStore({ error: '同步碼格式唔啱（需要 10 位英數）' }, 400)
    if (!(await syncIdExists(id))) return jsonNoStore({ error: '搵唔到呢個同步碼，請確認網站已開啟雲端同步' }, 404)

    const r = await redis(['GET', INBOX_PREFIX + id])
    let notes: QuickNote[] = []
    if (typeof r?.result === 'string' && r.result) {
      try {
        const parsed = JSON.parse(r.result)
        if (Array.isArray(parsed)) notes = parsed
      } catch {
        notes = []
      }
    }
    return jsonNoStore({ ok: true, notes })
  } catch (e) {
    return jsonNoStore({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
}

export async function POST(request: NextRequest) {
  if (!REDIS_URL || !REDIS_TOKEN) return jsonNoStore({ error: '伺服器尚未設定同步功能' }, 503)
  try {
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return jsonNoStore({ error: '請求格式唔啱' }, 400)

    const id = normId(body.id ?? body.syncId)
    if (!validId(id)) return jsonNoStore({ error: '同步碼格式唔啱（需要 10 位英數）' }, 400)
    if (!(await syncIdExists(id))) return jsonNoStore({ error: '搵唔到呢個同步碼，請確認網站已開啟雲端同步' }, 404)

    // 確認已拉取並同步 → 原子性清除該批 ID
    if (body.action === 'ack') {
      const rawIds = Array.isArray(body.ids) ? body.ids : Array.isArray(body.noteIds) ? body.noteIds : []
      const ids = rawIds.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0).slice(0, MAX_INBOX)
      if (!ids.length) return jsonNoStore({ ok: true, removed: 0 })
      const r = await redis(['EVAL', ACK_LUA, '1', INBOX_PREFIX + id, JSON.stringify(ids)])
      if (r?.error) return jsonNoStore({ error: String(r.error) }, 500)
      const [removed, remaining] = String(r?.result || '0:0').split(':').map(n => Number(n) || 0)
      return jsonNoStore({ ok: true, removed, remaining })
    }

    // 寫入新筆記到暫存收件箱
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text) return jsonNoStore({ error: '筆記內容唔可以係空' }, 400)
    if (text.startsWith('data:image/')) return jsonNoStore({ error: '唔支援圖片資料' }, 400)
    if (text.length > MAX_TEXT_LEN) return jsonNoStore({ error: `筆記太長，最多支援 ${MAX_TEXT_LEN.toLocaleString()} 字` }, 400)

    const source = typeof body.source === 'string' && body.source.trim() ? body.source.trim().slice(0, 80) : 'Gemini 對話'
    const device = typeof body.device === 'string' && body.device.trim() ? body.device.trim().slice(0, 40) : 'Android'
    const now = Date.now()
    const note: QuickNote = {
      id: `q-${now}-${crypto.randomUUID().slice(0, 8)}`,
      text,
      source,
      createdAt: now,
      box: 0,
      due: now,
      reviewCount: 0,
      device,
    }

    const r = await redis(['EVAL', ADD_LUA, '1', INBOX_PREFIX + id, JSON.stringify(note), String(MAX_INBOX)])
    if (r?.error) return jsonNoStore({ error: String(r.error) }, 500)
    if (r?.result === 'DUP') return jsonNoStore({ ok: true, added: 0, duplicate: true })
    return jsonNoStore({ ok: true, added: 1, id: note.id })
  } catch (e) {
    return jsonNoStore({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
}
