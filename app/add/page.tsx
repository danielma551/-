'use client'

// 【一鍵收筆記頁】/add?text=...&source=...
// 用途：
// 1) 喺 Gemini App／網頁撳「複製」→ 開 /add → 一撳「從剪貼簿一鍵貼上並存入」即入温習循環＋雲端同步
// 2) 經瀏覽器右鍵選單或捷徑帶 ?text=...&source=Gemini 開啟 → 自動存入並即時同步雲端
// 3) 支援「整段存 1 條」或「按空行拆成多條」，以及來源快選

import { useEffect, useRef, useState } from 'react'
import { reviewStorage } from '../utils/storage'
import { formatId, getSyncId, syncNow } from '../utils/autoSync'

const SOURCE_PRESETS = ['Gemini 對話', 'Claude 對話', '閱讀靈感', '手動筆記']

export default function AddNotePage() {
  const [text, setText] = useState('')
  const [source, setSource] = useState('Gemini 對話')
  const [splitByPara, setSplitByPara] = useState(false)
  const [status, setStatus] = useState<'idle' | 'added' | 'dup' | 'error'>('idle')
  const [addedCount, setAddedCount] = useState(0)
  const [errMsg, setErrMsg] = useState('')
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'synced' | 'local' | 'err'>('idle')
  const [isPopup, setIsPopup] = useState(false)
  const [syncId, setSyncId] = useState('')
  const [copiedId, setCopiedId] = useState(false)
  const autoAdded = useRef(false)

  const triggerCloudSync = async () => {
    if (!getSyncId()) {
      setSyncState('local')
      return
    }
    setSyncState('syncing')
    try {
      const res = await syncNow()
      setSyncState(res.state === 'ok' ? 'synced' : 'err')
    } catch {
      setSyncState('err')
    }
  }

  const saveContent = async (rawText: string, src: string, split: boolean, autoClosePopup = false) => {
    const cleaned = rawText.trim()
    if (!cleaned) return
    const items = split
      ? cleaned.split(/\n\s*\n+/).map(s => s.trim()).filter(Boolean)
      : [cleaned]
    const added = reviewStorage.addMany(items, src.trim() || 'Gemini 對話')
    setErrMsg('')
    if (added > 0) {
      setAddedCount(added)
      setStatus('added')
      await triggerCloudSync()
    } else {
      setAddedCount(0)
      setStatus('dup')
    }
    if (autoClosePopup && window.opener) {
      setTimeout(() => window.close(), 1100)
    }
  }

  // 讀 URL 參數：若帶 text 就自動存入並即時同步雲端
  useEffect(() => {
    setSyncId(getSyncId())
    const p = new URLSearchParams(window.location.search)
    const t = (p.get('text') || '').trim()
    const s = (p.get('source') || 'Gemini 對話').trim()
    setSource(s)
    const popup = !!window.opener
    setIsPopup(popup)
    if (t && !autoAdded.current) {
      autoAdded.current = true
      setText(t)
      saveContent(t, s, false, popup)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handlePasteAndSave = async () => {
    setErrMsg('')
    try {
      const clip = (await navigator.clipboard.readText()).trim()
      if (!clip) {
        setStatus('error')
        setErrMsg('剪貼簿入面暫時冇文字，先喺 Gemini 撳「複製」再試。')
        return
      }
      setText(clip)
      await saveContent(clip, source, splitByPara, false)
    } catch {
      setStatus('error')
      setErrMsg('瀏覽器未授權自動讀取剪貼簿，直接喺下面輸入框按 ⌘V 貼上再撳「加入筆記」就得。')
    }
  }

  const handleManualSave = async () => {
    await saveContent(text, source, splitByPara, false)
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4 sm:p-6" style={{ background: '#F7F3EA' }}>
      <div
        className="w-full max-w-lg rounded-2xl shadow-xl border p-6 sm:p-7"
        style={{ background: '#FDFBF7', borderColor: '#E8E0CF' }}
      >
        {/* 頂部標題 */}
        <div className="flex items-center justify-between gap-2 mb-5">
          <div>
            <p className="text-[11px] tracking-[0.22em] uppercase" style={{ color: '#9C8F7A' }}>Quick Note</p>
            <h1 className="font-serif-tc text-xl font-bold mt-0.5" style={{ color: '#2B2620' }}>
              一鍵收錄筆記
            </h1>
          </div>
          <a
            href="/"
            className="px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors"
            style={{ background: '#FFFFFF', borderColor: '#E5DEC9', color: '#5C5449' }}
          >
            ← 返書架
          </a>
        </div>

        {/* 一鍵從剪貼簿存入主按鈕 */}
        <button
          type="button"
          onClick={handlePasteAndSave}
          className="w-full py-3.5 px-4 rounded-xl text-sm font-semibold transition-all shadow-sm flex items-center justify-center gap-2 mb-4 active:scale-[0.99]"
          style={{ background: '#2B2620', color: '#FDFBF7' }}
        >
          <span>📋</span>
          <span>從剪貼簿一鍵貼上並存入筆記</span>
        </button>

        {/* 狀態提示 */}
        {status === 'added' && (
          <div className="mb-4 px-4 py-3 rounded-xl border text-sm font-medium flex flex-wrap items-center justify-between gap-2"
            style={{ background: '#F0F7F2', borderColor: '#C8E2D0', color: '#255C3A' }}>
            <span>
              ✓ 已存入 {addedCount} 條筆記，即刻入温習循環！{isPopup ? '（即將自動關閉…）' : ''}
            </span>
            <span className="text-xs opacity-80">
              {syncState === 'syncing' && '☁️ 同步中…'}
              {syncState === 'synced' && '☁️ 已同步至所有設備'}
              {syncState === 'local' && '已存本機'}
              {syncState === 'err' && '已存本機（稍後同步）'}
            </span>
          </div>
        )}
        {status === 'dup' && (
          <div className="mb-4 px-4 py-3 rounded-xl border text-sm font-medium"
            style={{ background: '#FBF5E8', borderColor: '#EBD9B2', color: '#8A5B14' }}>
            呢條筆記已經喺你嘅筆記庫入面啦。
          </div>
        )}
        {status === 'error' && errMsg && (
          <div className="mb-4 px-4 py-3 rounded-xl border text-xs leading-relaxed"
            style={{ background: '#FDF2F0', borderColor: '#F2CFC8', color: '#9E3A2A' }}>
            {errMsg}
          </div>
        )}

        {/* 來源快選 */}
        <div className="mb-3">
          <div className="flex flex-wrap items-center gap-1.5 mb-2">
            {SOURCE_PRESETS.map(p => {
              const active = source === p
              return (
                <button
                  type="button"
                  key={p}
                  onClick={() => setSource(p)}
                  className="px-2.5 py-1 rounded-full text-xs border transition-colors"
                  style={active
                    ? { background: '#B44C3A', color: '#FDFBF7', borderColor: '#B44C3A' }
                    : { background: '#FFFFFF', color: '#6A6155', borderColor: '#E5DEC9' }}
                >
                  {p}
                </button>
              )
            })}
          </div>
          <input
            type="text"
            value={source}
            onChange={e => setSource(e.target.value)}
            placeholder="來源標籤（例如：Gemini 對話）"
            className="w-full px-3 py-1.5 rounded-lg border text-xs outline-none"
            style={{ background: '#FFFFFF', borderColor: '#E5DEC9', color: '#4A4238' }}
          />
        </div>

        {/* 內容輸入區 */}
        <textarea
          value={text}
          onChange={e => { setText(e.target.value); if (status !== 'idle') setStatus('idle') }}
          onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); handleManualSave() } }}
          placeholder="或者直接喺度貼上 Gemini 回覆…（⌘/Ctrl + Enter 存入）"
          rows={6}
          className="w-full rounded-xl border p-3.5 text-sm outline-none resize-y leading-relaxed"
          style={{ background: '#FFFFFF', borderColor: '#E5DEC9', color: '#2B2620' }}
        />

        {/* 底部操作列：按段拆分切換 ＋ 手動存入 */}
        <div className="flex flex-wrap items-center justify-between gap-3 mt-3.5">
          <label className="flex items-center gap-2 text-xs cursor-pointer select-none" style={{ color: '#6A6155' }}>
            <input
              type="checkbox"
              checked={splitByPara}
              onChange={e => setSplitByPara(e.target.checked)}
              className="rounded accent-[#B44C3A]"
            />
            <span>按空行拆成多條筆記</span>
          </label>
          <div className="flex items-center gap-2">
            {text && (
              <button
                type="button"
                onClick={() => { setText(''); setStatus('idle') }}
                className="px-3 py-2 rounded-xl text-xs font-medium border"
                style={{ borderColor: '#E5DEC9', color: '#7D7365', background: '#FFFFFF' }}
              >
                清空
              </button>
            )}
            <button
              type="button"
              onClick={handleManualSave}
              disabled={!text.trim()}
              className="px-5 py-2 rounded-xl text-sm font-semibold transition-colors disabled:opacity-40"
              style={{ background: '#B44C3A', color: '#FDFBF7' }}
            >
              加入筆記
            </button>
          </div>
        </div>

        {/* 同步碼快捷複製（供 Android App / 捷徑靜音傳送使用） */}
        <div className="mt-6 pt-4 border-t text-[11px] leading-relaxed space-y-2" style={{ borderColor: '#EAE2D2', color: '#8A7F6E' }}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border" style={{ background: '#F7F3EA', borderColor: '#E5DEC9' }}>
            <div>
              <span className="font-medium" style={{ color: '#5C5449' }}>靜音傳送同步碼：</span>
              {syncId ? (
                <code className="font-mono font-semibold tracking-wider" style={{ color: '#2B2620' }}>{formatId(syncId)}</code>
              ) : (
                <span>未開啟（先返書架開「雲端同步」）</span>
              )}
            </div>
            {syncId && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(syncId)
                    setCopiedId(true)
                    setTimeout(() => setCopiedId(false), 1800)
                  } catch {
                    /* ignore */
                  }
                }}
                className="px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors"
                style={{ background: '#FFFFFF', borderColor: '#D8CEB8', color: '#2B2620' }}
              >
                {copiedId ? '✓ 已複製' : '複製同步碼'}
              </button>
            )}
          </div>
          <p><strong style={{ color: '#5C5449' }}>手機靜音傳送：</strong>打開 Android「傳送到筆記」App 貼上一次同步碼，之後反白文字或分享就會背景存入並出通知，唔使再跳轉過嚟。</p>
          <p><strong style={{ color: '#5C5449' }}>後備用法：</strong>亦隨時可以直接喺 Gemini 複製文字後開呢頁撳上方黑掣存入。</p>
        </div>
      </div>
    </main>
  )
}
