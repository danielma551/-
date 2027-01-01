// 【設定儲存】
// 這個文件負責：把各種小設定存到瀏覽器的「小型儲存空間」，讓下次打開還記得你的偏好。
// 存了哪些東西：
//   - 鍵盤快捷鍵（比如哪個鍵是「下一句」）
//   - 顯示設定（字體大小、背景顏色、文字顏色、震動強度等）
//   - 目前使用的字體名稱
//   - 書籍的格式定義（BookData）與 ID 產生方法
//   - 每日閱讀記錄（用於 30 天趨勢圖）

import type { RecentNewsSource } from './recentNews'

export interface ChapterMark {
  title: string
  startIndex: number
  date?: number   // 文章發布時間（ms），專欄文章用
  externalArticleId?: string   // 每日陪讀的穩定 ID，用於避免重複追加
  externalRevision?: string    // 同日修訂版本
  externalSourceUrl?: string   // 一鍵新增按原文URL去重，不含同步憑據
  externalPublishedDate?: string
  externalSource?: string
  externalCoverage?: 'public-rss-summary'
  externalReadingSource?: RecentNewsSource // 原始短引文，供原文不變的陪讀重寫
}

export interface BookData {
  id: string
  title: string
  sentences: string[]
  currentIndex: number
  uploadDate: number
  lastReadDate: number
  coverColor?: string
  coverImage?: string
  chapters?: ChapterMark[]
  /** 專欄文章封面圖（得到文章頂部大圖） */
  cover?: string
  /** 專欄書：true = 由舊到新排（課程）；false/undefined = 最新在前（日更） */
  chronological?: boolean   // EPUB 章節目錄（非 EPUB 書本為 undefined）
  kind?: 'audio'             // 由錄音轉錄而成嘅書（放入「🎧 錄音」文件夾）
}

// 判斷係咪錄音書（新書有 kind；舊書靠「🎧 」開頭書名）
export function isAudioBook(b: { kind?: string; title: string }): boolean {
  return b.kind === 'audio' || b.title.startsWith('🎧 ')
}

const STORAGE_KEY = 'reading_website_books'

export const storage = {
  getAllBooks(): BookData[] {
    if (typeof window === 'undefined') return []
    try {
      const data = localStorage.getItem(STORAGE_KEY)
      return data ? JSON.parse(data) : []
    } catch (error) {
      console.error('Error loading books:', error)
      return []
    }
  },

  saveBook(book: BookData): void {
    if (typeof window === 'undefined') return
    const books = this.getAllBooks()
    const existingIndex = books.findIndex(b => b.id === book.id)
    if (existingIndex >= 0) {
      books[existingIndex] = book
    } else {
      books.push(book)
    }
    // Let quota errors propagate so callers can handle them
    localStorage.setItem(STORAGE_KEY, JSON.stringify(books))
  },

  getBook(id: string): BookData | null {
    const books = this.getAllBooks()
    return books.find(b => b.id === id) || null
  },

  updateProgress(id: string, currentIndex: number): void {
    if (typeof window === 'undefined') return
    try {
      const books = this.getAllBooks()
      const book = books.find(b => b.id === id)
      
      if (book) {
        book.currentIndex = currentIndex
        book.lastReadDate = Date.now()
        localStorage.setItem(STORAGE_KEY, JSON.stringify(books))
      }
    } catch (error) {
      console.error('Error updating progress:', error)
    }
  },

  deleteBook(id: string): void {
    if (typeof window === 'undefined') return
    try {
      const books = this.getAllBooks().filter(b => b.id !== id)
      localStorage.setItem(STORAGE_KEY, JSON.stringify(books))
    } catch (error) {
      console.error('Error deleting book:', error)
    }
  },

  clearAll(): void {
    if (typeof window === 'undefined') return
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch (error) {
      console.error('Error clearing storage:', error)
    }
  }
}

export function generateBookId(title: string): string {
  return `${title}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
}

const FONT_STORAGE_KEY = 'reading_website_font'
const SHORTCUTS_STORAGE_KEY = 'reading_website_shortcuts'
const DISPLAY_STORAGE_KEY = 'reading_website_display'

export interface KeyboardShortcuts {
  nextSentence: string
  previousSentence: string
  returnHome: string
}

export const DEFAULT_SHORTCUTS: KeyboardShortcuts = {
  nextSentence: 'ArrowRight',
  previousSentence: 'ArrowLeft',
  returnHome: 'Escape'
}

export const shortcutsStorage = {
  saveShortcuts(shortcuts: KeyboardShortcuts): void {
    if (typeof window === 'undefined') return
    try {
      localStorage.setItem(SHORTCUTS_STORAGE_KEY, JSON.stringify(shortcuts))
    } catch (error) {
      console.error('Error saving shortcuts:', error)
    }
  },

  getShortcuts(): KeyboardShortcuts {
    if (typeof window === 'undefined') return DEFAULT_SHORTCUTS
    try {
      const data = localStorage.getItem(SHORTCUTS_STORAGE_KEY)
      return data ? JSON.parse(data) : DEFAULT_SHORTCUTS
    } catch (error) {
      console.error('Error loading shortcuts:', error)
      return DEFAULT_SHORTCUTS
    }
  },

  clearShortcuts(): void {
    if (typeof window === 'undefined') return
    try {
      localStorage.removeItem(SHORTCUTS_STORAGE_KEY)
    } catch (error) {
      console.error('Error clearing shortcuts:', error)
    }
  }
}

// 振動模式：每個字串代表 navigator.vibrate() 的 pattern，逗號分隔
// 例如 "15,30,15" → vibrate([15,30,15])，"0" → 關閉
export type VibrationPattern = 'off' | 'crisp' | 'gentle' | 'standard' | 'strong' | 'double'

export const VIBRATION_PRESETS: Record<VibrationPattern, { label: string; pattern: number[] | 0; desc: string }> = {
  off:      { label: '關閉',   pattern: 0,              desc: '無震動' },
  crisp:    { label: '清脆',   pattern: [12],           desc: '12ms 短促，類似按鍵感' },
  gentle:   { label: '輕柔',   pattern: [28],           desc: '28ms 輕拍' },
  standard: { label: '標準',   pattern: [60],           desc: '60ms 一般震動' },
  strong:   { label: '強烈',   pattern: [120],          desc: '120ms 重震' },
  double:   { label: '雙擊',   pattern: [12, 30, 12],   desc: '兩下短震，有節奏感' },
}

export interface DisplaySettings {
  fontSize: number
  backgroundColor: string
  textColor: string
  progressColor: string
  vibrationIntensity: number   // 保留舊欄位向後相容
  vibrationPattern: VibrationPattern
  lineHeight: number            // 行距，預設 1.8
  letterSpacing: number         // 字距 (em)，預設 0.05
  animationStyle: 'fade' | 'rise'  // 句子過場：淡入 / 向上浮現
  animationSpeed: 'slow' | 'normal' | 'fast'  // 過場速度
  columnWidth: 'narrow' | 'medium' | 'wide'   // 閱讀欄寬
  leftHandMode: boolean        // 左手模式：左下＝下一句、左上＝上一句
  cycleMin: number             // 每個循環最少句數（預設 13）
  cycleMax: number             // 每個循環最多句數（預設 30；同 cycleMin 一樣即固定句數）
}

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  fontSize: 32,
  backgroundColor: '#ffffff',
  textColor: '#1f2937',
  progressColor: '#6366f1',
  vibrationIntensity: 60,
  vibrationPattern: 'standard',
  lineHeight: 1.8,
  letterSpacing: 0.05,
  animationStyle: 'rise',
  animationSpeed: 'normal',
  columnWidth: 'medium',
  leftHandMode: false,
  cycleMin: 13,
  cycleMax: 30,
}

export const displayStorage = {
  saveSettings(settings: DisplaySettings): void {
    if (typeof window === 'undefined') return
    try {
      const min = Math.max(1, Math.min(500, Math.round(Number(settings.cycleMin) || DEFAULT_DISPLAY_SETTINGS.cycleMin)))
      const max = Math.max(min, Math.min(500, Math.round(Number(settings.cycleMax) || min)))
      localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify({ ...settings, cycleMin: min, cycleMax: max }))
    } catch (error) {
      console.error('Error saving display settings:', error)
    }
  },

  getSettings(): DisplaySettings {
    if (typeof window === 'undefined') return DEFAULT_DISPLAY_SETTINGS
    try {
      const data = localStorage.getItem(DISPLAY_STORAGE_KEY)
      if (!data) return DEFAULT_DISPLAY_SETTINGS
      const saved = JSON.parse(data)
      const merged = { ...DEFAULT_DISPLAY_SETTINGS, ...saved }
      // 舊資料沒有 vibrationPattern：根據舊 vibrationIntensity 推斷
      if (!saved.vibrationPattern) {
        if (!saved.vibrationIntensity || saved.vibrationIntensity === 0) merged.vibrationPattern = 'off'
        else if (saved.vibrationIntensity <= 20) merged.vibrationPattern = 'crisp'
        else if (saved.vibrationIntensity <= 40) merged.vibrationPattern = 'gentle'
        else if (saved.vibrationIntensity <= 80) merged.vibrationPattern = 'standard'
        else merged.vibrationPattern = 'strong'
      }
      // 確保循環句數範圍有效（最少 1 句，max >= min）
      const min = Math.max(1, Math.min(500, Math.round(Number(merged.cycleMin) || DEFAULT_DISPLAY_SETTINGS.cycleMin)))
      const max = Math.max(min, Math.min(500, Math.round(Number(merged.cycleMax) || DEFAULT_DISPLAY_SETTINGS.cycleMax)))
      merged.cycleMin = min
      merged.cycleMax = max
      return merged
    } catch (error) {
      console.error('Error loading display settings:', error)
      return DEFAULT_DISPLAY_SETTINGS
    }
  },

  clearSettings(): void {
    if (typeof window === 'undefined') return
    try {
      localStorage.removeItem(DISPLAY_STORAGE_KEY)
    } catch (error) {
      console.error('Error clearing display settings:', error)
    }
  }
}

export const fontStorage = {
  saveFont(fontFamily: string): void {
    if (typeof window === 'undefined') return
    try {
      localStorage.setItem(FONT_STORAGE_KEY, JSON.stringify({ fontFamily }))
    } catch (error) {
      console.error('Error saving font name:', error)
    }
  },

  getFont(): { fontFamily: string } | null {
    if (typeof window === 'undefined') return null
    try {
      const data = localStorage.getItem(FONT_STORAGE_KEY)
      if (!data) return null
      const parsed = JSON.parse(data)
      if (!parsed.fontFamily) return null
      // Migrate: remove any old large font data that was stored here
      if (parsed.fontData) {
        try {
          localStorage.setItem(FONT_STORAGE_KEY, JSON.stringify({ fontFamily: parsed.fontFamily }))
        } catch {
          // Ignore
        }
      }
      return { fontFamily: parsed.fontFamily }
    } catch (error) {
      console.error('Error loading font:', error)
      return null
    }
  },

  clearFont(): void {
    if (typeof window === 'undefined') return
    try {
      localStorage.removeItem(FONT_STORAGE_KEY)
    } catch (error) {
      console.error('Error clearing font:', error)
    }
  }
}

// Flomo API 網址（只存 localStorage，不寫進代碼，避免 git 洩漏）
const FLOMO_API_KEY = 'flomo-api-url'

export const flomoStorage = {
  getUrl(): string | null {
    if (typeof window === 'undefined') return null
    return localStorage.getItem(FLOMO_API_KEY)
  },
  saveUrl(url: string): void {
    if (typeof window === 'undefined') return
    localStorage.setItem(FLOMO_API_KEY, url)
  },
  clearUrl(): void {
    if (typeof window === 'undefined') return
    localStorage.removeItem(FLOMO_API_KEY)
  }
}

// ── 每日温習筆記（本機儲存 + 間隔重溫 SRS）──
export interface ReviewNote {
  id: string
  text: string          // 筆記內容（通常為句子／段落）
  source?: string       // 來源書名
  createdAt: number
  box: number           // SRS 盒子 0..5，越高間隔越長
  due: number           // 下次該温習的時間戳
  reviewCount: number   // 已温習次數
  device?: string       // 建立這張卡的設備（例如 iPhone / Mac / Windows）
  meta?: string         // 附加資訊（來源／章節／時間／標籤，匯入時保留）
  lastReviewed?: number // 最後一次温習時間（用於「今日已温習不再出現」）
  again?: boolean       // 「再重温」標記：唔理循環，下次抽卡優先返嚟
}

// 由 UA 粗略判斷設備類型（建立卡片時記錄，跨裝置同步後可看到來源）
export function detectDevice(): string {
  if (typeof navigator === 'undefined') return '裝置'
  const ua = navigator.userAgent
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Macintosh|Mac OS X/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'Windows'
  if (/Linux/.test(ua)) return 'Linux'
  return '裝置'
}

const REVIEW_KEY = 'review-notes'
const REVIEW_SESSION_KEY = 'review-session'
const REVIEW_HEAT_KEY = 'review-heat'          // 每日温習張數 { 'YYYY-MM-DD': n }（温習熱圖）
const REVIEW_CYCLE_KEY = 'review-cycle-start'  // 本輪循環開始時間戳：早於此時間温習過先算「未出現」

// 每日温習 session（記錄當天進度，退出可續做）
export interface DailySession {
  date: string      // YYYY-MM-DD（本地）
  ids: string[]     // 尚未完成（記得了）的卡片 id，順序即温習順序
  done: number      // 今天已完成（記得了）張數
  total: number     // 今天總張數（固定，如 24）
}

function todayLocal(): string {
  return new Date().toLocaleDateString('en-CA')
}

// 判斷一張卡是否「雜項」（無正文）：純時間戳／純日期，或每行都係 metadata（emoji／來源章節時間欄／純標籤）
function isJunkNoteText(text: string): boolean {
  const t = (text || '').trim()
  if (t.replace(/\s/g, '').length < 2) return true
  if (/^\d{4}[-/]\d{2}[-/]\d{2}(\s+\d{1,2}:\d{2}(:\d{2})?)?(\s*[|｜].*)?$/.test(t)) return true
  const metaLine = (l: string) =>
    /^[📖📕📗📘📙📚📂📁📍📅🗓🔖🏷📎🔗⏰🕐]/u.test(l) ||
    /^(來源|来源|章節|章节|時間|时间|標籤|标签|出處|出处|標題|标题|作者)\s*[:：]/.test(l) ||
    (/^#\S/.test(l) && l.split(/\s+/).every(w => w.startsWith('#'))) ||
    /^\d{4}[-/]\d{2}[-/]\d{2}(\s+\d{1,2}:\d{2}(:\d{2})?)?$/.test(l)
  const lines = t.split(/\n/).map(s => s.trim()).filter(Boolean)
  return lines.length > 0 && lines.every(metaLine)
}
const DAY_MS = 86400000
// 各盒子的間隔天數（index = box）：今天、1、2、4、7、15 天
const BOX_DAYS = [0, 1, 2, 4, 7, 15]

export const reviewStorage = {
  getAll(): ReviewNote[] {
    if (typeof window === 'undefined') return []
    try {
      const raw = localStorage.getItem(REVIEW_KEY)
      return raw ? (JSON.parse(raw) as ReviewNote[]) : []
    } catch { return [] }
  },
  saveAll(list: ReviewNote[]): void {
    if (typeof window === 'undefined') return
    try { localStorage.setItem(REVIEW_KEY, JSON.stringify(list)) } catch { /* 配額滿則略過 */ }
  },
  // 批量加入（依文字去重，已存在則略過），回傳實際新增數量
  addMany(texts: string[], source?: string): number {
    const list = this.getAll()
    const seen = new Set(list.map(n => n.text.trim()))
    const now = Date.now()
    let added = 0
    for (const raw of texts) {
      const text = (raw || '').trim()
      if (!text || text.startsWith('data:image/') || seen.has(text)) continue
      seen.add(text)
      list.push({ id: `${now}-${Math.random().toString(36).slice(2, 8)}`, text, source, createdAt: now, box: 0, due: now, reviewCount: 0, device: detectDevice() })
      added++
    }
    if (added > 0) this.saveAll(list)
    return added
  },
  // 匯入（每條各自帶來源書本資訊），依文字去重
  addImported(items: ImportedNote[]): number {
    const list = this.getAll()
    const seen = new Set(list.map(n => n.text.trim()))
    const now = Date.now()
    let added = 0
    for (const it of items) {
      const text = (it?.text || '').trim()
      if (!text || seen.has(text)) continue
      seen.add(text)
      list.push({ id: `${now}-${Math.random().toString(36).slice(2, 8)}`, text, source: it.source || 'Flomo 匯入', createdAt: now, box: 0, due: now, reviewCount: 0, device: detectDevice(), meta: it.meta })
      added++
    }
    if (added > 0) this.saveAll(list)
    return added
  },
  remove(id: string): void {
    this.saveAll(this.getAll().filter(n => n.id !== id))
  },
  // 標記「記得」：升一格，依新盒子排下次温習
  markKnown(id: string): void {
    const list = this.getAll()
    const n = list.find(x => x.id === id)
    if (!n) return
    n.box = Math.min(BOX_DAYS.length - 1, n.box + 1)
    n.due = Date.now() + BOX_DAYS[n.box] * DAY_MS
    n.reviewCount++
    n.lastReviewed = Date.now()
    n.again = false            // 清走「再重温」標記
    this.saveAll(list)
    this.bumpHeat()
  },
  // 標記「要再温」：歸零，今天再出現
  markAgain(id: string): void {
    const list = this.getAll()
    const n = list.find(x => x.id === id)
    if (!n) return
    n.box = 0
    n.due = Date.now()
    n.reviewCount++
    n.lastReviewed = Date.now()
    this.saveAll(list)
    this.bumpHeat()
  },
  // 「再重温」：今日計進度，但標記返嚟——下次抽卡唔理循環都會再出現
  markAgainLater(id: string): void {
    const list = this.getAll()
    const n = list.find(x => x.id === id)
    if (!n) return
    n.again = true
    n.reviewCount++
    n.lastReviewed = Date.now()
    this.saveAll(list)
    this.bumpHeat()
  },
  // ── 温習熱圖：每日温習張數 ──
  getHeat(): Record<string, number> {
    if (typeof window === 'undefined') return {}
    try { return JSON.parse(localStorage.getItem(REVIEW_HEAT_KEY) || '{}') } catch { return {} }
  },
  bumpHeat(): void {
    if (typeof window === 'undefined') return
    const heat = this.getHeat()
    const today = todayLocal()
    heat[today] = (heat[today] || 0) + 1
    try { localStorage.setItem(REVIEW_HEAT_KEY, JSON.stringify(heat)) } catch { /* ignore */ }
  },
  // 跨裝置合併熱圖：每日取較大值
  mergeHeat(remote: Record<string, number> | undefined | null): void {
    if (!remote || typeof window === 'undefined') return
    const heat = this.getHeat()
    for (const [d, c] of Object.entries(remote)) {
      if (typeof c === 'number' && c > (heat[d] || 0)) heat[d] = c
    }
    try { localStorage.setItem(REVIEW_HEAT_KEY, JSON.stringify(heat)) } catch { /* ignore */ }
  },
  // 今天到期（含逾期）的卡片，依到期時間排序
  dueToday(): ReviewNote[] {
    const end = new Date(); end.setHours(23, 59, 59, 999)
    return this.getAll().filter(n => n.due <= end.getTime()).sort((a, b) => a.due - b.due)
  },
  // ── 每日 session：固定 24 張、退出可續做 ──
  getSession(): DailySession | null {
    if (typeof window === 'undefined') return null
    try { return JSON.parse(localStorage.getItem(REVIEW_SESSION_KEY) || 'null') } catch { return null }
  },
  saveSession(s: DailySession) {
    if (typeof window === 'undefined') return
    try { localStorage.setItem(REVIEW_SESSION_KEY, JSON.stringify(s)) } catch { /* ignore */ }
  },
  // 開始或續做今天嘅 session：回傳剩餘卡片、已完成數、當天總數
  // 每日固定 limit 張（唔累積：尋日冇温完嘅唔會滾落今日）
  resumeOrStartDaily(limit = 24): { queue: ReviewNote[]; done: number; total: number } {
    const today = todayLocal()
    const all = this.getAll()
    const map = new Map(all.map(n => [n.id, n]))
    let s = this.getSession()
    if (!s || s.date !== today) {
      const picked = this.pickDaily(limit)
      s = { date: today, ids: picked.map(n => n.id), done: 0, total: picked.length }
    } else {
      s.ids = s.ids.filter(id => map.has(id))   // 剔走已刪除嘅卡
    }
    this.saveSession(s)
    const queue = s.ids.map(id => map.get(id)).filter((n): n is ReviewNote => !!n)
    return { queue, done: s.done, total: s.total }
  },
  sessionMarkKnown(id: string) {   // 記得了：移出剩餘、完成 +1
    const s = this.getSession(); if (!s) return
    s.ids = s.ids.filter(x => x !== id); s.done += 1; this.saveSession(s)
  },
  sessionMoveBack(id: string) {    // 要再温：移到隊尾，本節稍後再出現
    const s = this.getSession(); if (!s) return
    s.ids = s.ids.filter(x => x !== id).concat(id); this.saveSession(s)
  },
  sessionRemove(id: string) {      // 刪卡：從剩餘移走
    const s = this.getSession(); if (!s) return
    s.ids = s.ids.filter(x => x !== id); this.saveSession(s)
  },
  resetSession() {
    if (typeof window !== 'undefined') localStorage.removeItem(REVIEW_SESSION_KEY)
  },
  // 本輪循環開始時間（0 = 未開始過新循環）
  getCycleStart(): number {
    if (typeof window === 'undefined') return 0
    return Number(localStorage.getItem(REVIEW_CYCLE_KEY) || 0)
  },
  // 判斷一張卡「本輪循環未出現過」：從未温習、上次温習早過循環開始，或有「再重温」標記
  unseenInCycle(n: ReviewNote, cycleStart: number): boolean {
    return !!n.again || !n.lastReviewed || n.lastReviewed < cycleStart
  },
  // 仲有幾多張未温（本輪循環）
  remainingInCycle(): number {
    const cs = this.getCycleStart()
    return this.getAll().filter(n => this.unseenInCycle(n, cs)).length
  },
  // 每日温習抽卡：循環制＋隨機——只喺「本輪未出現過」嘅卡入面隨機抽；
  // 全部出現晒就自動開新一輪。出現過嘅卡唔會再出現（除非撳「再重温」）。
  pickDaily(limit = 24): ReviewNote[] {
    const today = todayLocal()
    const reviewedToday = (n: ReviewNote) => !!n.lastReviewed && new Date(n.lastReviewed).toLocaleDateString('en-CA') === today
    const all = this.getAll().filter(n => !reviewedToday(n))
    let cs = this.getCycleStart()
    let pool = all.filter(n => this.unseenInCycle(n, cs))
    if (pool.length === 0 && all.length > 0) {
      // 本輪全部温習晒 → 開新一輪
      cs = Date.now()
      if (typeof window !== 'undefined') localStorage.setItem(REVIEW_CYCLE_KEY, String(cs))
      pool = all
    }
    // Fisher–Yates 隨機打亂，取前 limit 張
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[pool[i], pool[j]] = [pool[j], pool[i]]
    }
    return pool.slice(0, limit)
  },
  stats(): { total: number; due: number } {
    return { total: this.getAll().length, due: this.dueToday().length }
  },
  // 一鍵清理：移除雜項卡（純時間戳／純 metadata），回傳移除數量
  cleanupJunk(): number {
    const all = this.getAll()
    const kept = all.filter(n => !isJunkNoteText(n.text))
    const removed = all.length - kept.length
    if (removed > 0) this.saveAll(kept)
    return removed
  },
  // 跨裝置合併：以「文字」為鍵去重；同一句保留複習進度較深（box/次數較高）者
  merge(remote: ReviewNote[]): void {
    if (!Array.isArray(remote)) return
    const byText = new Map<string, ReviewNote>()
    for (const n of this.getAll()) byText.set(n.text.trim(), n)
    for (const r of remote) {
      const key = (r?.text || '').trim()
      if (!key) continue
      const l = byText.get(key)
      if (!l) { byText.set(key, r); continue }
      const rDeeper = (r.box ?? 0) > (l.box ?? 0) || ((r.box ?? 0) === (l.box ?? 0) && (r.reviewCount ?? 0) > (l.reviewCount ?? 0))
      byText.set(key, rDeeper ? r : l)
    }
    this.saveAll([...byText.values()])
  },
}

export interface ImportedNote { text: string; source?: string; meta?: string }

// 解析 Flomo 匯出檔（.txt / .md / .csv / .html）→ 一條條「筆記正文 + 來源」。
// Flomo 每則 memo 結構：時間戳行 → 📖標籤/📅日期等 metadata → 正文 →（📚來源/📂章節/📅時間/#標籤）。
// 做法：以「帶時間的時間戳行」分割每則 memo，剔走 metadata 只保留正文，並抽出「來源」書本資訊。
export function parseFlomoExport(raw: string, isHtml: boolean): ImportedNote[] {
  let text = raw
  if (isHtml) {
    text = raw
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  }
  const lines = text.split(/\r?\n/)

  // 時間戳分界行：YYYY-MM-DD HH:MM(:SS)（可帶「| API」等來源），必須含時間，避免誤切內容中的純日期
  const isTimestamp = (l: string) =>
    /^\s*\d{4}[-/]\d{2}[-/]\d{2}\s+\d{1,2}:\d{2}(:\d{2})?\s*([|｜].*)?$/.test(l)
  // metadata / 雜項行：emoji 開頭、來源／章節／時間欄、純標籤行
  const isMeta = (l: string) => {
    const t = l.trim()
    if (!t) return false
    if (/^[📖📕📗📘📙📚📂📁📍📅🗓🔖🏷📎🔗⏰🕐]/u.test(t)) return true
    if (/^(來源|来源|章節|章节|時間|时间|標籤|标签|出處|出处|標題|标题|作者)\s*[:：]/.test(t)) return true
    if (/^#\S/.test(t) && t.split(/\s+/).every(w => w.startsWith('#'))) return true
    return false
  }

  // 依時間戳切成一組組
  const groups: string[][] = []
  let cur: string[] = []
  let sawTs = false
  for (const l of lines) {
    if (isTimestamp(l)) { if (cur.length) groups.push(cur); cur = []; sawTs = true; continue }
    cur.push(l)
  }
  if (cur.length) groups.push(cur)

  // 冇時間戳格式 → 退回以空行分塊
  const rawGroups = sawTs ? groups : text.split(/\n\s*\n/).map(b => b.split(/\r?\n/))

  const notes: ImportedNote[] = []
  for (const g of rawGroups) {
    const contentLines: string[] = []
    const metaLines: string[] = []
    let source: string | undefined
    for (const l of g) {
      const t = l.trim()
      if (!t) continue
      if (isMeta(l)) {
        metaLines.push(t)   // 完整保留來源／章節／時間／標籤等資訊
        const m = t.match(/(?:來源|来源|出處|出处)\s*[:：]\s*(.+)$/)
        if (m && !source) source = m[1].trim()
        continue
      }
      contentLines.push(t)
    }
    const content = contentLines.join('\n').trim()
    const meta = metaLines.join('\n').trim()
    if (content.replace(/\s/g, '').length >= 2) notes.push({ text: content, source, meta: meta || undefined })
  }
  return notes
}

// RSS 訂閱來源的格式：名稱 + RSS 網址
export interface FeedSource {
  id: string       // 唯一 ID，用 Date.now() 產生
  name: string     // 用戶自訂的顯示名稱
  url: string      // RSS 網址（支援任何 RSS 2.0 / Atom）
}

// RSS 訂閱的 localStorage 鍵名
const FEED_STORAGE_KEY = 'reading-feeds'
const FEED_SEEDED_KEY = 'reading-feeds-seeded-v1'

// 內建訂閱：首次使用自動加入；用家刪除後唔會再加返
const BUILTIN_FEEDS: FeedSource[] = [
  {
    id: 'builtin-hecaitou',
    name: '槽邊往事（和菜頭）',
    url: 'https://www.hecaitou.com/feeds/posts/default?alt=rss&max-results=25',
  },
]

// 專欄文章已讀記錄（key = `${bookId}:${chapterStartIndex}`）
const COLUMN_READ_KEY = 'reading-column-read'
export const columnReadStorage = {
  getAll(): string[] {
    if (typeof window === 'undefined') return []
    try { const raw = localStorage.getItem(COLUMN_READ_KEY); return raw ? JSON.parse(raw) : [] } catch { return [] }
  },
  isRead(key: string): boolean {
    return this.getAll().includes(key)
  },
  markRead(key: string): void {
    if (typeof window === 'undefined') return
    try {
      const all = this.getAll()
      if (!all.includes(key)) { all.push(key); localStorage.setItem(COLUMN_READ_KEY, JSON.stringify(all)) }
    } catch { /* ignore */ }
  },
  // 合併另一部機嘅已讀記錄，回傳有冇改動
  merge(keys: string[]): boolean {
    if (typeof window === 'undefined' || !Array.isArray(keys) || !keys.length) return false
    try {
      const all = this.getAll()
      let changed = false
      for (const k of keys) if (typeof k === 'string' && !all.includes(k)) { all.push(k); changed = true }
      if (changed) localStorage.setItem(COLUMN_READ_KEY, JSON.stringify(all))
      return changed
    } catch { return false }
  },
}

export const feedStorage = {
  // 取得所有訂閱來源
  getFeeds(): FeedSource[] {
    if (typeof window === 'undefined') return []
    try {
      const data = localStorage.getItem(FEED_STORAGE_KEY)
      const parsed = data ? JSON.parse(data) : []
      let feeds: FeedSource[] = Array.isArray(parsed) ? parsed : []
      // 一次性預載：舊有用戶都會見到內建訂閱
      if (!localStorage.getItem(FEED_SEEDED_KEY)) {
        if (!feeds.some(f => f.url.includes('hecaitou.com'))) feeds = [...feeds, ...BUILTIN_FEEDS]
        localStorage.setItem(FEED_STORAGE_KEY, JSON.stringify(feeds))
        localStorage.setItem(FEED_SEEDED_KEY, '1')
      }
      return feeds
    } catch { return [] }
  },

  // 新增一個訂閱來源
  addFeed(feed: FeedSource): void {
    if (typeof window === 'undefined') return
    const feeds = feedStorage.getFeeds()
    feeds.push(feed)
    localStorage.setItem(FEED_STORAGE_KEY, JSON.stringify(feeds))
  },

  // 刪除一個訂閱來源（by id）
  removeFeed(id: string): void {
    if (typeof window === 'undefined') return
    const feeds = feedStorage.getFeeds().filter(f => f.id !== id)
    localStorage.setItem(FEED_STORAGE_KEY, JSON.stringify(feeds))
  },

  // 更新某個訂閱來源的 URL
  updateFeedUrl(id: string, newUrl: string): void {
    if (typeof window === 'undefined') return
    const feeds = feedStorage.getFeeds().map(f => f.id === id ? { ...f, url: newUrl } : f)
    localStorage.setItem(FEED_STORAGE_KEY, JSON.stringify(feeds))
  }
}

// 完書記錄：哪天讀完了哪本書（自動記錄 + 手動補記 + 雲端合併）
const COMPLETIONS_STORAGE_KEY = 'reading-completions'

export interface BookCompletion {
  id?: string
  date: string        // "2026-11-22"
  bookTitle: string
  bookId: string
  note?: string       // 一句話心得／留念
  favorite?: boolean  // ✦ 值得重讀
}

function completionKey(c: BookCompletion): string {
  return c.id || `${c.date}::${c.bookTitle.trim()}`
}

// 非書本項目（每日温習、每日外刊、RSS 訂閱文章、專欄文章等）唔計入「完書誌」
function isExcludedCompletion(bookId?: string, bookTitle?: string): boolean {
  const id = (bookId || '').trim()
  if (id === 'daily-review' || id === 'external-reading' || id.startsWith('article-')) return true
  const t = (bookTitle || '').trim()
  if (!t) return false
  if (t === '每日温習' || t === '每日溫習' || t === '每日外刊') return true
  if (/^(得到[頭头][條条]|槽[邊边]往事)/.test(t)) return true
  return false
}

export const completionStorage = {
  getAll(): BookCompletion[] {
    if (typeof window === 'undefined') return []
    try {
      const data = localStorage.getItem(COMPLETIONS_STORAGE_KEY)
      const parsed: BookCompletion[] = data ? JSON.parse(data) : []
      return Array.isArray(parsed)
        ? parsed
            .filter(c => c && !isExcludedCompletion(c.bookId, c.bookTitle))
            .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
        : []
    } catch { return [] }
  },

  saveAll(list: BookCompletion[]): void {
    if (typeof window === 'undefined') return
    try {
      const sorted = [...list]
        .filter(c => c && !isExcludedCompletion(c.bookId, c.bookTitle))
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      localStorage.setItem(COMPLETIONS_STORAGE_KEY, JSON.stringify(sorted))
      window.dispatchEvent(new Event('msw-local-change'))
    } catch (e) {
      console.error('[completionStorage] saveAll failed:', e)
    }
  },

  record(bookTitle: string, bookId: string): void {
    if (typeof window === 'undefined') return
    if (isExcludedCompletion(bookId, bookTitle)) return
    try {
      const all = completionStorage.getAll()
      const today = new Date().toLocaleDateString('en-CA')
      // 同一本書同一天只記一次
      const alreadyRecorded = all.some(c => c.date === today && (c.bookId === bookId || c.bookTitle.trim() === bookTitle.trim()))
      if (alreadyRecorded) return
      all.unshift({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        date: today,
        bookTitle: bookTitle.trim(),
        bookId,
      })
      completionStorage.saveAll(all)
    } catch (e) {
      console.error('[completionStorage] record failed:', e)
    }
  },

  add(entry: Omit<BookCompletion, 'id'>): BookCompletion {
    const all = completionStorage.getAll()
    const item: BookCompletion = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      bookTitle: entry.bookTitle.trim(),
      note: entry.note?.trim() || undefined,
    }
    all.unshift(item)
    completionStorage.saveAll(all)
    return item
  },

  update(key: string, patch: Partial<Omit<BookCompletion, 'id'>>): void {
    const all = completionStorage.getAll()
    const next = all.map(c => {
      if (completionKey(c) !== key) return c
      return {
        ...c,
        id: c.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        ...patch,
        bookTitle: (patch.bookTitle ?? c.bookTitle).trim(),
        note: patch.note !== undefined ? (patch.note.trim() || undefined) : c.note,
      }
    })
    completionStorage.saveAll(next)
  },

  remove(key: string): void {
    const all = completionStorage.getAll()
    completionStorage.saveAll(all.filter(c => completionKey(c) !== key))
  },

  merge(remote: BookCompletion[]): boolean {
    if (!Array.isArray(remote) || remote.length === 0) return false
    const local = completionStorage.getAll()
    const map = new Map<string, BookCompletion>()
    for (const c of local) map.set(`${c.date}::${c.bookTitle.trim()}`, c)
    let changed = false
    for (const r of remote) {
      if (!r?.date || !r?.bookTitle || isExcludedCompletion(r.bookId, r.bookTitle)) continue
      const k = `${r.date}::${r.bookTitle.trim()}`
      const existing = map.get(k)
      if (!existing) {
        map.set(k, r)
        changed = true
      } else if ((!existing.note && r.note) || (!existing.favorite && r.favorite)) {
        map.set(k, { ...existing, note: existing.note || r.note, favorite: existing.favorite || r.favorite })
        changed = true
      }
    }
    if (changed) completionStorage.saveAll([...map.values()])
    return changed
  },

  // 取得某天有沒有完書（回傳書名清單）
  getCompletionsForDate(date: string): BookCompletion[] {
    return completionStorage.getAll().filter(c => c.date === date)
  }
}

// 每日閱讀記錄的 localStorage 鍵名
const HISTORY_STORAGE_KEY = 'reading-history'

// 每日閱讀記錄的格式：日期字串 → 當天讀了幾句
// 例如 { "2026-03-28": 45, "2026-03-29": 23 }
export type ReadingHistory = Record<string, number>

export const historyStorage = {
  // 取得全部閱讀記錄
  getHistory(): ReadingHistory {
    if (typeof window === 'undefined') return {}
    try {
      const data = localStorage.getItem(HISTORY_STORAGE_KEY)
      return data ? JSON.parse(data) : {}
    } catch {
      return {}
    }
  },

  // 記錄今天又讀了幾句（累計加上去）
  recordRead(count: number): void {
    if (typeof window === 'undefined') return
    try {
      const history = historyStorage.getHistory()
      // 用當地時間的日期字串作為 key，例如 "2026-03-28"
      const today = new Date().toLocaleDateString('en-CA')
      history[today] = (history[today] ?? 0) + count
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history))
    } catch (e) {
      console.error('[historyStorage] recordRead failed:', e)
    }
  },

  // 取得最近 N 天的資料（含沒有閱讀的日子，補 0）
  getLast30Days(): { date: string; count: number }[] {
    const history = historyStorage.getHistory()
    const result: { date: string; count: number }[] = []
    for (let i = 29; i >= 0; i--) {
      const d = new Date()
      d.setDate(d.getDate() - i)
      const key = d.toLocaleDateString('en-CA')
      result.push({ date: key, count: history[key] ?? 0 })
    }
    return result
  },

  // 取得最近 364 天（52 週）的資料，從最舊到最新，補齊週數為 52 的整數倍
  getLast364Days(): { date: string; count: number }[] {
    const history = historyStorage.getHistory()
    const result: { date: string; count: number }[] = []
    for (let i = 363; i >= 0; i--) {
      const d = new Date()
      d.setDate(d.getDate() - i)
      const key = d.toLocaleDateString('en-CA')
      result.push({ date: key, count: history[key] ?? 0 })
    }
    return result
  }
}

// ── 每本書閱讀日記錄（邊一日有睇過呢本書，睇咗幾句）──
// 格式：{ [bookId]: { "YYYY-MM-DD": 句數 } }
const BOOK_READ_DAYS_KEY = 'book-reading-days'
export type BookReadDays = Record<string, Record<string, number>>

export const bookReadingStorage = {
  getAll(): BookReadDays {
    if (typeof window === 'undefined') return {}
    try { return JSON.parse(localStorage.getItem(BOOK_READ_DAYS_KEY) || '{}') } catch { return {} }
  },
  saveAll(map: BookReadDays): void {
    if (typeof window === 'undefined') return
    try { localStorage.setItem(BOOK_READ_DAYS_KEY, JSON.stringify(map)) } catch { /* 配額滿略過 */ }
  },
  // 記錄今日又睇咗某本書幾句（累加）
  recordRead(bookId: string, count: number): void {
    if (!bookId) return
    const map = this.getAll()
    const today = new Date().toLocaleDateString('en-CA')
    const days = map[bookId] || (map[bookId] = {})
    days[today] = (days[today] || 0) + count
    this.saveAll(map)
  },
  // 某本書每日句數 { date: count }＝本機＋其他裝置（各自計，加埋）
  getBookDays(bookId: string): Record<string, number> {
    const own = { ...(this.getAll()[bookId] || {}) }
    const since = this.since()
    for (const map of Object.values(this.getRemote())) {
      const days = map?.[bookId]
      if (!days) continue
      for (const [d, c] of Object.entries(days)) if (d >= since && typeof c === 'number') own[d] = (own[d] || 0) + c
    }
    return own
  },
  // ── 多裝置：每部機各自記錄，顯示時加埋（以前「取較大值」會令兩部機讀嘅唔夠數）──
  deviceId(): string {
    if (typeof window === 'undefined') return 'server'
    let id = localStorage.getItem('msw-device-id')
    if (!id) { id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); try { localStorage.setItem('msw-device-id', id) } catch { /* ignore */ } }
    return id
  },
  since(): string {
    if (typeof window === 'undefined') return '9999'
    let d = localStorage.getItem('book-reading-days-since')
    if (!d) { d = new Date().toLocaleDateString('en-CA'); try { localStorage.setItem('book-reading-days-since', d) } catch { /* ignore */ } }
    return d
  },
  getRemote(): Record<string, BookReadDays> {
    if (typeof window === 'undefined') return {}
    try { return JSON.parse(localStorage.getItem('book-reading-days-remote') || '{}') } catch { return {} }
  },
  // 同步用：所有裝置（本機＋已知其他機）
  getByDevice(): Record<string, BookReadDays> {
    return { ...this.getRemote(), [this.deviceId()]: this.getAll() }
  },
  mergeByDevice(remote: Record<string, BookReadDays> | undefined | null): void {
    if (!remote) return
    const me = this.deviceId()
    const store = this.getRemote()
    for (const [dev, map] of Object.entries(remote)) {
      if (dev === me || !map) continue
      const cur = store[dev] || (store[dev] = {})
      for (const [bid, days] of Object.entries(map)) {
        const local = cur[bid] || (cur[bid] = {})
        for (const [d, c] of Object.entries(days || {})) if (typeof c === 'number' && c > (local[d] || 0)) local[d] = c
      }
    }
    try { localStorage.setItem('book-reading-days-remote', JSON.stringify(store)) } catch { /* ignore */ }
  },
  // 某本書統計：總天數、連續天數（去到今日／尋日為止）
  getStats(bookId: string): { totalDays: number; streak: number; firstDate?: string } {
    const days = this.getBookDays(bookId)
    const dates = Object.keys(days).filter(d => (days[d] || 0) > 0).sort()
    const totalDays = dates.length
    // 連續天數：由今日往前數，容許今日未讀（由尋日起計）
    const set = new Set(dates)
    let streak = 0
    const d = new Date()
    if (!set.has(d.toLocaleDateString('en-CA'))) d.setDate(d.getDate() - 1)  // 今日未讀就由尋日起
    while (set.has(d.toLocaleDateString('en-CA'))) { streak++; d.setDate(d.getDate() - 1) }
    return { totalDays, streak, firstDate: dates[0] }
  },
  // 跨裝置合併：每日取較大值
  merge(remote: BookReadDays | undefined | null): void {
    if (!remote) return
    const map = this.getAll()
    for (const [bid, days] of Object.entries(remote)) {
      const local = map[bid] || (map[bid] = {})
      for (const [d, c] of Object.entries(days)) {
        if (typeof c === 'number' && c > (local[d] || 0)) local[d] = c
      }
    }
    this.saveAll(map)
  },
}

// ── 閱讀速度記錄 ──
export interface SpeedRecord {
  date: string      // 'YYYY-MM-DD'
  speed: number     // sentences per minute（四捨五入至整數）
  sentences: number // 本次 session 讀了幾句
  duration: number  // 本次 session 持續幾分鐘
}

const SPEED_STORAGE_KEY = 'reading-speed-history'

export const speedStorage = {
  getAll(): SpeedRecord[] {
    if (typeof window === 'undefined') return []
    try {
      const raw = localStorage.getItem(SPEED_STORAGE_KEY)
      return raw ? JSON.parse(raw) : []
    } catch { return [] }
  },

  // 記錄一次 session 的速度（sentences ≥ 5 且 duration ≥ 0.5 分鐘才記錄）
  record(sentences: number, durationMs: number): void {
    if (typeof window === 'undefined') return
    const durationMin = durationMs / 60000
    if (sentences < 5 || durationMin < 0.5) return
    try {
      const all = speedStorage.getAll()
      const speed = Math.round(sentences / durationMin)
      const date = new Date().toLocaleDateString('en-CA')
      all.push({ date, speed, sentences, duration: Math.round(durationMin * 10) / 10 })
      // 最多保留 200 筆
      if (all.length > 200) all.splice(0, all.length - 200)
      localStorage.setItem(SPEED_STORAGE_KEY, JSON.stringify(all))
    } catch (e) {
      console.error('[speedStorage] record failed:', e)
    }
  },

  // 取最近 30 筆 session（最舊→最新）
  getLast30(): SpeedRecord[] {
    return speedStorage.getAll().slice(-30)
  }
}

// 🎯 每本書每日目標（句）：完成咗會喺封面顯示「今日達標」
const DAILY_BOOK_GOAL_KEY = 'daily-book-goal'
export const dailyGoalStorage = {
  get(): number {
    if (typeof window === 'undefined') return 404
    const n = parseInt(localStorage.getItem(DAILY_BOOK_GOAL_KEY) || '')
    return Number.isFinite(n) && n > 0 ? n : 404
  },
  set(n: number): void {
    if (typeof window === 'undefined') return
    try { localStorage.setItem(DAILY_BOOK_GOAL_KEY, String(Math.max(1, Math.round(n)))) } catch { /* ignore */ }
  },
  // 某本書今日讀咗幾句
  todayRead(bookId: string): number {
    const today = new Date().toLocaleDateString('en-CA')
    return bookReadingStorage.getBookDays(bookId)[today] || 0
  },
}
