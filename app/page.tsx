// 【首頁】
// 這個文件負責：你進入網站後看到的書架頁面。
// 你可以在這裡：
//   - 看到所有已上傳的書（封面、書名、進度、日期）
//   - 上傳新書（TXT / EPUB / PDF），書名會自動清理掉括號裡的網站名等雜訊
//   - 點書 → 設定今日目標 → 開始閱讀
//   - 更換書籍封面圖片或顏色、刪除書籍
//   - 雲端同步：把書備份到雲端或從雲端下載到其他裝置

'use client'

import { dailyGoalStorage, columnReadStorage } from './utils/storage'
import { getGeneratedCover } from './utils/coverArt'
import { PARA_SEP } from './utils/epubParser'
import { useState, useEffect, useRef } from 'react'
import { BookOpen, Trash2, Plus, Loader2, ImagePlus, FilePlus, KeyRound, X, LayoutGrid, ChevronDown, Phone, Library, Mic, Music, Download, Pencil, Link2, MoreHorizontal } from 'lucide-react'
import Reader from './components/Reader'
import GoalModal from './components/GoalModal'
import CloudSync from './components/CloudSync'
import ReadingTrend from './components/ReadingTrend'
import ReadingHeatmap from './components/ReadingHeatmap'
import ReviewHeatmap from './components/ReviewHeatmap'
import CompletionLog from './components/CompletionLog'
import BookCalendar from './components/BookCalendar'
import SpeedChart from './components/SpeedChart'
import FeedPanel from './components/FeedPanel'
import ColumnBookView from './components/ColumnBookView'
import GamifyBar from './components/GamifyBar'
import SpiritStudy from './components/SpiritStudy'
import VocabPractice from './components/VocabPractice'
import SearchPanel from './components/SearchPanel'
import { generateBookId, BookData, reviewStorage, isAudioBook } from './utils/storage'
import { getAllBooksFromIDB, saveBookToIDB, deleteBookFromIDB, getBookFromIDB } from './utils/bookDB'
import { installAutoSync, markBookDeleted, scheduleSync, syncNow, waitForSync } from './utils/autoSync'
import { parseEpubClientSide } from './utils/epubParser'
import { addTrack, addYouTubeTrack, listTracks, deleteTrack, MusicTrack } from './utils/musicDB'
import CharacterGraph from './components/CharacterGraph'
import NotesPanel from './components/NotesPanel'
import RemittanceCenter from './components/RemittanceCenter'
import { EXTERNAL_BOOK_ID, syncPublishedReadings, addRecentReading, rewriteRecentReading } from './utils/externalReading'
import { dailyFolderContents, dailyReadingResumeIndex, loadDailyManifest, readingDate, readingDateAhead, type DailyReadingMeta } from './utils/dailyReading'
import { openReviewBook } from './utils/reviewBook'
import { deleteBookAudio } from './utils/bookAudioDB'
import { deleteBookPdf } from './utils/bookAttachDB'
import { FolderOpen, Newspaper } from 'lucide-react'

// ── Vision OCR 設定型別 ──
interface VisionOcrConfig {
  provider: 'mistral' | 'openai'
  apiKey: string
}

// ── 單頁 Vision OCR：把 canvas 圖片傳給 AI 模型，回傳識別文字 ──
async function processPageWithVisionOCR(
  canvas: HTMLCanvasElement,
  config: VisionOcrConfig
): Promise<string> {
  // 轉成 JPEG base64（壓縮比 PNG 小，節省 token）
  const base64 = canvas.toDataURL('image/jpeg', 0.92).split(',')[1]
  const prompt = '請直接輸出這張圖片中的所有文字，保持原有段落與換行格式，不要添加任何解釋、標題或標記。'

  if (config.provider === 'mistral') {
    const res = await fetch('https://api.mistral.ai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: 'pixtral-large-latest',
        messages: [{ role: 'user', content: [
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } },
          { type: 'text', text: prompt }
        ]}],
        max_tokens: 4096,
      })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(`Mistral API 錯誤: ${data?.message ?? res.status}`)
    return data.choices?.[0]?.message?.content ?? ''
  } else {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: 'gpt-4o',
        messages: [{ role: 'user', content: [
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}`, detail: 'high' } },
          { type: 'text', text: prompt }
        ]}],
        max_tokens: 4096,
      })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(`OpenAI API 錯誤: ${data?.error?.message ?? res.status}`)
    return data.choices?.[0]?.message?.content ?? ''
  }
}

// ── 客戶端句子切割（與 server splitIntoSentences 保持一致）──
function splitSentencesClient(text: string): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim()
  const sentenceRegex = /[^.!?。！？;；,，:：]+[.!?。！？;；,，:：]+/g
  const sentences = cleaned.match(sentenceRegex) || []
  if (sentences.length === 0 && cleaned.length > 0) return [cleaned]
  // 過濾空句與只含空白/零寬字元的句子，避免閱讀時出現空白頁
  return sentences.map(s => s.trim()).filter(s => s.replace(/[\s　 ​‌‍﻿]/g, '').length > 0)
}

// ── 瀏覽器端 PDF 處理：先提取文字，失敗則用 Vision OCR 或 Tesseract ──
async function processPdfClientSide(
  file: File,
  onProgress: (msg: string) => void,
  visionOcr?: VisionOcrConfig
): Promise<string[]> {
  onProgress('正在載入 PDF...')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfjsLib = await import('pdfjs-dist') as any
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`

  const arrayBuffer = await file.arrayBuffer()
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise
  const totalPages: number = pdf.numPages

  onProgress(`正在提取文字（共 ${totalPages} 頁）...`)

  // 第一步：嘗試直接提取文字（文字型 PDF，秒完成）
  let fullText = ''
  for (let i = 1; i <= totalPages; i++) {
    const page = await pdf.getPage(i)
    const content = await page.getTextContent()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    fullText += content.items.map((item: any) => item.str ?? '').join(' ')
  }
  if (fullText.trim().length > 50) {
    onProgress('')
    return splitSentencesClient(fullText)
  }

  // 第二步：掃描圖片型 PDF，逐頁渲染為圖片
  const renderPage = async (pageNum: number): Promise<HTMLCanvasElement> => {
    const page = await pdf.getPage(pageNum)
    const viewport = page.getViewport({ scale: 2.0 })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise
    return canvas
  }

  const allSentences: string[] = []

  if (visionOcr?.apiKey) {
    // ── 路徑 A：Vision OCR（Mistral / OpenAI）準確率高 ──
    const providerName = visionOcr.provider === 'mistral' ? 'Mistral Pixtral' : 'GPT-4o'
    onProgress(`準備使用 ${providerName} 進行高精度 OCR...`)
    for (let i = 1; i <= totalPages; i++) {
      onProgress(`${providerName} OCR 識別中... ${i} / ${totalPages} 頁`)
      const canvas = await renderPage(i)
      // 自動重試：遇到 rate limit 最多等待 3 次（30s → 60s → 120s）
      let text = ''
      const delays = [30000, 60000, 120000]
      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          text = await processPageWithVisionOCR(canvas, visionOcr)
          break
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          const isRateLimit = msg.toLowerCase().includes('rate') || msg.includes('429')
          if (isRateLimit && attempt < delays.length) {
            const wait = delays[attempt]
            onProgress(`Rate limit，等待 ${wait / 1000} 秒後重試... (第 ${attempt + 1} 次)`)
            await new Promise(r => setTimeout(r, wait))
          } else {
            throw err
          }
        }
      }
      if (text.trim()) allSentences.push(...splitSentencesClient(text))
      // 每頁之間固定等待 22 秒（Mistral 免費層約 2-3 RPM）
      if (i < totalPages) {
        for (let s = 22; s > 0; s--) {
          onProgress(`${providerName} OCR 識別中... ${i} / ${totalPages} 頁完成，等待 ${s} 秒...`)
          await new Promise(r => setTimeout(r, 1000))
        }
      }
    }
  } else {
    // ── 路徑 B：Tesseract.js 備選（免 API key，準確率較低）──
    onProgress('正在載入中文 OCR 模型（首次需下載約 20MB）...')
    const { createWorker } = await import('tesseract.js')
    const worker = await createWorker(['chi_sim', 'chi_tra'], 1, {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      logger: (m: any) => {
        if (m.status === 'loading tesseract core') onProgress('載入 OCR 引擎...')
        if (m.status === 'loading language traineddata') onProgress('載入中文語言模型...')
      }
    })
    for (let i = 1; i <= totalPages; i++) {
      onProgress(`OCR 識別中... ${i} / ${totalPages} 頁（提示：設定 AI 視覺 API 可大幅提升準確率）`)
      const canvas = await renderPage(i)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: { text } } = await (worker as any).recognize(canvas)
      if (text.trim()) allSentences.push(...splitSentencesClient(text))
    }
    await worker.terminate()
  }

  onProgress('')
  return allSentences
}

function getBookStyle(title: string): string {
  const gradients = [
    'linear-gradient(160deg,#1a1a2e,#16213e)',
    'linear-gradient(160deg,#134e4a,#065f46)',
    'linear-gradient(160deg,#4a1d96,#6d28d9)',
    'linear-gradient(160deg,#7f1d1d,#b91c1c)',
    'linear-gradient(160deg,#78350f,#b45309)',
    'linear-gradient(160deg,#1e3a5f,#1d4ed8)',
    'linear-gradient(160deg,#831843,#be185d)',
    'linear-gradient(160deg,#1f2937,#374151)',
    'linear-gradient(160deg,#14532d,#166534)',
    'linear-gradient(160deg,#7c2d12,#c2410c)',
    'linear-gradient(160deg,#312e81,#4338ca)',
    'linear-gradient(160deg,#0c4a6e,#0369a1)',
  ]
  let hash = 0
  for (let i = 0; i < title.length; i++) {
    hash = title.charCodeAt(i) + ((hash << 5) - hash)
  }
  return gradients[Math.abs(hash) % gradients.length]
}

export default function Home() {
  const [sentences, setSentences] = useState<string[]>([])
  const [bookTitle, setBookTitle] = useState<string>('')
  const [bookId, setBookId] = useState<string>('')
  const [currentIndex, setCurrentIndex] = useState<number>(0)
  const [activeChapters, setActiveChapters] = useState<import('./utils/storage').ChapterMark[] | undefined>(undefined)
  const [tracks, setTracks] = useState<MusicTrack[]>([])
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null)
  const [showMusicList, setShowMusicList] = useState(false)
  const [showTools, setShowTools] = useState(false)           // 頂部「工具」選單
  const [homeTab, setHomeTab] = useState<'shelf' | 'today' | 'records' | 'remittance'>('shelf')  // 首頁分頁：書架／今日／紀錄／匯款中心
  const [openBookMenuId, setOpenBookMenuId] = useState<string | null>(null)       // 書封「···」選單
  const [statsTab, setStatsTab] = useState<'trend' | 'heat' | 'speed'>('trend')  // 統計分頁
  const [isSavingMusic, setIsSavingMusic] = useState(false)
  const musicInputRef = useRef<HTMLInputElement>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [savedBooks, setSavedBooks] = useState<BookData[]>([])
  const [showGoalModal, setShowGoalModal] = useState(false)
  // 🎯 每本書每日目標
  const [dailyGoal, setDailyGoal] = useState(404)
  const [editingGoal, setEditingGoal] = useState(false)
  const [goalInput, setGoalInput] = useState('')
  useEffect(() => { setDailyGoal(dailyGoalStorage.get()) }, [])
  const [readingGoal, setReadingGoal] = useState<number>(0)
  const [pendingBook, setPendingBook] = useState<{
    sentences: string[]
    title: string
    id: string
    index: number
    chapters?: import('./utils/storage').ChapterMark[]
    /** 由專欄文章列表入嚟：確認目標後要還原專欄狀態 */
    isColumn?: boolean
    columnBook?: BookData
    columnBase?: number
    columnKey?: string
  } | null>(null)
  const [uploadError, setUploadError] = useState<string>('')
  const [readingArticleLink, setReadingArticleLink] = useState<string>('')
  // 專欄書（例如得到頭条）：撳書先入文章列表頁
  const [columnBook, setColumnBook] = useState<BookData | null>(null)
  const readingFromColumnRef = useRef<BookData | null>(null)
  const columnArticleKeyRef = useRef<string | null>(null)
  const [columnReadOffset, setColumnReadOffset] = useState(0)
  // 目前閱讀器係咪得到專欄文章（用嚟決定出唔出已讀印章）
  const [readerIsDedaoColumn, setReaderIsDedaoColumn] = useState(false)
  // 控制是否顯示每日練習畫面
  const [showVocab, setShowVocab] = useState(false)
  // 追加內容：記錄哪本書正在處理中
  const [appendingBookId, setAppendingBookId] = useState<string | null>(null)
  // 人物關係圖
  const [graphBook, setGraphBook] = useState<BookData | null>(null)
  // 單本書閱讀日曆
  const [calendarBook, setCalendarBook] = useState<{ id: string; title: string } | null>(null)
  // 🎧 錄音文件夾
  const [openFolder, setOpenFolder] = useState<'audio' | 'daily' | null>(null)
  const audioBooks = savedBooks.filter(isAudioBook)
  const [dailyEntries, setDailyEntries] = useState<DailyReadingMeta[]>([])
  const addingRecent = useRef(false)
  const [recentBusy, setRecentBusy] = useState(false)
  const [recentMessage, setRecentMessage] = useState('')
  const [recentError, setRecentError] = useState(false)
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'error'>('loading')
  const externalBook = savedBooks.find(book => book.id === EXTERNAL_BOOK_ID)
  const dailyRows = dailyFolderContents(dailyEntries, externalBook)
  const shelfBooks = savedBooks.filter(b => !isAudioBook(b))
  // 每日温習
  const [showReview, setShowReview] = useState(false)
  const [reviewDue, setReviewDue] = useState(0)
  const [completionTick, setCompletionTick] = useState(0)
  // 首頁快速加筆記
  const [quickNote, setQuickNote] = useState('')
  const [quickNoteMsg, setQuickNoteMsg] = useState('')
  const handleQuickAddNote = () => {
    const text = quickNote.trim()
    if (!text) return
    const added = reviewStorage.addMany([text], '手動筆記')
    setQuickNote('')
    setReviewDue(reviewStorage.stats().due)
    if (added > 0) scheduleSync(1000)
    setQuickNoteMsg(added > 0 ? '已加入筆記 📝' : '呢條筆記已存在')
    setTimeout(() => setQuickNoteMsg(''), 2000)
  }
  const handleQuickPasteNote = async () => {
    try {
      const clip = (await navigator.clipboard.readText()).trim()
      if (!clip) { setQuickNoteMsg('剪貼簿暫時冇文字'); setTimeout(() => setQuickNoteMsg(''), 2000); return }
      const added = reviewStorage.addMany([clip], 'Gemini 對話')
      setReviewDue(reviewStorage.stats().due)
      if (added > 0) scheduleSync(1000)
      setQuickNoteMsg(added > 0 ? '已從剪貼簿加入筆記 📝' : '呢條筆記已存在')
      setTimeout(() => setQuickNoteMsg(''), 2500)
    } catch {
      setQuickNoteMsg('未授權讀取剪貼簿，請直接貼入下面輸入框')
      setTimeout(() => setQuickNoteMsg(''), 2500)
    }
  }
  // 每日外刊
  const [extStatus, setExtStatus] = useState<'idle' | 'loading'>('idle')
  const extDoneToday = dailyEntries.some(article => article.date === readingDate())
  const [catalogRefresh, setCatalogRefresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setCatalogState('loading')
    loadDailyManifest(controller.signal).then(manifest => {
      if (controller.signal.aborted) return
      const today = readingDateAhead(1)
      setDailyEntries(manifest.articles.filter(article => article.date <= today))
      setCatalogState('ready')
    }).catch(() => { if (!controller.signal.aborted) setCatalogState('error') })
    return () => controller.abort()
  }, [catalogRefresh, openFolder])
  // OCR 進度提示文字
  const [ocrProgress, setOcrProgress] = useState<string>('')
  // Vision OCR 設定
  const [showVisionSettings, setShowVisionSettings] = useState(false)
  const [visionProvider, setVisionProvider] = useState<'mistral' | 'openai'>(() =>
    typeof window !== 'undefined' ? (localStorage.getItem('vision-ocr-provider') as 'mistral' | 'openai' || 'mistral') : 'mistral'
  )
  const [visionApiKey, setVisionApiKey] = useState<string>(() =>
    typeof window !== 'undefined' ? (localStorage.getItem('vision-ocr-key') || '') : ''
  )
  const [visionKeyInput, setVisionKeyInput] = useState('')
  // 人物關係分析：DeepSeek API key（與 OCR 分開，DeepSeek 文字模型不支援圖片）
  const [deepseekKey, setDeepseekKey] = useState<string>(() =>
    typeof window !== 'undefined' ? (localStorage.getItem('deepseek-api-key') || '') : ''
  )
  const [deepseekKeyInput, setDeepseekKeyInput] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    getAllBooksFromIDB().then(books => {
      setSavedBooks(books)
      // ?open=<書本 id>：例如由「音頻轉文字」撳「去閱讀」過嚟，直接打開嗰本書
      // ?folder=audio：直接打開「🎧 錄音」文件夾
      const folder = new URLSearchParams(window.location.search).get('folder')
      if (folder === 'audio' || folder === 'daily') {
        setOpenFolder(folder)
        window.history.replaceState(null, '', window.location.pathname)
      }
      const openId = new URLSearchParams(window.location.search).get('open')
      if (openId) {
        window.history.replaceState(null, '', window.location.pathname)
        const b = books.find(x => x.id === openId)
        if (b) handleOpenBookAtSentence(b, b.currentIndex || 0)
      }
    })
    listTracks().then(setTracks)
    setSelectedTrackId(localStorage.getItem('reader-music-track-id'))
    setReviewDue(reviewStorage.stats().due)
  }, [])

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setUploadError('')
    setIsUploading(true)
    setOcrProgress('')

    // 書名清理（去掉括號內的網站名等）
    let title = file.name.replace(/\.(txt|epub|pdf)$/i, '').trim()
    let prev = ''
    while (prev !== title) {
      prev = title
      title = title.replace(/\s*(?:\([^()]*\)|（[^（）]*）|\[[^\[\]]*\])\s*$/, '').trim()
    }
    title = title || file.name.replace(/\.(txt|epub|pdf)$/i, '')
    const id = generateBookId(title)

    try {
      let sentences: string[] = []
      let coverImage: string | null = null
      let epubChapters: import('./utils/storage').ChapterMark[] | undefined

      if (file.name.toLowerCase().endsWith('.pdf')) {
        // PDF：瀏覽器端處理（支援 OCR），不需要經過 server
        sentences = await processPdfClientSide(file, setOcrProgress, getVisionConfig())
      } else if (file.name.toLowerCase().endsWith('.epub')) {
        // EPUB：瀏覽器端直接解析 ZIP，避免 Vercel 4.5MB 上傳限制
        const result = await parseEpubClientSide(file, setOcrProgress)
        sentences = result.sentences
        coverImage = result.coverImage
        epubChapters = result.chapters.length > 0 ? result.chapters : undefined
      } else {
        // TXT：送 server 處理
        const formData = new FormData()
        formData.append('file', file)
        const response = await fetch('/api/upload', { method: 'POST', body: formData })
        const text = await response.text()
        if (!response.ok) {
          let errMsg = '上傳失敗'
          try { errMsg = JSON.parse(text)?.error || errMsg } catch {}
          throw new Error(errMsg)
        }
        const data = JSON.parse(text)
        sentences = data.sentences
        coverImage = data.coverImage ?? null
      }

      if (sentences.length === 0) throw new Error('無法從文件中提取句子，請確認文件格式')

      const bookData: BookData = {
        id,
        title,
        sentences,
        currentIndex: 0,
        uploadDate: Date.now(),
        lastReadDate: Date.now(),
        ...(coverImage ? { coverImage } : {}),
        ...(epubChapters ? { chapters: epubChapters } : {}),
      }

      await saveBookToIDB(bookData)
      scheduleSync(3000)
      getAllBooksFromIDB().then(setSavedBooks)
      setPendingBook({ sentences, title, id, index: 0, chapters: epubChapters })
      setShowGoalModal(true)
    } catch (error) {
      console.error('Error uploading file:', error)
      const msg = error instanceof Error ? error.message : '上傳失敗，請確認文件格式（TXT、EPUB 或 PDF）並重試'
      setUploadError(msg)
    } finally {
      setIsUploading(false)
      setOcrProgress('')
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleLoadBook = async (book: BookData) => {
    // ☁️ 如果正喺度同步，等埋佢，再攞最新進度（另一部機可能讀到更後）
    await waitForSync()
    const fresh = (await getBookFromIDB(book.id)) || book
    // 專欄書（例如得到頭条）：撳書先入文章列表頁
    if ((fresh.chapters || []).some(c => c.date)) {
      setColumnBook(fresh)
      return
    }
    setPendingBook({
      sentences: fresh.sentences,
      title: fresh.title,
      id: fresh.id,
      index: fresh.currentIndex,
      chapters: fresh.chapters,
    })
    setShowGoalModal(true)
  }

  const handleSetGoal = (goal: number) => {
    if (pendingBook) {
      setReaderIsDedaoColumn(!!pendingBook.isColumn)
      if (pendingBook.isColumn && pendingBook.columnBook) {
        readingFromColumnRef.current = pendingBook.columnBook
        columnArticleKeyRef.current = pendingBook.columnKey ?? null
        setColumnReadOffset(pendingBook.columnBase ?? 0)
        setColumnBook(null)
      } else {
        readingFromColumnRef.current = null
        columnArticleKeyRef.current = null
        setColumnReadOffset(0)
      }
      setReadingArticleLink('')
      setSentences(pendingBook.sentences)
      setBookTitle(pendingBook.title)
      setBookId(pendingBook.id)
      setCurrentIndex(pendingBook.index)
      setActiveChapters(pendingBook.chapters)
      setReadingGoal(goal)
      setShowGoalModal(false)
      setPendingBook(null)
    }
  }

  const handleSkipGoal = () => {
    if (pendingBook) {
      setReaderIsDedaoColumn(!!pendingBook.isColumn)
      if (pendingBook.isColumn && pendingBook.columnBook) {
        readingFromColumnRef.current = pendingBook.columnBook
        columnArticleKeyRef.current = pendingBook.columnKey ?? null
        setColumnReadOffset(pendingBook.columnBase ?? 0)
        setColumnBook(null)
      } else {
        readingFromColumnRef.current = null
        columnArticleKeyRef.current = null
        setColumnReadOffset(0)
      }
      setReadingArticleLink('')
      setSentences(pendingBook.sentences)
      setBookTitle(pendingBook.title)
      setBookId(pendingBook.id)
      setCurrentIndex(pendingBook.index)
      setActiveChapters(pendingBook.chapters)
      setReadingGoal(0)
      setShowGoalModal(false)
      setPendingBook(null)
    }
  }

  // 按 X 純關閉彈窗，不進入閱讀，回到書架
  const handleCancelGoal = () => {
    setShowGoalModal(false)
    setPendingBook(null)
  }

  const handleDeleteBook = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    if (confirm('確定要刪除這本書嗎？')) {
      deleteBookFromIDB(id).then(() => getAllBooksFromIDB().then(setSavedBooks))
      markBookDeleted(id)   // ☁️ 另一部機都會刪
      deleteBookAudio(id)   // 有錄音嘅書：連錄音一齊刪
      deleteBookPdf(id)     // 連參考 PDF 一齊刪
      if (bookId === id) {
        setSentences([])
        setBookTitle('')
        setBookId('')
        setCurrentIndex(0)
      }
    }
  }

  const handleReset = () => {
    const backToColumn = readingFromColumnRef.current
    readingFromColumnRef.current = null
    columnArticleKeyRef.current = null
    setReadingArticleLink('')
    // 由錄音書退出 → 返去「🎧 錄音」文件夾；其他書 → 返書架主頁
    if (bookId === EXTERNAL_BOOK_ID) {
      setHomeTab('shelf')
      setOpenFolder('daily')
    } else {
      setOpenFolder(isAudioBook({ title: bookTitle, kind: savedBooks.find(b => b.id === bookId)?.kind }) ? 'audio' : null)
    }
    setSentences([])
    setBookTitle('')
    setBookId('')
    setCurrentIndex(0)
    setShowGoalModal(false)
    setPendingBook(null)
    setUploadError('')
    getAllBooksFromIDB().then(setSavedBooks)
    scheduleSync(800)   // ☁️ 讀完離開 → 推進度上雲
    if (backToColumn) {
      // 重新由 IDB 攞最新進度，返文章列表時可以續讀
      getBookFromIDB(backToColumn.id).then(b => setColumnBook(b || backToColumn))
    }
  }

  // ☁️ 自動同步：開網站拉一次、切走 App 推一次、每 2 分鐘檢查；另一部機有更新就刷新書架
  useEffect(() => installAutoSync(() => {
    getAllBooksFromIDB().then(setSavedBooks)
    setReviewDue(reviewStorage.stats().due)
    setCompletionTick(t => t + 1)
  }), [])

  const handleSyncComplete = () => {
    getAllBooksFromIDB().then(setSavedBooks)
    setReviewDue(reviewStorage.stats().due)   // 同步後更新温習到期數
    setCompletionTick(t => t + 1)
  }

  // 📖 每日温習書：今日 24 張筆記做成一本書，一頁一張（書名／日期／內容）
  const handleOpenReviewBook = async () => {
    try {
      const { book, startIndex } = await openReviewBook(24)
      await getAllBooksFromIDB().then(setSavedBooks)
      handleOpenBookAtSentence(book, startIndex)
    } catch (e) {
      alert(e instanceof Error ? e.message : '打開每日温習失敗')
    }
  }

  // 每日外刊：先同步任務整理好的文章，再沿用原本的逐句閱讀器。
  const handleDailyExternal = async (date?: string) => {
    if (extStatus === 'loading' || addingRecent.current) return
    try {
      setExtStatus('loading')
      const status = await syncNow({ pullOnly: true })
      if (status.state === 'error') throw new Error('暫時未能同步書架，請稍後重試。已儲存的章節仍可從資料夾閱讀。')
      const result = await syncPublishedReadings(date)
      if (!result) { alert('暫時未有每日陪讀文章，請稍後到文章庫查看。'); return }
      if (result.changed) scheduleSync(800)
      await getAllBooksFromIDB().then(setSavedBooks)
      openDailyInReader(result.book, result.startIndex)
    } catch (e) {
      alert(e instanceof Error ? e.message : '讀取陪讀文章失敗，請稍後再試')
    } finally {
      setExtStatus('idle')
    }
  }

  const handleAddRecent = async (rewriteId?: string) => {
    if (addingRecent.current || extStatus === 'loading') return
    // 必須加入「每日外刊」全文：按日期，攞下一日未加入嘅
    if (!rewriteId) {
      const savedDailyIds = new Set((externalBook?.chapters || []).map(ch => ch.externalArticleId).filter(Boolean))
      const nextDaily = dailyEntries
        .filter(entry => !savedDailyIds.has(entry.id))
        .sort((a, b) => a.date.localeCompare(b.date))[0]
      if (!nextDaily) {
        setRecentError(false)
        setRecentMessage('每日外刊全文文章已經全部加入，等下一日有新文章再撳。')
        return
      }
      await handleDailyExternal(nextDaily.date)
      return
    }
    const key = deepseekKey || localStorage.getItem('deepseek-api-key') || ''
    if (!key.trim()) {
      setRecentError(true)
      setRecentMessage('請先在「工具 → Vision OCR / 設定」設定 DeepSeek API key。只需設定一次，之後即可一鍵新增。')
      return
    }
    addingRecent.current = true
    setRecentBusy(true)
    setRecentError(false)
    try {
      setRecentMessage('正在同步書架，避免重複新增…')
      const status = await syncNow({ pullOnly: true })
      if (status.state === 'error') throw new Error('雲端同步暫時失敗，為免覆蓋書架，今次未改動文章。')
      const result = rewriteId
        ? await rewriteRecentReading(rewriteId, key, setRecentMessage)
        : await addRecentReading(key, dailyEntries.map(entry => entry.url), setRecentMessage)
      await getAllBooksFromIDB().then(setSavedBooks)
      scheduleSync(800)
      setRecentMessage(rewriteId ? '已更新同一篇文章的自然陪讀，英文原句保留，其他章節不變。' : '已收入書架；沿用原有同步及逐句閱讀。')
      openDailyInReader(result.book, result.startIndex)
    } catch (error) {
      setRecentError(true)
      setRecentMessage(error instanceof Error ? error.message : '新增未能完成，原有文章保留。')
    } finally {
      addingRecent.current = false
      setRecentBusy(false)
    }
  }

  // 每日外刊沿用書本入口：先同步、再揀今日目標，最後以網站的逐句閱讀器及顯示設定開啟。
  const openDailyInReader = (book: BookData, startIndex: number, restart = false) => {
    setPendingBook({
      sentences: book.sentences,
      title: book.title,
      id: book.id,
      index: dailyReadingResumeIndex(book, startIndex, restart),
      chapters: book.chapters,
    })
    setShowGoalModal(true)
  }

  const handleOpenDailyChapter = async (startIndex: number, articleId?: string, restart = false) => {
    if (!externalBook || recentBusy || extStatus === 'loading') return
    try {
      await waitForSync()
      const fresh = (await getBookFromIDB(EXTERNAL_BOOK_ID)) || externalBook
      // Sync or a rewritten earlier chapter may have shifted all later offsets.
      const chapter = articleId ? fresh.chapters?.find(item => item.externalArticleId === articleId) : undefined
      if (articleId && !chapter) throw new Error('章節已更新，請重新整理資料夾再試。')
      openDailyInReader(fresh, chapter?.startIndex ?? startIndex, restart)
    } catch (error) {
      alert(error instanceof Error ? error.message : '未能讀取已儲存的閱讀位置，請重試。')
    }
  }

  const openedDailyLink = useRef(false)
  useEffect(() => {
    const date = new URLSearchParams(window.location.search).get('daily')
    if (!date || openedDailyLink.current || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return
    openedDailyLink.current = true
    void handleDailyExternal(date)
  }, [])

  const handleMusicUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    const valid = files.filter(f => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|ogg|flac|wav)$/i.test(f.name))
    if (valid.length === 0) { alert('請上傳音頻文件（MP3、AAC、OGG 等）'); return }
    setIsSavingMusic(true)
    try {
      for (const f of valid) await addTrack(f)
      setTracks(await listTracks())
      setShowMusicList(true)
    } finally {
      setIsSavingMusic(false)
      if (musicInputRef.current) musicInputRef.current.value = ''
    }
  }

  const handleDeleteTrack = async (id: string) => {
    await deleteTrack(id)
    const next = await listTracks()
    setTracks(next)
    if (next.length === 0) localStorage.removeItem('reader-music-enabled')
  }

  const [ytInput, setYtInput] = useState('')
  const [ytErr, setYtErr] = useState('')
  const handleAddYouTube = async () => {
    const url = ytInput.trim()
    if (!url) return
    try {
      await addYouTubeTrack(url)
      setYtInput(''); setYtErr('')
      setTracks(await listTracks())
    } catch {
      setYtErr('唔係有效嘅 YouTube 連結')
    }
  }

  // 儲存 Vision OCR 設定到 localStorage
  const saveVisionSettings = () => {
    localStorage.setItem('vision-ocr-provider', visionProvider)
    localStorage.setItem('vision-ocr-key', visionKeyInput)
    setVisionApiKey(visionKeyInput)
    setShowVisionSettings(false)
  }

  // 清除 Vision OCR 設定
  const clearVisionSettings = () => {
    localStorage.removeItem('vision-ocr-provider')
    localStorage.removeItem('vision-ocr-key')
    setVisionApiKey('')
    setVisionKeyInput('')
  }

  // 取得當前 Vision OCR 設定（有 key 才傳入）
  const getVisionConfig = (): VisionOcrConfig | undefined =>
    visionApiKey ? { provider: visionProvider, apiKey: visionApiKey } : undefined

  // 儲存／清除 DeepSeek（人物分析）key
  const saveDeepseekKey = () => {
    localStorage.setItem('deepseek-api-key', deepseekKeyInput.trim())
    setDeepseekKey(deepseekKeyInput.trim())
  }
  const clearDeepseekKey = () => {
    localStorage.removeItem('deepseek-api-key')
    setDeepseekKey('')
    setDeepseekKeyInput('')
  }

  // 追加內容：把新文件的句子接在現有書本尾部
  const handleAppendContent = async (book: BookData, file: File) => {
    setAppendingBookId(book.id)
    setOcrProgress('')
    try {
      let newSentences: string[] = []
      if (file.name.toLowerCase().endsWith('.pdf')) {
        // PDF：瀏覽器端 OCR
        newSentences = await processPdfClientSide(file, setOcrProgress, getVisionConfig())
      } else if (file.name.toLowerCase().endsWith('.epub')) {
        // EPUB：瀏覽器端直接解析
        const result = await parseEpubClientSide(file, setOcrProgress)
        newSentences = result.sentences
      } else {
        // TXT：送 server 處理
        const formData = new FormData()
        formData.append('file', file)
        const response = await fetch('/api/upload', { method: 'POST', body: formData })
        const text = await response.text()
        if (!response.ok) {
          let errMsg = '上傳失敗'
          try { errMsg = JSON.parse(text)?.error || errMsg } catch {}
          throw new Error(errMsg)
        }
        const data = JSON.parse(text)
        newSentences = data.sentences
      }
      const updated: BookData = { ...book, sentences: [...book.sentences, ...newSentences] }
      await saveBookToIDB(updated)
      getAllBooksFromIDB().then(setSavedBooks)
      if (bookId === book.id) setSentences(updated.sentences)
    } catch (err) {
      alert(err instanceof Error ? err.message : '加入內容失敗，請確認文件格式（TXT、EPUB 或 PDF）')
    } finally {
      setAppendingBookId(null)
      setOcrProgress('')
    }
  }

  // 從搜索結果直接跳到某本書的某句（不需要顯示目標設定視窗）
  const handleOpenBookAtSentence = (book: BookData, sentenceIndex: number) => {
    setReadingArticleLink('')
    setSentences(book.sentences)
    setBookTitle(book.title)
    setBookId(book.id)
    setCurrentIndex(sentenceIndex)
    setActiveChapters(book.chapters)
    columnArticleKeyRef.current = null
    setColumnReadOffset(0)
    setReadingGoal(0)
    setShowGoalModal(false)
    setPendingBook(null)
  }

  // 由專欄文章列表打開一篇文章：只讀呢一篇（進度条按文章計），並記住讀到邊
  const openColumnArticle = (book: BookData, startIndex: number) => {
    const chs = book.chapters || []
    const i = chs.findIndex(c => c.startIndex === startIndex)
    const ch = chs[i]
    if (!ch) return
    const end = chs[i + 1]?.startIndex ?? book.sentences.length
    let slice = book.sentences.slice(ch.startIndex, end)
    let lead = 0
    while (slice.length && slice[0] === PARA_SEP) { slice = slice.slice(1); lead++ }
    while (slice.length && slice[slice.length - 1] === PARA_SEP) slice = slice.slice(0, -1)
    if (!slice.length) return
    const base = ch.startIndex + lead
    const saved = book.currentIndex || 0
    const offset = (saved >= base && saved < end) ? saved - base : 0
    setPendingBook({
      sentences: slice,
      title: ch.title,
      id: book.id,
      index: offset,
      chapters: undefined,
      isColumn: true,
      columnBook: book,
      columnBase: base,
      columnKey: `${book.id}:${ch.startIndex}`,
    })
    setShowGoalModal(true)
  }

  // 用戶從 RSS 訂閱點了一篇文章，直接開啟閱讀器（不需要目標設定）
  const handleReadArticle = (articleSentences: string[], title: string, link: string) => {    setReaderIsDedaoColumn(false)
    setReadingArticleLink(link)
    setSentences(articleSentences)
    setBookTitle(title)
    setBookId('article-' + Date.now())
    setCurrentIndex(0)
    columnArticleKeyRef.current = null
    setColumnReadOffset(0)
    setReadingGoal(0)
  }

  // 閱讀器讀到最後一句：RSS 文章記錄連結；專欄文章標記已讀
  const handleReaderArticleFinished = () => {
    if (readingArticleLink) handleArticleFinished()
    if (columnArticleKeyRef.current) columnReadStorage.markRead(columnArticleKeyRef.current)
  }

  // 用戶讀完文章最後一句：將文章連結寫入 localStorage，FeedPanel 再次挂載時讀取
  const handleArticleFinished = () => {
    if (!readingArticleLink) return
    try {
      const raw = localStorage.getItem('reading-feed-read')
      const links: string[] = raw ? JSON.parse(raw) : []
      if (!links.includes(readingArticleLink)) links.push(readingArticleLink)
      localStorage.setItem('reading-feed-read', JSON.stringify(links))
    } catch {}
  }

  const formatDate = (timestamp: number) => {
    const date = new Date(timestamp)
    const now = new Date()
    const diff = now.getTime() - date.getTime()
    const days = Math.floor(diff / (1000 * 60 * 60 * 24))
    
    if (days === 0) return '今天'
    if (days === 1) return '昨天'
    if (days < 7) return `${days}天前`
    return date.toLocaleDateString('zh-TW')
  }

  // 顯示每日練習畫面時，整頁渲染 VocabPractice
  if (showVocab) {
    return <VocabPractice onExit={() => setShowVocab(false)} />
  }

  // 專欄書（例如得到頭条）：第二個頁面顯示文章列表
  if (columnBook) {
    return (
      <>
      <ColumnBookView
        book={columnBook}
        onBack={() => setColumnBook(null)}
        onOpenArticle={(startIndex) => openColumnArticle(columnBook, startIndex)}
        dailyGoal={dailyGoal}
        todayRead={dailyGoalStorage.todayRead(columnBook.id)}
      />
      {showGoalModal && pendingBook && (
        <GoalModal
          onSetGoal={handleSetGoal}
          onSkip={handleSkipGoal}
          onCancel={handleCancelGoal}
          maxSentences={pendingBook.sentences.length}
          dailyGoal={dailyGoal}
          todayRead={dailyGoalStorage.todayRead(pendingBook.id)}
        />
      )}
    </>
    )
  }

  // 「繼續閱讀」：最近讀過、未讀完嘅一本
  const continueBook = shelfBooks
    .filter(b => b.currentIndex > 0 && b.currentIndex < b.sentences.length - 1)
    .sort((a, b) => b.lastReadDate - a.lastReadDate)[0]

  return (
    <main className="cc-app min-h-screen">
      {showGoalModal && pendingBook && (
        <GoalModal
          onSetGoal={handleSetGoal}
          onSkip={handleSkipGoal}
          onCancel={handleCancelGoal}
          maxSentences={pendingBook.sentences.length}
          dailyGoal={dailyGoal}
          todayRead={dailyGoalStorage.todayRead(pendingBook.id)}
        />
      )}

      {/* 人物關係圖 Modal */}
      {graphBook && (
        <CharacterGraph
          sentences={graphBook.sentences}
          bookTitle={graphBook.title}
          bookId={graphBook.id}
          onClose={() => setGraphBook(null)}
          deepseekKey={deepseekKey || undefined}
        />
      )}

      {/* 每日温習卡片 */}
      {showReview && (
        <NotesPanel onClose={() => { setShowReview(false); setReviewDue(reviewStorage.stats().due) }} />
      )}

      {/* 單本書閱讀日曆 */}
      {calendarBook && (
        <BookCalendar bookId={calendarBook.id} bookTitle={calendarBook.title} onClose={() => setCalendarBook(null)} />
      )}

      {sentences.length === 0 ? (
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-8 landscape-tight">
          {/* Header：標題 ＋ 搜尋／同步 ＋ 工具選單 ＋ 添加書籍（主按鈕） */}
          <header className="relative flex flex-wrap items-center gap-3 mb-6 sm:mb-8">
            <div className="flex items-center gap-2 shrink-0 whitespace-nowrap mr-auto">
              <BookOpen className="w-6 h-6 text-indigo-600" />
              <h1 className="text-xl sm:text-2xl font-bold text-gray-900 font-serif-tc">我的書架</h1>
            </div>
            <div className="flex flex-wrap items-center gap-2 [&>*]:whitespace-nowrap [&>*]:shrink-0">
              <SearchPanel onOpenBook={handleOpenBookAtSentence} />
              <CloudSync onSyncComplete={handleSyncComplete} />

              {/* 🧰 工具選單：打電話賺錢、講稿庫、轉錄、外刊、音樂、AI 設定 */}
              {/* 手機：選單以 header 為錨、鋪滿闊度（唔會出界）；電腦：靠右對齊工具掣 */}
              <div className="sm:relative">
                <button
                  onClick={() => { setShowTools(v => !v); setShowMusicList(false) }}
                  aria-haspopup="menu"
                  aria-expanded={showTools}
                  className="relative flex items-center gap-1.5 px-3 py-2 rounded-full border border-gray-300 text-gray-700 hover:bg-gray-50 text-sm font-medium transition-colors"
                >
                  {(isSavingMusic || extStatus === 'loading') ? <Loader2 className="w-4 h-4 animate-spin" /> : <LayoutGrid className="w-4 h-4" />}
                  <span>工具</span>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-500" />
                  {!extDoneToday && extStatus !== 'loading' && (
                    <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-indigo-500" title="今日陪讀未更新" />
                  )}
                </button>
                <input
                  id="music-upload"
                  ref={musicInputRef}
                  type="file"
                  accept="audio/*,.mp3,.m4a,.aac,.ogg,.flac,.wav"
                  multiple
                  className="hidden"
                  onChange={handleMusicUpload}
                  disabled={isSavingMusic}
                />
                {showTools && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setShowTools(false)} />
                    <div role="menu" className="absolute left-0 right-0 top-full mt-2 sm:left-auto sm:top-auto sm:w-72 bg-white rounded-xl shadow-xl border border-gray-100 z-40 p-1.5 origin-top-right" style={{ animation: 'panel-in 160ms var(--ease-out)' }}>
                      <a role="menuitem" href="/work" className="flex items-start gap-3 w-full px-3 py-2.5 rounded-lg hover:bg-gray-50 text-left transition-colors">
                        <Phone className="w-4 h-4 mt-0.5 text-gray-500" />
                        <span><span className="block text-sm font-medium text-gray-900">打電話賺錢</span><span className="block text-xs text-gray-500">把打電話 confirm payment 金錢化</span></span>
                      </a>
                      <a role="menuitem" href="/pdfs" className="flex items-start gap-3 w-full px-3 py-2.5 rounded-lg hover:bg-gray-50 text-left transition-colors">
                        <Library className="w-4 h-4 mt-0.5 text-gray-500" />
                        <span><span className="block text-sm font-medium text-gray-900">講稿庫</span><span className="block text-xs text-gray-500">PDF／Word 儲存，全庫搜尋＋高光</span></span>
                      </a>
                      <a role="menuitem" href="/transcribe" className="flex items-start gap-3 w-full px-3 py-2.5 rounded-lg hover:bg-gray-50 text-left transition-colors">
                        <Mic className="w-4 h-4 mt-0.5 text-gray-500" />
                        <span><span className="block text-sm font-medium text-gray-900">音頻轉文字</span><span className="block text-xs text-gray-500">Whisper 本機轉錄（免費、免 key）</span></span>
                      </a>
                      <a role="menuitem" href="/import" className="flex items-start gap-3 w-full px-3 py-2.5 rounded-lg hover:bg-gray-50 text-left transition-colors">
                        <Download className="w-4 h-4 mt-0.5 text-gray-500" />
                        <span><span className="block text-sm font-medium text-gray-900">從網頁收入文章</span><span className="block text-xs text-gray-500">課程／文章（例如得到）</span></span>
                      </a>
                      <a role="menuitem" href="/wx" className="flex items-start gap-3 w-full px-3 py-2.5 rounded-lg hover:bg-gray-50 text-left transition-colors">
                        <Link2 className="w-4 h-4 mt-0.5 text-gray-500" />
                        <span><span className="block text-sm font-medium text-gray-900">貼連結收入</span><span className="block text-xs text-gray-500">微信文章，文字＋圖片</span></span>
                      </a>
                      <div className="my-1 border-t border-gray-100" />
                      <button
                        role="menuitem"
                        onClick={() => { setShowTools(false); handleDailyExternal() }}
                        disabled={extStatus === 'loading'}
                        className="flex items-start gap-3 w-full px-3 py-2.5 rounded-lg hover:bg-gray-50 text-left transition-colors disabled:opacity-60"
                      >
                        <Newspaper className="w-4 h-4 mt-0.5 text-gray-500" />
                        <span className="flex-1"><span className="block text-sm font-medium text-gray-900">每日外刊</span><span className="block text-xs text-gray-500">{extStatus === 'loading' ? '讀取中…' : (extDoneToday ? '今日已更新・自然逐句陪讀' : '打開最新陪讀・毋須 AI key')}</span></span>
                        {!extDoneToday && extStatus !== 'loading' && <span className="mt-1.5 w-2 h-2 rounded-full bg-indigo-500" />}
                      </button>
                      <a role="menuitem" href="/daily-reading" className="flex items-start gap-3 w-full px-3 py-2.5 rounded-lg hover:bg-gray-50 text-left transition-colors">
                        <Newspaper className="w-4 h-4 mt-0.5 text-gray-500" />
                        <span><span className="block text-sm font-medium text-gray-900">陪讀文章庫</span><span className="block text-xs text-gray-500">按日期閱讀・下載 Markdown</span></span>
                      </a>
                      <button
                        role="menuitem"
                        onClick={() => { setShowTools(false); setShowMusicList(true) }}
                        className="flex items-start gap-3 w-full px-3 py-2.5 rounded-lg hover:bg-gray-50 text-left transition-colors"
                      >
                        <Music className="w-4 h-4 mt-0.5 text-gray-500" />
                        <span><span className="block text-sm font-medium text-gray-900">背景音樂</span><span className="block text-xs text-gray-500">{tracks.length > 0 ? `播放清單 · ${tracks.length} 首` : '上傳檔案或加 YouTube 連結'}</span></span>
                      </button>
                      <button
                        role="menuitem"
                        onClick={() => { setShowTools(false); setVisionKeyInput(visionApiKey); setDeepseekKeyInput(deepseekKey); setShowVisionSettings(true) }}
                        className="flex items-start gap-3 w-full px-3 py-2.5 rounded-lg hover:bg-gray-50 text-left transition-colors"
                      >
                        <KeyRound className="w-4 h-4 mt-0.5 text-gray-500" />
                        <span><span className="block text-sm font-medium text-gray-900">AI 設定</span><span className="block text-xs text-gray-500">{visionApiKey ? 'Vision OCR 已設定 ✓' : 'Vision OCR／DeepSeek API key'}</span></span>
                      </button>
                    </div>
                  </>
                )}
                {/* 播放清單面板 */}
                {showMusicList && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setShowMusicList(false)} />
                    <div className="absolute left-0 right-0 top-full mt-2 sm:left-auto sm:top-auto sm:w-80 bg-white rounded-xl shadow-xl border border-gray-100 z-40 p-3">
                      {/* 加音源 */}
                      <div className="flex items-center gap-2 mb-2">
                        <label htmlFor="music-upload" className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 text-sm font-medium text-gray-600 hover:bg-gray-50 cursor-pointer">
                          <Plus className="w-3.5 h-3.5" /> 上傳檔案
                        </label>
                      </div>
                      {/* YouTube 連結 */}
                      <div className="flex items-center gap-1.5 mb-1">
                        <input
                          value={ytInput}
                          onChange={e => { setYtInput(e.target.value); setYtErr('') }}
                          onKeyDown={e => { if (e.key === 'Enter') handleAddYouTube() }}
                          placeholder="貼 YouTube 連結…"
                          className="flex-1 px-3 py-2 rounded-lg border border-gray-200 bg-gray-50 text-sm outline-none focus:border-purple-400"
                        />
                        <button
                          onClick={handleAddYouTube}
                          disabled={!ytInput.trim()}
                          className="px-3 py-2 rounded-lg text-sm font-medium text-white bg-red-500 hover:bg-red-600 disabled:opacity-40"
                        >
                          加入
                        </button>
                      </div>
                      {ytErr && <p className="text-[11px] text-red-500 px-1 mb-1">{ytErr}</p>}

                      {/* 清單 */}
                      <div className="max-h-64 overflow-y-auto divide-y divide-gray-50 mt-2">
                        {tracks.length === 0 && <p className="text-sm text-gray-400 py-4 text-center">仲未有歌，上面加入啦 🎵</p>}
                        {tracks.map((t, i) => {
                          const selected = selectedTrackId === t.id
                          return (
                          <div key={t.id} className={`group flex items-center gap-2 px-1 py-2 rounded-lg ${selected ? 'bg-purple-50' : ''}`}>
                            <span className="text-[11px] text-gray-300 w-4 flex-shrink-0 tabular-nums">{i + 1}</span>
                            <button
                              onClick={() => { localStorage.setItem('reader-music-track-id', t.id); setSelectedTrackId(t.id) }}
                              className="flex items-center gap-2 flex-1 min-w-0 text-left"
                              title="設做開始播放嘅一首"
                            >
                              <span className="flex-shrink-0">{selected ? '🔊' : (t.kind === 'youtube' ? '▶️' : '🎵')}</span>
                              <span className={`text-sm truncate ${selected ? 'text-purple-700 font-medium' : 'text-gray-700'}`} title={t.name}>{t.name.replace(/\.[^.]+$/, '')}</span>
                            </button>
                            <button
                              onClick={() => handleDeleteTrack(t.id)}
                              className="p-1 text-gray-300 hover:text-red-500 hover:bg-red-50 rounded transition-colors flex-shrink-0"
                              title="移除呢首歌"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          )
                        })}
                      </div>
                      <p className="text-[11px] text-gray-400 px-1 py-1.5">閱讀時循環播放整個清單，可按上一首／下一首。YouTube 自動播可能要撳一下播放掣先開始。</p>
                    </div>
                  </>
                )}
              </div>

              <label
                htmlFor="file-upload"
                className={`flex items-center gap-2 px-4 py-2 rounded-full bg-indigo-600 text-white text-sm font-medium cursor-pointer transition-colors shadow-sm ${isUploading ? 'opacity-60 cursor-not-allowed' : 'hover:bg-indigo-700'}`}
              >
                {isUploading
                  ? <Loader2 className="w-4 h-4 animate-spin" />
                  : <Plus className="w-4 h-4" />
                }
                <span>{isUploading ? '處理中...' : '添加書籍'}</span>
                <input
                  id="file-upload"
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  accept=".txt,.epub,.pdf"
                  onChange={handleFileUpload}
                  disabled={isUploading}
                />
              </label>
            </div>
          </header>

          {/* Vision OCR 設定面板 */}
          {showVisionSettings && (
            <div className="mb-6 p-5 bg-white border border-gray-200 rounded-xl shadow-lg">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-indigo-600" />
                  <span className="font-semibold text-gray-800">AI 視覺 OCR 設定</span>
                  <span className="text-xs bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full">掃描 PDF 必備</span>
                </div>
                <button onClick={() => setShowVisionSettings(false)}><X className="w-4 h-4 text-gray-400 hover:text-gray-600" /></button>
              </div>
              <p className="text-xs text-gray-500 mb-4">比 Tesseract 準確率高很多，適合中文掃描書。API key 只存在瀏覽器本地，不上傳任何地方。</p>
              {/* 選 provider */}
              <div className="flex gap-2 mb-3">
                {(['mistral', 'openai'] as const).map(p => (
                  <button
                    key={p}
                    onClick={() => setVisionProvider(p)}
                    className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${visionProvider === p ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-600 border-gray-300 hover:border-indigo-400'}`}
                  >
                    {p === 'mistral' ? '🟠 Mistral Pixtral（便宜）' : '🟢 GPT-4o（最準確）'}
                  </button>
                ))}
              </div>
              {/* API key 輸入 */}
              <input
                type="password"
                placeholder={visionProvider === 'mistral' ? '貼上 Mistral API key（mistral.ai → API Keys）' : '貼上 OpenAI API key（platform.openai.com → API keys）'}
                value={visionKeyInput}
                onChange={e => setVisionKeyInput(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono focus:outline-none focus:border-indigo-400 mb-3"
              />
              <div className="flex gap-2">
                <button
                  onClick={saveVisionSettings}
                  disabled={!visionKeyInput.trim()}
                  className="flex-1 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed"
                >儲存</button>
                {visionApiKey && (
                  <button onClick={clearVisionSettings} className="px-4 py-2 text-red-600 border border-red-200 rounded-lg text-sm hover:bg-red-50">清除</button>
                )}
              </div>

              {/* ── 人物關係分析：DeepSeek ── */}
              <div className="mt-6 pt-5 border-t border-gray-200">
                <div className="flex items-center gap-2 mb-2">
                  <span className="font-semibold text-gray-800">🐳 人物關係分析（DeepSeek）</span>
                  <span className="text-xs bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full">新帳號免費額度</span>
                </div>
                <p className="text-xs text-gray-500 mb-3">用 AI 準確識別人物與關係（夫妻、兄妹…）。新帳號有免費 token，每本書只分析一次並快取。前往 platform.deepseek.com → API Keys 取得 key。</p>
                <input
                  type="password"
                  placeholder="貼上 DeepSeek API key（platform.deepseek.com → API Keys）"
                  value={deepseekKeyInput}
                  onChange={e => setDeepseekKeyInput(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono focus:outline-none focus:border-emerald-400 mb-3"
                />
                <div className="flex gap-2">
                  <button
                    onClick={saveDeepseekKey}
                    disabled={!deepseekKeyInput.trim()}
                    className="flex-1 py-2 bg-emerald-600 text-white rounded-lg text-sm font-medium hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed"
                  >儲存</button>
                  {deepseekKey && (
                    <button onClick={clearDeepseekKey} className="px-4 py-2 text-red-600 border border-red-200 rounded-lg text-sm hover:bg-red-50">清除</button>
                  )}
                </div>
                {deepseekKey && <p className="text-xs text-emerald-600 mt-2">✓ 已設定，開啟人物關係圖即會用 AI 分析</p>}
              </div>
            </div>
          )}

          {uploadError && (
            <div className="mb-6 p-3 bg-red-50 border border-red-200 rounded-lg">
              <p className="text-sm text-red-700">{uploadError}</p>
            </div>
          )}

          {/* OCR / PDF 處理進度 */}
          {ocrProgress && (
            <div className="mb-6 p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-center gap-3">
              <Loader2 className="w-4 h-4 text-blue-500 animate-spin flex-shrink-0" />
              <p className="text-sm text-blue-700">{ocrProgress}</p>
            </div>
          )}

          {/* 首頁分頁導覽：書架 / 今日 / 紀錄 / 匯款中心 */}
          <nav aria-label="主要分頁" className="mb-7 flex items-center justify-between gap-3 flex-wrap">
            <div className="cc-tabs" role="tablist">
              {([
                ['shelf', '書架'],
                ['today', '今日'],
                ['records', '紀錄'],
                ['remittance', '匯款中心'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={homeTab === key}
                  onClick={() => { setHomeTab(key); setOpenBookMenuId(null) }}
                  className={`cc-tab ${homeTab === key ? 'cc-tab-active' : ''}`}
                >
                  {label}
                  {key === 'today' && reviewDue > 0 && (
                    <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-[#FF7A59] align-middle" />
                  )}
                </button>
              ))}
            </div>
          </nav>

          {homeTab === 'shelf' && (
          <>
          {/* 📖 繼續閱讀：最近讀緊嘅書，主角卡片保留硬陰影 */}
          {!openFolder && continueBook && (() => {
            const b = continueBook
            const p = Math.round(((b.currentIndex + 1) / b.sentences.length) * 100)
            const cover = b.coverImage
              ? { backgroundImage: `url(${b.coverImage})`, backgroundSize: 'cover', backgroundPosition: 'center' }
              : { backgroundImage: getGeneratedCover(b), backgroundSize: 'cover', backgroundPosition: 'center' }
            return (
              <section className="cc-hero-card mb-9 rounded-2xl bg-white p-4 sm:p-6 flex gap-4 sm:gap-6 items-center book-card-animate">
                <button
                  onClick={() => handleLoadBook(b)}
                  aria-label={`繼續讀《${b.title}》`}
                  className="relative w-20 sm:w-28 aspect-[2/3] rounded-md overflow-hidden shadow-md flex-shrink-0 flex items-end p-2"
                  style={cover}
                >
                  {b.coverImage
                    ? <span className="absolute inset-0 bg-black/20" />
                    : <span className="relative text-white text-xs font-medium leading-snug line-clamp-4 text-left drop-shadow">{b.title}</span>}
                </button>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium text-indigo-600 mb-1">繼續閱讀 · {formatDate(b.lastReadDate)}</p>
                  <h2 className="font-serif-tc text-lg sm:text-2xl font-bold text-gray-900 line-clamp-1">{b.title}</h2>
                  <p className="hidden sm:block mt-2 text-sm text-gray-600 leading-relaxed line-clamp-2">「{b.sentences[b.currentIndex]}」</p>
                  <div className="mt-3 flex items-center gap-3 max-w-md">
                    <div className="flex-1 h-1.5 rounded-full bg-indigo-50 overflow-hidden">
                      <div className="h-full bg-indigo-600 rounded-full" style={{ width: `${p}%` }} />
                    </div>
                    <span className="text-xs text-gray-500 tabular-nums">{p}%</span>
                  </div>
                  <button
                    onClick={() => handleLoadBook(b)}
                    className="mt-4 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium transition-colors"
                  >
                    繼續讀 →
                  </button>
                </div>
              </section>
            )
          })()}

          {!openFolder && (
            <button type="button" onClick={() => setOpenFolder('daily')} aria-label="每日外刊"
              className="mb-6 flex w-full items-center gap-4 rounded-2xl border border-teal-200 bg-teal-50 px-5 py-4 text-left transition-colors hover:bg-teal-100 focus-visible:ring-2 focus-visible:ring-teal-700">
              <span className="rounded-xl bg-teal-800 p-3 text-white"><FolderOpen size={24} aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold text-teal-950">每日外刊</span>
                <span className="mt-1 block truncate text-xs text-teal-800">{dailyRows[0]?.title || (catalogState === 'loading' ? '正在讀取目錄…' : '英文原句與逐句陪讀')}</span>
              </span>
              <span className="shrink-0 text-sm font-medium text-teal-800">{dailyRows.length} 篇 →</span>
            </button>
          )}
          {openFolder === 'daily' ? (
            <section aria-label="每日外刊資料夾" className="mb-8">
              <div className="mb-5 flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => setOpenFolder(null)} className="text-sm text-gray-600 hover:text-gray-900">← 返回書架</button>
                <h2 className="text-lg font-bold text-gray-900">每日外刊</h2>
                <span className="text-sm text-gray-500">{dailyRows.length} 篇</span>
                <a href="/daily-reading" className="ml-auto text-sm text-teal-800 hover:underline">文章庫及下載</a>
              </div>
              <div className="mb-5 rounded-2xl border border-teal-200 bg-teal-50 p-4">
                <button type="button" onClick={() => void handleAddRecent()} disabled={recentBusy || extStatus === 'loading'}
                  className="rounded-xl bg-teal-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-900 disabled:opacity-50">
                  {recentBusy ? '正在整理陪讀…' : '＋ 新增近期文章'}
                </button>
                <p className="mt-2 text-xs leading-6 text-teal-900">只會加入下方「每日外刊」嘅全文精讀（較長、逐句陪讀）；如果嗰日已經加入，會加下一日。唔會用RSS摘要。</p>
                {recentMessage && <p role={recentError ? 'alert' : 'status'} aria-live="polite" className={`mt-2 text-sm leading-6 ${recentError ? 'text-red-800' : 'text-teal-900'}`}>{recentMessage}</p>}
                {recentError && !deepseekKey && <button type="button" className="mt-2 text-sm font-medium text-teal-900 underline" onClick={() => { setVisionKeyInput(visionApiKey); setDeepseekKeyInput(deepseekKey); setShowVisionSettings(true) }}>打開AI設定</button>}
              </div>
              {catalogState === 'error' && <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">未能載入最新目錄，仍可閱讀已儲存的章節。 <button type="button" className="underline" onClick={() => setCatalogRefresh(n => n + 1)}>重試</button></p>}
              {dailyRows.length === 0 && <p role="status" className="py-10 text-center text-sm text-gray-500">{catalogState === 'loading' ? '正在讀取目錄…' : '暫時未有外刊文章'}</p>}
              <ul className="space-y-3">
                {dailyRows.map(row => {
                  const chapter = externalBook?.chapters?.find(ch => ch.startIndex === row.startIndex)
                  const saved = row.startIndex !== undefined && !!externalBook
                  const newer = saved && row.entry && chapter?.externalRevision !== row.entry.revision
                  return <li key={row.key} className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-600">
                      {row.date && <time dateTime={row.date}>{row.date}</time>}
                      {row.entry && <span>{row.entry.source} · {row.entry.sentenceCount} 句</span>}
                      {row.entry?.verification === 'unverified' && <span className="text-amber-800">來源待核實</span>}
                      {row.coverage === 'public-rss-summary' && <span className="text-teal-800">{row.source} · 公開摘要陪讀（非全文）</span>}
                      <span className="ml-auto">{saved ? '已收入書架' : '未收入書架'}</span>
                    </div>
                    <h3 className="mt-2 font-semibold leading-7 text-gray-900">{row.title}</h3>
                    {row.entry && <p lang="en" className="mt-1 font-serif text-sm leading-6 text-stone-600">{row.entry.title}</p>}
                    <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
                      <button type="button" disabled={extStatus === 'loading' || recentBusy} className="rounded-lg bg-teal-800 px-4 py-2 text-white hover:bg-teal-900 disabled:opacity-50"
                        onClick={() => {
                          if (newer && row.entry) void handleDailyExternal(row.entry.date)
                          else if (saved && row.startIndex !== undefined) void handleOpenDailyChapter(row.startIndex, chapter?.externalArticleId)
                          else if (row.entry) void handleDailyExternal(row.entry.date)
                        }}>{newer ? '更新並續讀' : saved ? '繼續逐句閱讀' : (extStatus === 'loading' ? '正在收入…' : '收入書架並閱讀')}</button>
                      {saved && row.startIndex !== undefined && <button type="button" disabled={recentBusy || extStatus === 'loading'}
                        className="text-stone-600 underline disabled:opacity-50" onClick={() => void handleOpenDailyChapter(row.startIndex!, chapter?.externalArticleId, true)}>由頭閱讀</button>}
                      {row.entry && <a className="text-teal-800 hover:underline" href={`/daily-reading?date=${row.date}`}>查看全文</a>}
                      {!row.entry && row.sourceUrl && <a className="text-teal-800 hover:underline" href={row.sourceUrl} target="_blank" rel="noopener noreferrer">原文連結</a>}
                      {saved && chapter?.externalArticleId && row.coverage === 'public-rss-summary' && <button type="button" disabled={recentBusy || extStatus === 'loading'}
                        title="原文不變，只重寫中文陪讀；會使用已設定的DeepSeek並產生API用量"
                        className="text-teal-800 underline disabled:opacity-50" onClick={() => void handleAddRecent(chapter.externalArticleId)}>以陪讀風格重寫</button>}
                    </div>
                  </li>
                })}
              </ul>
            </section>
          ) : savedBooks.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-gray-300">
              <BookOpen className="w-16 h-16 mb-4" />
              <p className="text-lg font-medium text-gray-600">書架空空如也</p>
              <p className="text-sm mt-1 text-gray-500">撳右上角「添加書籍」上傳你第一本書</p>
            </div>
          ) : (
            <>
            {/* 文件夾內：頂欄 */}
            {openFolder === 'audio' && (
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                  <button onClick={() => setOpenFolder(null)} className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
                    ← 返回書架
                  </button>
                  <span className="text-lg font-bold text-gray-800">🎧 錄音</span>
                  <span className="text-sm text-gray-400">{audioBooks.length} 本</span>
                </div>
                <div className="flex items-center gap-2">
                  <a href="/pdfs" className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100" title="所有參考檔（PDF／Word），可搜尋＋高光">
                    📚 講稿庫
                  </a>
                  <a href="/transcribe" className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100">
                    🎙️ 轉錄新錄音
                  </a>
                </div>
              </div>
            )}
            {openFolder === 'audio' && audioBooks.length === 0 && (
              <p className="text-sm text-gray-400 py-16 text-center">文件夾仲係空嘅，去「🎙️ 音頻轉文字」轉一段錄音啦</p>
            )}
            {/* 🎯 每日目標（每本書） */}
            <div className="flex items-center gap-2 mb-4 text-xs sm:text-sm text-gray-500 whitespace-nowrap">
              <span>🎯 每日目標</span>
              {editingGoal ? (
                <form className="flex items-center gap-1" onSubmit={e => { e.preventDefault(); const n = parseInt(goalInput); if (n > 0) { dailyGoalStorage.set(n); setDailyGoal(n) } setEditingGoal(false) }}>
                  <input autoFocus type="number" min={1} value={goalInput} onChange={e => setGoalInput(e.target.value)}
                    className="w-20 px-2 py-0.5 rounded-md border border-gray-300 text-sm text-gray-800 outline-none focus:border-indigo-400" />
                  <span>句</span>
                  <button className="px-2 py-0.5 rounded-md text-xs font-medium text-white bg-indigo-600">好</button>
                </form>
              ) : (
                <button onClick={() => { setGoalInput(String(dailyGoal)); setEditingGoal(true) }} className="px-2 py-0.5 rounded-md font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100" title="改每日目標">
                  {dailyGoal} 句 ✏️
                </button>
              )}
              <span className="hidden sm:inline text-xs text-gray-400">· 每本書計 · 達標嘅書封面會有 ✅</span>
            </div>
            {(() => {
              const renderBookCard = (book: BookData, bookIndex: number) => {
                const progress = book.sentences.length > 0
                  ? Math.round(((book.currentIndex + 1) / book.sentences.length) * 100)
                  : 0
                return (
                  <div
                    key={book.id}
                    className="group cursor-pointer book-card-animate"
                    style={{ animationDelay: `${bookIndex * 50}ms` }}
                    onClick={() => handleLoadBook(book)}
                  >
                    {/* Cover */}
                    <div className="relative w-full aspect-[2/3] rounded-lg overflow-hidden shadow-md group-hover:shadow-xl transition-shadow duration-200">
                      <div
                        className="w-full h-full flex flex-col items-center justify-center p-4 relative"
                        style={book.coverImage
                          ? { backgroundImage: `url(${book.coverImage})`, backgroundSize: 'cover', backgroundPosition: 'center' }
                          : { backgroundImage: getGeneratedCover(book), backgroundSize: 'cover', backgroundPosition: 'center' }
                        }
                      >
                        {book.coverImage && <div className="absolute inset-0 bg-black/30" />}
                        <p className="relative text-white text-sm font-medium text-center leading-snug line-clamp-5 drop-shadow">
                          {book.title}
                        </p>
                      </div>
                      {/* 圓形進度環（右下角徽章） */}
                      {book.currentIndex > 0 && (() => {
                        const r = 14
                        const circ = 2 * Math.PI * r
                        const offset = circ * (1 - progress / 100)
                        return (
                          <div className="absolute bottom-2 right-2 w-9 h-9 rounded-full bg-black/40 backdrop-blur-sm flex items-center justify-center">
                            <svg width="36" height="36" viewBox="0 0 36 36" style={{ position: 'absolute', inset: 0 }}>
                              <circle cx="18" cy="18" r={r} fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="3" />
                              <circle
                                cx="18" cy="18" r={r}
                                fill="none"
                                stroke="rgba(255,255,255,0.85)"
                                strokeWidth="3"
                                strokeDasharray={circ}
                                strokeDashoffset={offset}
                                strokeLinecap="round"
                                transform="rotate(-90 18 18)"
                              />
                            </svg>
                            <span style={{ fontSize: 9, fontWeight: 600, color: 'rgba(255,255,255,0.9)', lineHeight: 1, position: 'relative', zIndex: 1 }}>
                              {progress}%
                            </span>
                          </div>
                        )
                      })()}
                      {/* 🎯 今日達標徽章（只喺達標時顯示細細粒，唔遮封面） */}
                      {(() => {
                        const done = dailyGoalStorage.todayRead(book.id)
                        if (done < dailyGoal) return null
                        return (
                          <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded-full text-[9px] font-bold text-white shadow-sm whitespace-nowrap"
                            style={{ background: 'rgba(16, 185, 129, 0.92)' }} title={`今日讀咗 ${done} 句，已達標 ${dailyGoal} 句`}>
                            ✓ 達標
                          </div>
                        )
                      })()}
                      {/* 隱藏檔案選擇器（換封面 / 追加內容） */}
                      <input
                        type="file"
                        id={`cover-img-${book.id}`}
                        accept="image/*"
                        className="hidden"
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          e.stopPropagation()
                          const file = e.currentTarget.files?.[0]
                          if (!file) return
                          const reader = new FileReader()
                          reader.onload = (ev) => {
                            const updated = { ...book, coverImage: ev.target?.result as string }
                            saveBookToIDB(updated).then(() => getAllBooksFromIDB().then(setSavedBooks))
                          }
                          reader.readAsDataURL(file)
                        }}
                      />
                      <input
                        type="file"
                        id={`append-${book.id}`}
                        accept=".txt,.epub,.pdf"
                        className="hidden"
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          e.stopPropagation()
                          const file = e.currentTarget.files?.[0]
                          if (file) handleAppendContent(book, file)
                          e.currentTarget.value = ''
                        }}
                      />
                      {/* 極簡單一選單掣（收埋換封面／追加／日曆／人物圖／刪除，還原書封美感） */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpenBookMenuId(openBookMenuId === book.id ? null : book.id)
                        }}
                        className="absolute top-2 right-2 p-1.5 rounded-full bg-black/45 hover:bg-black/70 text-white backdrop-blur-sm transition-opacity opacity-85 sm:opacity-0 sm:group-hover:opacity-100"
                        title="書本選項"
                        aria-label="書本選項"
                      >
                        {appendingBookId === book.id
                          ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          : <MoreHorizontal className="w-3.5 h-3.5" />
                        }
                      </button>
                    </div>
                    {/* 書本「···」下拉選單 */}
                    {openBookMenuId === book.id && (
                      <>
                        <div className="fixed inset-0 z-30" onClick={(e) => { e.stopPropagation(); setOpenBookMenuId(null) }} />
                        <div
                          className="relative z-40 mt-1.5 w-full min-w-[140px] rounded-xl bg-white border border-gray-200 shadow-xl p-1 text-xs"
                          style={{ animation: 'panel-in 140ms var(--ease-out) both' }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => { setOpenBookMenuId(null); setGraphBook(book) }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-amber-50 text-left text-gray-700"
                          >
                            <span>🎭</span><span>人物關係圖</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => { setOpenBookMenuId(null); setCalendarBook({ id: book.id, title: book.title }) }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-amber-50 text-left text-gray-700"
                          >
                            <span>📅</span><span>閱讀日曆</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => { setOpenBookMenuId(null); document.getElementById(`cover-img-${book.id}`)?.click() }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-amber-50 text-left text-gray-700"
                          >
                            <ImagePlus className="w-3.5 h-3.5 text-gray-500" /><span>更換封面</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => { setOpenBookMenuId(null); document.getElementById(`append-${book.id}`)?.click() }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-amber-50 text-left text-gray-700"
                          >
                            <FilePlus className="w-3.5 h-3.5 text-gray-500" /><span>追加下冊</span>
                          </button>
                          <div className="my-1 border-t border-gray-100" />
                          <button
                            type="button"
                            onClick={(e) => { setOpenBookMenuId(null); handleDeleteBook(book.id, e) }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-red-50 text-left text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" /><span>刪除書本</span>
                          </button>
                        </div>
                      </>
                    )}
                    {/* 書名 */}
                    <p className="mt-2.5 text-xs text-gray-800 font-semibold line-clamp-2 leading-snug">
                      {book.title}
                    </p>
                    {/* 進度文字 + 最後閱讀日期 */}
                    <div className="flex items-center justify-between mt-0.5">
                      <p className="text-[11px] text-gray-400">
                        {formatDate(book.lastReadDate)}
                      </p>
                      {book.currentIndex > 0 && (
                        <p className="text-[10px] text-gray-400 tabular-nums">
                          {progress}%
                        </p>
                      )}
                    </div>
                  </div>
                )
              }

              // 🎧 錄音文件夾入面：維持單一列表
              if (openFolder === 'audio') {
                return (
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-x-5 gap-y-8">
                    {audioBooks.map((book, i) => renderBookCard(book, i))}
                  </div>
                )
              }

              const booksWithCover = shelfBooks.filter(b => !!b.coverImage)
              const booksWithoutCover = shelfBooks.filter(b => !b.coverImage)
              const audioFolderCard = audioBooks.length > 0 ? (
                <div className="group cursor-pointer book-card-animate" onClick={() => setOpenFolder('audio')}>
                  <div className="relative w-full aspect-[2/3] rounded-lg overflow-hidden shadow-md group-hover:shadow-xl transition-shadow duration-200"
                    style={{ background: 'linear-gradient(160deg,#818cf8,#4f46e5)' }}>
                    <div className="absolute top-3 left-3 w-1/3 h-3 rounded-t-md" style={{ background: 'rgba(255,255,255,0.35)' }} />
                    <div className="absolute inset-x-3 top-6 bottom-3 rounded-md flex flex-col items-center justify-center gap-2"
                      style={{ background: 'rgba(255,255,255,0.18)', border: '1px solid rgba(255,255,255,0.35)' }}>
                      <span className="text-4xl">🎧</span>
                      <span className="text-white font-semibold text-sm">錄音</span>
                      <span className="text-white/80 text-xs">{audioBooks.length} 本</span>
                    </div>
                  </div>
                  <p className="mt-2.5 text-xs text-gray-800 font-semibold">🎧 錄音文件夾</p>
                  <p className="text-[11px] text-gray-400 mt-0.5">mp3 轉文字</p>
                </div>
              ) : null

              return (
                <div className="space-y-10">
                  {/* 第一類：有封面嘅書 */}
                  {(booksWithCover.length > 0 || (audioFolderCard && booksWithoutCover.length === 0)) && (
                    <section>
                      <div className="flex items-center gap-3 mb-4">
                        <h2 className="text-sm sm:text-base font-bold" style={{ color: '#2E2A26' }}>有封面</h2>
                        <span className="text-xs tabular-nums px-2 py-0.5 rounded-full" style={{ background: 'rgba(46,42,38,0.07)', color: '#7A6E63' }}>
                          {booksWithCover.length} 本
                        </span>
                        <div className="flex-1 h-px" style={{ background: 'rgba(46,42,38,0.10)' }} />
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-x-5 gap-y-8">
                        {audioFolderCard}
                        {booksWithCover.map((book, i) => renderBookCard(book, i))}
                      </div>
                    </section>
                  )}

                  {/* 第二類：未設封面嘅書 */}
                  {booksWithoutCover.length > 0 && (
                    <section>
                      <div className="flex items-center gap-3 mb-4">
                        <h2 className="text-sm sm:text-base font-bold" style={{ color: '#5C5449' }}>未設封面</h2>
                        <span className="text-xs tabular-nums px-2 py-0.5 rounded-full" style={{ background: 'rgba(46,42,38,0.07)', color: '#7A6E63' }}>
                          {booksWithoutCover.length} 本
                        </span>
                        <div className="flex-1 h-px" style={{ background: 'rgba(46,42,38,0.10)' }} />
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-x-5 gap-y-8">
                        {booksWithCover.length === 0 && audioFolderCard}
                        {booksWithoutCover.map((book, i) => renderBookCard(book, i))}
                      </div>
                    </section>
                  )}
                </div>
              )
            })()}
            </>
          )}
          </>
          )}

          {/* ── 今日分頁：閱讀冒險 ＋ 精神書房 ＋ 快速筆記 ＋ 每日練習 ＋ 温習 ＋ RSS ── */}
          {homeTab === 'today' && (
            <section className="space-y-6">
              <GamifyBar />
              <SpiritStudy refreshKey={completionTick} />
              <div className="grid gap-4 sm:grid-cols-2">
                {/* ✍️ 快速筆記：隨手記，即刻入温習循環 */}
                <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="quick-note" className="text-sm font-semibold text-gray-900">快速筆記</label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleQuickPasteNote}
                        className="px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-colors"
                        title="一鍵將剪貼簿內容（例如 Gemini 回覆）存入筆記"
                      >
                        📋 一鍵貼入
                      </button>
                      <a
                        href="/add"
                        className="px-2.5 py-1 rounded-full text-xs font-medium text-gray-600 bg-gray-100 hover:bg-gray-200 transition-colors"
                        title="打開獨立收筆記頁"
                      >
                        收錄頁 ↗
                      </a>
                    </div>
                  </div>
                  <textarea
                    id="quick-note"
                    value={quickNote}
                    onChange={e => setQuickNote(e.target.value)}
                    onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); handleQuickAddNote() } }}
                    placeholder="隨手寫低一個諗法，或者撳右上「一鍵貼入」收錄 Gemini 答案…"
                    rows={2}
                    className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none resize-none leading-relaxed placeholder:text-gray-500 focus:border-indigo-400 focus:bg-white transition-colors"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-gray-500">⌘/Ctrl + Enter 加入</span>
                    <button
                      onClick={handleQuickAddNote}
                      disabled={!quickNote.trim()}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Plus className="w-4 h-4" /> 加入
                    </button>
                  </div>
                  {quickNoteMsg && <p className="text-xs text-indigo-700">{quickNoteMsg}</p>}
                </div>
                {/* 每日練習入口 */}
                <button
                  onClick={() => setShowVocab(true)}
                  className="flex items-center gap-4 w-full p-4 rounded-2xl border border-gray-200 bg-white shadow-sm hover:border-indigo-300 transition-colors text-left"
                >
                  <span className="w-11 h-11 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center flex-shrink-0">
                    <Pencil className="w-5 h-5" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-gray-900">每日練習</span>
                    <span className="block text-xs text-gray-500 mt-0.5">1000 個常用英文單詞拼寫練習</span>
                  </span>
                </button>
              </div>
              {/* 温習熱圖：每日温習入口 */}
              <ReviewHeatmap
                onStart={handleOpenReviewBook}
                onManage={() => setShowReview(true)}
                refreshKey={reviewDue}
              />
              {/* RSS 訂閱文章 */}
              <FeedPanel onReadArticle={handleReadArticle} />
            </section>
          )}

          {/* ── 紀錄分頁：完書誌 ＋ 閱讀統計 ── */}
          {homeTab === 'records' && (
            <div className="space-y-8">
              <CompletionLog books={savedBooks} refreshKey={completionTick} />
              <section>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="text-lg sm:text-xl font-bold text-gray-900">閱讀統計</h2>
                  <div role="tablist" aria-label="統計類別" className="flex gap-1 bg-white/80 border border-gray-200 p-1 rounded-full">
                    {([['trend', '30 天趨勢'], ['heat', '閱讀熱圖'], ['speed', '閱讀速度']] as const).map(([k, label]) => (
                      <button
                        key={k}
                        role="tab"
                        aria-selected={statsTab === k}
                        onClick={() => setStatsTab(k)}
                        className={`px-3.5 py-1.5 rounded-full text-xs sm:text-sm transition-colors ${statsTab === k ? 'bg-[#2E2A26] text-[#FFFDF8] font-semibold shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {statsTab === 'trend' && <ReadingTrend />}
                {statsTab === 'heat' && <ReadingHeatmap />}
                {statsTab === 'speed' && <SpeedChart />}
              </section>
            </div>
          )}

          {/* ── 匯款中心分頁：上傳及管理匯款回覆模板 ── */}
          {homeTab === 'remittance' && <RemittanceCenter />}
        </div>
      ) : (
        <Reader
          sentences={sentences}
          bookTitle={bookTitle}
          bookId={bookId}
          initialIndex={currentIndex}
          readingGoal={readingGoal}
          chapters={activeChapters}
          progressOffset={columnReadOffset}
          recordCompletion={!readingArticleLink && !columnArticleKeyRef.current && bookId !== 'daily-review' && bookId !== 'external-reading' && !bookId.startsWith('article-')}
          onReset={handleReset}
          onArticleFinished={handleReaderArticleFinished}
          onOpenBook={handleOpenBookAtSentence}
          dedaoColumn={readerIsDedaoColumn}
        />
      )}
    </main>
  )
}
