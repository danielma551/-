'use client'

// 【匯款中心】銀行匯款日常模板庫（代理行 Query / AML 結案 / 客戶 Callback / 匯出修訂）
// 支援上傳 .txt / .md / .docx / .json / .csv 模板、動態變數填寫（{{變數}} 或 [變數]）、
// SWIFT MT199 大楷＋X-Character Set 合規字元清理、一鍵複製。
// 全部資料 100% 存喺瀏覽器本機（localStorage），絕不上傳伺服器。

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Upload, Plus, Search, Copy, Check, Trash2, Pencil, RotateCcw,
  Download, FileText, ShieldCheck, Sparkles, X, Star, AlertTriangle,
} from 'lucide-react'

export type RemittanceCategory =
  | 'correspondent'
  | 'aml'
  | 'callback'
  | 'outward'
  | 'other'

export interface RemittanceTemplate {
  id: string
  title: string
  category: RemittanceCategory
  content: string
  fileName?: string
  pinned?: boolean
  updatedAt: number
}

const STORAGE_KEY = 'remittance-center-templates-v1'

const CATEGORIES: { id: RemittanceCategory; label: string; short: string; badge: string }[] = [
  { id: 'correspondent', label: '代理行 Query', short: '代理行', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  { id: 'aml', label: 'AML 結案', short: 'AML', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { id: 'callback', label: '客戶 Callback', short: 'Callback', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
  { id: 'outward', label: '匯出／修訂', short: '匯出', badge: 'bg-violet-50 text-violet-700 border-violet-200' },
  { id: 'other', label: '其他模板', short: '其他', badge: 'bg-stone-100 text-stone-700 border-stone-200' },
]

const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map(c => [c.id, c])) as Record<
  RemittanceCategory,
  (typeof CATEGORIES)[number]
>

const STARTER_TEMPLATES: Omit<RemittanceTemplate, 'updatedAt'>[] = [
  {
    id: 'starter-rfi-purpose',
    title: 'MT199 回覆：Purpose of Payment & 雙方關係',
    category: 'correspondent',
    pinned: true,
    content: `RE YOUR QUERY DATED {{QUERY_DATE}} REGARDING OUR PAYMENT REF {{OUR_REF}} FOR {{CCY_AMT}} VALUE {{VALUE_DATE}}.

PLS BE ADVISED OF THE FOLLOWING DETAILS CONFIRMED BY OUR REMITTER:
1. PURPOSE OF PAYMENT: {{PURPOSE_OF_PAYMENT}}
2. RELATIONSHIP BETWEEN REMITTER AND BENEFICIARY: {{RELATIONSHIP}}
3. SOURCE OF FUNDS: {{SOURCE_OF_FUNDS}}

KINDLY PROCEED TO RELEASE / CREDIT THE FUNDS ACCORDINGLY.
THANK YOU FOR YOUR ASSISTANCE.`,
  },
  {
    id: 'starter-rfi-details',
    title: 'MT199 回覆：補交 Remitter / Beneficiary 完整資料',
    category: 'correspondent',
    content: `RE YOUR QUERY REGARDING PAYMENT REF {{OUR_REF}} ({{CCY_AMT}}).

PLS FIND BELOW THE REQUESTED ADDITIONAL DETAILS:
- FULL NAME: {{FULL_NAME}}
- DATE / PLACE OF BIRTH (OR REG. NO.): {{DOB_OR_REG}}
- FULL RESIDENTIAL / BUSINESS ADDRESS: {{FULL_ADDRESS}}
- NATURE OF BUSINESS / OCCUPATION: {{BUSINESS_NATURE}}

KINDLY RELEASE THE PAYMENT UPON RECEIPT OF THE ABOVE INFORMATION.
REGARDS.`,
  },
  {
    id: 'starter-rfi-goods',
    title: 'MT199 回覆：貿易貨品性質 & 港口澄清',
    category: 'correspondent',
    content: `RE YOUR COMPLIANCE INQUIRY FOR PAYMENT REF {{OUR_REF}} ({{CCY_AMT}}).

AS CONFIRMED BY OUR CUSTOMER WITH SUPPORTING INVOICE {{INVOICE_NO}}:
- GOODS DESCRIPTION: {{GOODS_DESC}}
- COUNTRY OF ORIGIN: {{ORIGIN_COUNTRY}}
- PORT OF LOADING / DISCHARGE: {{PORTS}}
- END USER / DESTINATION: {{END_USER}}
- NO SANCTIONED PARTY, VESSEL, OR DUAL-USE GOODS INVOLVED.

PLS PROCEED ACCORDINGLY. THANK YOU.`,
  },
  {
    id: 'starter-recall',
    title: 'MT199 / camt.056：要求退匯 Recall / Cancellation',
    category: 'outward',
    content: `RE OUR PAYMENT REF {{OUR_REF}} DATED {{VALUE_DATE}} FOR {{CCY_AMT}} F/O {{BENEFICIARY_NAME}}.

AT OUR CUSTOMER'S REQUEST DUE TO {{REASON}}, PLS TREAT THIS MESSAGE AS AN URGENT REQUEST TO CANCEL AND RETURN THE FUNDS TO OUR ACCOUNT WITH YOU, LESS YOUR CHARGES IF ANY.

IF FUNDS HAVE ALREADY BEEN CREDITED TO THE BENEFICIARY, KINDLY OBTAIN BENEFICIARY'S DEBIT AUTHORIZATION FOR RETURN OF FUNDS.
PLS CONFIRM BY RETURN SWIFT.`,
  },
  {
    id: 'starter-aml-fp',
    title: 'AML False Positive 結案理由（撞名 Discount）',
    category: 'aml',
    pinned: true,
    content: `Alert discounted as False Positive.
- Hit Name / List: {{HIT_NAME}} ({{LIST_SOURCE}})
- Customer / Party Checked: {{PARTY_ROLE}} ({{ID_OR_COUNTRY}})
- Key Mismatches: {{MISMATCH_POINTS}}
- Verification Source: {{SOURCE_CHECKED}}
Conclusion: Distinct entity/individual; no sanctions or adverse media nexus identified. Cleared for processing.`,
  },
  {
    id: 'starter-callback-script',
    title: '客戶 Callback 查詢話術（防 Tipping-off）',
    category: 'callback',
    content: `【廣東話話術（查用途／關係，不提 AML）】
「你好 {{CUSTOMER_TITLE}}，我係銀行匯款部同事。關於你喺 {{TXN_DATE}} 提交嗰筆 {{CCY_AMT}} 匯去 {{BENE_SHORT}} 嘅匯款，中轉行／收款行喺常規結算審核時需要核實多少少資料，請問方便確認一下：
1. 今次匯款嘅具體用途（例如貨款／服務費／家庭生活費）？
2. 你同收款人／收款公司嘅關係係咩？
確認完我哋會即刻幫你回覆對方銀行跟進，唔該晒！」

【Call Log 紀錄】
CB OK / Contacted {{CUSTOMER_TITLE}} via reg. tel / Verified amt {{CCY_AMT}}, bene & purpose: {{PURPOSE_SHORT}} / {{CALL_TIME}}`,
  },
]

// 偵測 {{VAR}} 或 [VAR] 格式嘅佔位符（保留出現順序並去重）
function extractPlaceholders(text: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const regex = /\{\{([^{}\n]{1,40})\}\}|\[([^[\]\n]{1,40})\]/g
  let m: RegExpExecArray | null
  while ((m = regex.exec(text)) !== null) {
    const raw = (m[1] ?? m[2] ?? '').trim()
    if (!raw) continue
    // 忽略純中文標題括號如 【廣東話話術】 或純數字 [1]
    if (/^\d+$/.test(raw)) continue
    if (!seen.has(raw)) {
      seen.add(raw)
      result.push(raw)
    }
  }
  return result
}

function applyPlaceholders(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{([^{}\n]{1,40})\}\}|\[([^[\]\n]{1,40})\]/g, (full, g1, g2) => {
    const key = (g1 ?? g2 ?? '').trim()
    const val = values[key]
    return val && val.trim().length > 0 ? val : full
  })
}

// SWIFT X-Character Set: A-Z a-z 0-9 / - ? : ( ) . , ' + space CR LF
const SWIFT_X_INVALID_RE = /[^A-Za-z0-9/\-?:().,'+\s]/g

function sanitizeForSwift(text: string): string {
  return text
    // 常見全形／中文標點轉半形 SWIFT 合法字元
    .replace(/[，、]/g, ', ')
    .replace(/[。．]/g, '.')
    .replace(/[：]/g, ': ')
    .replace(/[；;]/g, ', ')
    .replace(/[（【［]/g, '(')
    .replace(/[）】］]/g, ')')
    .replace(/[？]/g, '?')
    .replace(/[「」『』“”"‘’]/g, "'")
    .replace(/[—–－]/g, '-')
    .replace(/[&＆]/g, ' AND ')
    .replace(/[％%]/g, ' PCT')
    .replace(/[@]/g, ' AT ')
    .replace(/[#]/g, ' NO. ')
    .replace(SWIFT_X_INVALID_RE, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .toUpperCase()
}

function countSwiftInvalidChars(text: string): number {
  const matches = text.match(SWIFT_X_INVALID_RE)
  return matches ? matches.length : 0
}

function parseCsvRows(raw: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (inQuotes) {
      if (ch === '"' && raw[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && raw[i + 1] === '\n') i++
      row.push(cell)
      if (row.some(c => c.trim().length > 0)) rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    if (row.some(c => c.trim().length > 0)) rows.push(row)
  }
  return rows
}

function guessCategory(name: string, content: string): RemittanceCategory {
  const s = `${name} ${content}`.toLowerCase()
  if (/aml|sanction|false positive|screening|hit|adverse|disposition/.test(s)) return 'aml'
  if (/callback|call log|confirm|電話|話術|tipping/.test(s)) return 'callback'
  if (/recall|cancel|amend|tracer|camt\.056|退匯|修訂/.test(s)) return 'outward'
  if (/mt199|mt195|rfi|query|correspondent|purpose of payment|source of funds|代理行/.test(s)) return 'correspondent'
  return 'other'
}

export default function RemittanceCenter() {
  const [templates, setTemplates] = useState<RemittanceTemplate[]>([])
  const [loaded, setLoaded] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [activeCat, setActiveCat] = useState<RemittanceCategory | 'all'>('all')
  const [query, setQuery] = useState('')
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  const [swiftMode, setSwiftMode] = useState(false)
  const [copied, setCopied] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  // 新增／編輯 Modal 狀態
  const [editing, setEditing] = useState<{
    id?: string
    title: string
    category: RemittanceCategory
    content: string
  } | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showToast = (msg: string) => {
    setToast(msg)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(null), 2600)
  }

  // 初次載入 localStorage；若未初始化則載入 Starter Templates
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          setTemplates(parsed)
          if (parsed.length > 0) setSelectedId(parsed[0].id)
          setLoaded(true)
          return
        }
      }
    } catch {}
    const now = Date.now()
    const initial = STARTER_TEMPLATES.map((t, idx) => ({ ...t, updatedAt: now - idx * 1000 }))
    setTemplates(initial)
    setSelectedId(initial[0]?.id ?? null)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(initial)) } catch {}
    setLoaded(true)
  }, [])

  const persist = (next: RemittanceTemplate[]) => {
    setTemplates(next)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch {}
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return templates
      .filter(t => (activeCat === 'all' ? true : t.category === activeCat))
      .filter(t => {
        if (!q) return true
        return (
          t.title.toLowerCase().includes(q) ||
          t.content.toLowerCase().includes(q) ||
          (t.fileName?.toLowerCase().includes(q) ?? false)
        )
      })
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
        return b.updatedAt - a.updatedAt
      })
  }, [templates, activeCat, query])

  const selected = useMemo(
    () => templates.find(t => t.id === selectedId) ?? filtered[0] ?? null,
    [templates, selectedId, filtered]
  )

  const placeholders = useMemo(
    () => (selected ? extractPlaceholders(selected.content) : []),
    [selected]
  )

  const filledOutput = useMemo(() => {
    if (!selected) return ''
    const raw = applyPlaceholders(selected.content, fieldValues)
    return swiftMode ? sanitizeForSwift(raw) : raw
  }, [selected, fieldValues, swiftMode])

  const invalidSwiftCount = useMemo(
    () => (selected ? countSwiftInvalidChars(applyPlaceholders(selected.content, fieldValues)) : 0),
    [selected, fieldValues]
  )

  // 切換 template 時自動重置變數欄位（避免上一單資料殘留）
  const selectTemplate = (id: string) => {
    setSelectedId(id)
    setFieldValues({})
    setCopied(false)
  }

  // 上傳檔案解析（支援 .txt / .md / .docx / .json / .csv）
  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList)
    if (files.length === 0) return
    setUploading(true)
    const added: RemittanceTemplate[] = []
    let skipped = 0

    for (const file of files) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
      const baseTitle = file.name.replace(/\.[^.]+$/, '').trim() || '未命名模板'
      try {
        if (ext === 'json') {
          const text = await file.text()
          const data = JSON.parse(text)
          const list = Array.isArray(data) ? data : [data]
          for (const item of list) {
            if (!item || typeof item.content !== 'string' || !item.content.trim()) continue
            const cat: RemittanceCategory =
              item.category && item.category in CATEGORY_MAP
                ? item.category
                : guessCategory(String(item.title || baseTitle), item.content)
            added.push({
              id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              title: String(item.title || baseTitle).trim(),
              category: cat,
              content: item.content.trim(),
              fileName: file.name,
              pinned: Boolean(item.pinned),
              updatedAt: Date.now(),
            })
          }
        } else if (ext === 'csv') {
          const text = await file.text()
          const rows = parseCsvRows(text)
          const startIdx =
            rows[0] && /title|名稱|標題/i.test(rows[0][0] || '') ? 1 : 0
          for (let i = startIdx; i < rows.length; i++) {
            const [c0, c1, c2] = rows[i]
            // 支援 2 欄（title, content）或 3 欄（title, category, content）
            const title = (c0 || '').trim()
            const content = (c2 !== undefined ? c2 : c1 || '').trim()
            if (!title || !content) continue
            const rawCat = (c2 !== undefined ? c1 || '' : '').trim().toLowerCase()
            const cat: RemittanceCategory =
              rawCat in CATEGORY_MAP
                ? (rawCat as RemittanceCategory)
                : guessCategory(title, content)
            added.push({
              id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              title,
              category: cat,
              content,
              fileName: file.name,
              updatedAt: Date.now(),
            })
          }
        } else if (ext === 'docx') {
          // @ts-ignore mammoth 瀏覽器版冇型別定義
          const mod: any = await import('mammoth/mammoth.browser')
          const mammoth = mod.default ?? mod
          const res = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
          const content = String(res?.value || '').trim()
          if (content) {
            added.push({
              id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              title: baseTitle,
              category: guessCategory(baseTitle, content),
              content,
              fileName: file.name,
              updatedAt: Date.now(),
            })
          } else {
            skipped++
          }
        } else if (ext === 'txt' || ext === 'md' || ext === 'eml' || ext === 'swift' || file.type.startsWith('text/')) {
          const content = (await file.text()).trim()
          if (content) {
            added.push({
              id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              title: baseTitle,
              category: guessCategory(baseTitle, content),
              content,
              fileName: file.name,
              updatedAt: Date.now(),
            })
          } else {
            skipped++
          }
        } else {
          skipped++
        }
      } catch {
        skipped++
      }
    }

    if (added.length > 0) {
      const next = [...added, ...templates]
      persist(next)
      selectTemplate(added[0].id)
      setActiveCat('all')
      showToast(`已成功匯入 ${added.length} 個模板${skipped > 0 ? `（略過 ${skipped} 個不支援檔案）` : ''}`)
    } else if (skipped > 0) {
      showToast('檔案格式暫未支援，請上傳 .txt / .md / .docx / .csv / .json')
    }
    setUploading(false)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleSaveEdit = () => {
    if (!editing) return
    const title = editing.title.trim()
    const content = editing.content.trim()
    if (!title || !content) return
    if (editing.id) {
      const next = templates.map(t =>
        t.id === editing.id
          ? { ...t, title, category: editing.category, content, updatedAt: Date.now() }
          : t
      )
      persist(next)
      selectTemplate(editing.id)
      showToast('已更新模板')
    } else {
      const id = `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const next: RemittanceTemplate[] = [
        { id, title, category: editing.category, content, updatedAt: Date.now() },
        ...templates,
      ]
      persist(next)
      selectTemplate(id)
      setActiveCat('all')
      showToast('已新增模板')
    }
    setEditing(null)
  }

  const handleDelete = (id: string) => {
    const target = templates.find(t => t.id === id)
    if (!target) return
    if (!window.confirm(`確定刪除模板「${target.title}」？`)) return
    const next = templates.filter(t => t.id !== id)
    persist(next)
    if (selectedId === id) {
      setSelectedId(next[0]?.id ?? null)
      setFieldValues({})
    }
    showToast('已刪除模板')
  }

  const handleTogglePin = (id: string) => {
    const next = templates.map(t => (t.id === id ? { ...t, pinned: !t.pinned } : t))
    persist(next)
  }

  const handleCopyOutput = async () => {
    if (!filledOutput) return
    try {
      await navigator.clipboard.writeText(filledOutput)
      setCopied(true)
      showToast(swiftMode ? '已複製 SWIFT 清理版內容' : '已複製到剪貼簿')
      setTimeout(() => setCopied(false), 1800)
    } catch {
      showToast('複製失敗，請手動選取複製')
    }
  }

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(templates, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `remittance-templates-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    showToast(`已匯出 ${templates.length} 個模板備份`)
  }

  const handleRestoreStarters = () => {
    const existingIds = new Set(templates.map(t => t.id))
    const now = Date.now()
    const missing = STARTER_TEMPLATES
      .filter(s => !existingIds.has(s.id))
      .map((s, idx) => ({ ...s, updatedAt: now - idx * 1000 }))
    if (missing.length === 0) {
      showToast('預設常用範本已全部喺清單入面')
      return
    }
    const next = [...templates, ...missing]
    persist(next)
    showToast(`已補回 ${missing.length} 個預設常用範本`)
  }

  if (!loaded) return null

  return (
    <div className="space-y-5">
      {/* 頂部橫幅：標題 ＋ 私隱聲明 ＋ 上傳／新增／備份操作 */}
      <section className="rounded-2xl bg-white border border-stone-200/80 shadow-sm p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg sm:text-xl font-bold text-[#2E2A26]">💼 匯款中心</h2>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                <ShieldCheck className="w-3.5 h-3.5" /> 本機離線儲存 · 不上傳雲端
              </span>
            </div>
            <p className="text-xs sm:text-sm text-stone-500 mt-1">
              管理代理行 Query、AML 結案、Callback 話術及匯出修訂模板；用 <code className="px-1 py-0.5 rounded bg-stone-100 text-stone-700">{'{{變數}}'}</code> 即可自動填表＋一鍵轉 SWIFT 大楷。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".txt,.md,.docx,.json,.csv,.eml,.swift"
              className="hidden"
              onChange={e => e.target.files && handleFiles(e.target.files)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#2E2A26] text-[#FFFDF8] hover:bg-[#3f3a35] transition-colors disabled:opacity-60"
            >
              <Upload className="w-4 h-4" />
              {uploading ? '解析中…' : '上傳 Template'}
            </button>
            <button
              type="button"
              onClick={() => setEditing({ title: '', category: activeCat === 'all' ? 'correspondent' : activeCat, content: '' })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium bg-white text-[#2E2A26] border border-stone-300 hover:bg-stone-50 transition-colors"
            >
              <Plus className="w-4 h-4" /> 手動新增
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              title="匯出所有模板成 JSON 備份"
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium text-stone-600 bg-stone-100 hover:bg-stone-200 transition-colors"
            >
              <Download className="w-4 h-4" /> 備份
            </button>
          </div>
        </div>

        {/* 拖放上傳區 */}
        <div
          onDragOver={e => { e.preventDefault(); setIsDragging(true) }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={e => {
            e.preventDefault()
            setIsDragging(false)
            if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files)
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`mt-4 rounded-xl border-2 border-dashed px-4 py-3 text-center cursor-pointer transition-colors ${
            isDragging
              ? 'border-[#2E2A26] bg-amber-50/60'
              : 'border-stone-200 bg-stone-50/70 hover:border-stone-300 hover:bg-stone-50'
          }`}
        >
          <p className="text-xs sm:text-sm text-stone-600">
            將模板檔案拖入呢度，或撳一下揀檔上傳 — 支援 <span className="font-semibold text-stone-800">.docx（Word）、.txt、.md、.csv、.json</span>（可一次多選）
          </p>
        </div>
      </section>

      {/* 分類篩選 ＋ 搜尋列 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveCat('all')}
            className={`px-3 py-1.5 rounded-full text-xs sm:text-sm font-medium transition-colors ${
              activeCat === 'all'
                ? 'bg-[#2E2A26] text-[#FFFDF8]'
                : 'bg-white text-stone-600 border border-stone-200 hover:bg-stone-50'
            }`}
          >
            全部 ({templates.length})
          </button>
          {CATEGORIES.map(c => {
            const count = templates.filter(t => t.category === c.id).length
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setActiveCat(c.id)}
                className={`px-3 py-1.5 rounded-full text-xs sm:text-sm font-medium transition-colors ${
                  activeCat === c.id
                    ? 'bg-[#2E2A26] text-[#FFFDF8]'
                    : 'bg-white text-stone-600 border border-stone-200 hover:bg-stone-50'
                }`}
              >
                {c.label} {count > 0 && <span className="opacity-70">({count})</span>}
              </button>
            )
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜尋標題或內容關鍵字…"
            className="w-full pl-9 pr-8 py-1.5 rounded-full bg-white border border-stone-200 text-sm text-stone-800 placeholder:text-stone-400 outline-none focus:border-stone-400"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 主體雙欄：左邊 Template 清單 ／ 右邊 填表＋預覽＋複製 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 左欄：模板列表 */}
        <div className="lg:col-span-5 space-y-2.5">
          {filtered.length === 0 ? (
            <div className="rounded-2xl bg-white border border-stone-200/80 p-8 text-center">
              <FileText className="w-8 h-8 text-stone-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-stone-600">搵唔到相符嘅模板</p>
              <p className="text-xs text-stone-400 mt-1">可以上傳新檔、手動新增，或者補回預設常用範本。</p>
              <button
                type="button"
                onClick={handleRestoreStarters}
                className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-stone-100 text-stone-700 hover:bg-stone-200"
              >
                <Sparkles className="w-3.5 h-3.5" /> 補回預設範本
              </button>
            </div>
          ) : (
            filtered.map(tpl => {
              const cat = CATEGORY_MAP[tpl.category] ?? CATEGORY_MAP.other
              const isSelected = selected?.id === tpl.id
              const varCount = extractPlaceholders(tpl.content).length
              return (
                <div
                  key={tpl.id}
                  onClick={() => selectTemplate(tpl.id)}
                  className={`group rounded-2xl p-3.5 cursor-pointer transition-all border ${
                    isSelected
                      ? 'bg-white border-[#2E2A26] shadow-md ring-1 ring-[#2E2A26]/10'
                      : 'bg-white/90 border-stone-200/80 hover:border-stone-300 hover:bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium border ${cat.badge}`}>
                          {cat.short}
                        </span>
                        {varCount > 0 && (
                          <span className="text-[11px] text-stone-400">
                            {varCount} 個變數
                          </span>
                        )}
                        {tpl.fileName && (
                          <span className="text-[11px] text-stone-400 truncate max-w-[140px]" title={tpl.fileName}>
                            📎 {tpl.fileName}
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-semibold text-stone-900 leading-snug line-clamp-1">
                        {tpl.title}
                      </h3>
                      <p className="text-xs text-stone-500 mt-1 line-clamp-2 whitespace-pre-line">
                        {tpl.content}
                      </p>
                    </div>

                    <div className="flex items-center gap-0.5 flex-shrink-0" onClick={e => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => handleTogglePin(tpl.id)}
                        title={tpl.pinned ? '取消置頂' : '置頂常用模板'}
                        className={`p-1.5 rounded-lg transition-colors ${
                          tpl.pinned
                            ? 'text-amber-500 hover:bg-amber-50'
                            : 'text-stone-300 hover:text-amber-500 hover:bg-stone-100'
                        }`}
                      >
                        <Star className={`w-4 h-4 ${tpl.pinned ? 'fill-amber-400' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing({ id: tpl.id, title: tpl.title, category: tpl.category, content: tpl.content })}
                        title="編輯模板"
                        className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(tpl.id)}
                        title="刪除模板"
                        className="p-1.5 rounded-lg text-stone-400 hover:text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* 右欄：動態填表 ＋ 即時輸出預覽 */}
        <div className="lg:col-span-7">
          {selected ? (
            <div className="rounded-2xl bg-white border border-stone-200/80 shadow-sm p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-stone-100">
                <div>
                  <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium border mb-1 ${CATEGORY_MAP[selected.category].badge}`}>
                    {CATEGORY_MAP[selected.category].label}
                  </span>
                  <h3 className="text-base sm:text-lg font-bold text-[#2E2A26]">{selected.title}</h3>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditing({ id: selected.id, title: selected.title, category: selected.category, content: selected.content })}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-stone-600 bg-stone-100 hover:bg-stone-200"
                  >
                    編輯原文
                  </button>
                  {placeholders.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFieldValues({})}
                      title="清空所有已填欄位（做完一單即清）"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-stone-600 bg-stone-100 hover:bg-stone-200"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> 清空欄位
                    </button>
                  )}
                </div>
              </div>

              {/* 動態變數輸入欄 */}
              {placeholders.length > 0 && (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold text-stone-500 uppercase tracking-wide">
                    快速填寫欄位（填完即時替換下方內容）
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {placeholders.map(key => (
                      <label key={key} className="block">
                        <span className="block text-xs font-medium text-stone-600 mb-1">{key}</span>
                        <input
                          type="text"
                          value={fieldValues[key] ?? ''}
                          onChange={e => setFieldValues(prev => ({ ...prev, [key]: e.target.value }))}
                          placeholder={`輸入 ${key}…`}
                          className="w-full px-3 py-1.5 rounded-xl bg-stone-50 border border-stone-200 text-sm text-stone-900 placeholder:text-stone-400 outline-none focus:bg-white focus:border-[#2E2A26]"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* SWIFT 清理開關 ＋ 複製列 */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-stone-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={swiftMode}
                    onChange={e => setSwiftMode(e.target.checked)}
                    className="rounded border-stone-300 text-[#2E2A26] focus:ring-[#2E2A26]"
                  />
                  <span className="font-medium">SWIFT MT199 格式（全大楷 + 自動清理非法字元）</span>
                </label>

                <button
                  type="button"
                  onClick={handleCopyOutput}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors ${
                    copied
                      ? 'bg-emerald-600 text-white'
                      : 'bg-[#2E2A26] text-[#FFFDF8] hover:bg-[#3f3a35]'
                  }`}
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copied ? '已複製！' : '一鍵複製成品'}
                </button>
              </div>

              {/* SWIFT 非法字元提醒 */}
              {!swiftMode && invalidSwiftCount > 0 && selected.category !== 'callback' && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0 text-amber-600" />
                  <span>
                    偵測到 <strong>{invalidSwiftCount}</strong> 個非 SWIFT X-Character Set 字元（例如中文、全形符號或特殊符號）；如貼去 SWIFT 系統建議剔選上面「SWIFT MT199 格式」。
                  </span>
                </div>
              )}

              {/* 成品預覽區 */}
              <div className="relative">
                <pre className="w-full rounded-xl bg-stone-50 border border-stone-200 p-4 text-xs sm:text-sm text-stone-800 whitespace-pre-wrap break-words font-mono leading-relaxed min-h-[180px] max-h-[420px] overflow-y-auto">
                  {filledOutput}
                </pre>
                <span className="absolute bottom-2.5 right-3 text-[11px] text-stone-400 bg-stone-50/90 px-1.5 rounded">
                  {filledOutput.length} 字元
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-white border border-stone-200/80 p-10 text-center text-sm text-stone-400">
              喺左邊揀一個模板，或者上傳你嘅第一個 Template 開始使用。
            </div>
          )}
        </div>
      </div>

      {/* 新增／編輯 Template 彈窗 */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setEditing(null)}
        >
          <div
            className="w-full max-w-xl rounded-2xl bg-white shadow-2xl border border-stone-200 p-5 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#2E2A26]">
                {editing.id ? '編輯 Template' : '新增 Template'}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="sm:col-span-2 block">
                <span className="block text-xs font-medium text-stone-600 mb-1">模板標題</span>
                <input
                  type="text"
                  value={editing.title}
                  onChange={e => setEditing({ ...editing, title: e.target.value })}
                  placeholder="例如：MT199 回覆 Source of Funds"
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-sm outline-none focus:bg-white focus:border-[#2E2A26]"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-stone-600 mb-1">分類</span>
                <select
                  value={editing.category}
                  onChange={e => setEditing({ ...editing, category: e.target.value as RemittanceCategory })}
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-sm outline-none focus:bg-white focus:border-[#2E2A26]"
                >
                  {CATEGORIES.map(c => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block">
              <span className="block text-xs font-medium text-stone-600 mb-1">
                模板內容（想做成可填欄位，用 <code className="px-1 rounded bg-stone-100">{'{{OUR_REF}}'}</code> 或 <code className="px-1 rounded bg-stone-100">[AMOUNT]</code> 包住即可）
              </span>
              <textarea
                rows={10}
                value={editing.content}
                onChange={e => setEditing({ ...editing, content: e.target.value })}
                placeholder="貼上你平時用嘅回覆模板…"
                className="w-full px-3 py-2.5 rounded-xl border border-stone-200 bg-stone-50 text-sm font-mono outline-none focus:bg-white focus:border-[#2E2A26]"
              />
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 rounded-xl text-sm font-medium text-stone-600 bg-stone-100 hover:bg-stone-200"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={!editing.title.trim() || !editing.content.trim()}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-[#2E2A26] text-[#FFFDF8] hover:bg-[#3f3a35] disabled:opacity-40"
              >
                儲存模板
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 底部輕量提示 */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#2E2A26] text-[#FFFDF8] text-xs sm:text-sm font-medium shadow-lg">
          {toast}
        </div>
      )}
    </div>
  )
}
