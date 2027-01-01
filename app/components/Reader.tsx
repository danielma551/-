// 【閱讀器畫面】
// 這個文件負責：打開書後看到的主要閱讀頁面。
// 功能一覽：
//   - 一次顯示一句話（或一張圖片）
//   - 上一句 / 下一句按鈕，也支援鍵盤按鍵
//   - 頂部兩條進度條（每 13 句刷新一次）
//   - 全文搜索功能
//   - 到達今日目標後自動回首頁
//   - 按上下一句時手機震動（強度可在「顯示」設定裡調）
//   - 包含「顯示」「快捷鍵」「字體」三個設定入口

'use client'

import ReadSeal from './ReadSeal'
import { useState, useEffect, useRef, useMemo } from 'react'
import { ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Home, BookOpen, Target, CheckCircle, Check, Search, X, CloudRain, List, Music, VolumeX, Volume2, Network, SkipBack, SkipForward } from 'lucide-react'
import { fontStorage, shortcutsStorage, displayStorage, historyStorage, completionStorage, speedStorage, reviewStorage, bookReadingStorage, dailyGoalStorage, KeyboardShortcuts, DEFAULT_SHORTCUTS, DisplaySettings, DEFAULT_DISPLAY_SETTINGS, BookData, ChapterMark, ReviewNote } from '../utils/storage'
import { updateBookProgressInIDB, getAllBooksFromIDB, saveBookToIDB } from '../utils/bookDB'
import { proofreadLines } from '../utils/proofread'
import { listTracks, getTrackObjectURL } from '../utils/musicDB'
import { getBookAudio } from '../utils/bookAudioDB'
import { getBookPdf, saveBookPdf, deleteBookPdf } from '../utils/bookAttachDB'
import DocViewer from './DocViewer'
import SubwayLine, { chime } from './SubwayLine'
import WallpaperPanel from './WallpaperPanel'
import { loadWp, saveWp, presetUrl, getCustomImageUrl, WallpaperSettings, DEFAULT_WP } from '../utils/wallpapers'
import { computeStations, stationAt } from '../utils/stations'
import AudioKeysPanel from './AudioKeysPanel'
import { loadAudioKeys, comboOf, actionForCombo, prettyCombo, AudioKeyConfig } from '../utils/audioKeys'
import { saveFontToIDB, getFontFromIDB, clearFontFromIDB } from '../utils/fontDB'
import FontSelector from './FontSelector'
import KeyboardSettings from './KeyboardSettings'
import DisplaySettingsPanel from './DisplaySettings'
import DictionaryPanel from './DictionaryPanel'
import ContextModal from './ContextModal'
import SearchPanel from './SearchPanel'
import SearchSidebar, { SIDEBAR_WIDTH } from './SearchSidebar'
import ImagePopup from './ImagePopup'
import CharacterGraph from './CharacterGraph'
import BreathingOverlay from './BreathingOverlay'
import GlossaryCard from './GlossaryCard'
import { EXTERNAL_BOOK_ID, lookupGlossary, getGlossary } from '../utils/externalReading'
import { REVIEW_BOOK_ID, REVIEW_NOTE_PREFIX, parseReviewPage, isReviewedToday, splitSentences } from '../utils/reviewBook'
import { monsterForGoal, xpForGoal, gamifyStorage, fireConfetti, getStreak, levelForXP, getStreakMultiplier, getDailyChallenge, updateDailyChallenge, DailyChallenge } from '../utils/gamify'
import { spiritWorldStorage, MonsterLootResult } from '../utils/spiritWorld'

// 圖片句：EPUB 用 data:image/，網頁／微信文章用 img:https://…
const isImageSentence = (s: string | undefined): boolean =>
  !!s && (s.indexOf('data:image/') === 0 || s.indexOf('img:') === 0)
const imageSrc = (s: string): string => s.startsWith('img:') ? s.slice(4) : s

// 「空白句」判定：空字串、純空白（含全形/不換行/零寬空格）都當作要跳過的空句；
// 圖片句（data:image/）屬有效內容，不算空白。涵蓋 PARA_SEP 段落標記與舊書殘留的空句。
const isBlankSentence = (s: string | undefined): boolean => {
  if (!s) return true
  if (isImageSentence(s)) return false
  return s.replace(/[\s　 ​‌‍﻿]/g, '') === ''
}

interface ReaderProps {
  sentences: string[]
  bookTitle: string
  bookId: string
  initialIndex: number
  readingGoal: number
  chapters?: ChapterMark[]
  // 專欄文章用：呢個閱讀器只顯示文章一段（sentences 已經係文章 slice），
  // 儲存進度時要加返文章喺全書嘅起始位置
  progressOffset?: number
  // 只有真正書本先記錄入「完書誌」（文章、專欄、RSS、每日温習／外刊為 false）
  recordCompletion?: boolean
  onReset: () => void
  onArticleFinished?: () => void
  onOpenBook?: (book: BookData, sentenceIndex: number) => void
  // 只喺「得到相關專欄」先顯示已讀印章
  dedaoColumn?: boolean
}

// 💎 幸運加成：星火位置 + 獎勵類型
const LUCKY_SPARKS = [
  { dx: '-55px', dy: '-45px', color: '#fcd34d' },
  { dx: '50px',  dy: '-55px', color: '#fb923c' },
  { dx: '62px',  dy: '20px',  color: '#fbbf24' },
  { dx: '40px',  dy: '56px',  color: '#f87171' },
  { dx: '-50px', dy: '50px',  color: '#a78bfa' },
  { dx: '-65px', dy: '10px',  color: '#60a5fa' },
  { dx: '-20px', dy: '-62px', color: '#4ade80' },
  { dx: '22px',  dy: '-62px', color: '#fcd34d' },
]
const LUCKY_TYPES = [
  { emoji: '💎', label: '幸運降臨！', color: '#f59e0b', shadow: 'rgba(245,158,11,0.35)' },
  { emoji: '⚡', label: '閃電暴擊！', color: '#6366f1', shadow: 'rgba(99,102,241,0.35)' },
  { emoji: '🍀', label: '幸運草！',   color: '#22c55e', shadow: 'rgba(34,197,94,0.35)'  },
  { emoji: '⭐', label: '流星！',     color: '#f472b6', shadow: 'rgba(244,114,182,0.35)' },
]

const PAPER_GRAIN = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0.45  0 0 0 0 0.36  0 0 0 0 0.22  0 0 0 0.05 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>')}")`

const SHOW_QUEST_BAR = true as boolean   // 第二條（打怪征途）進度條：用戶要求加返

// 查詞彈窗「逐字／逐詞微調條」分詞：英文單詞與數字保持完整一格，漢字／假名逐隻拆開，標點保留作定位參考
interface PickerToken {
  text: string
  start: number
  end: number
  selectable: boolean
}

function tokenizeForPicker(sentence: string): PickerToken[] {
  const tokens: PickerToken[] = []
  const re = /[A-Za-z][A-Za-z'’\-]*|[0-9]+(?:\.[0-9]+)?|\s+|./gu
  let m: RegExpExecArray | null
  while ((m = re.exec(sentence)) !== null) {
    const text = m[0]
    if (/^\s+$/.test(text)) continue
    const selectable = /[A-Za-z0-9\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/u.test(text)
    tokens.push({ text, start: m.index, end: m.index + text.length, selectable })
  }
  return tokens
}

function findAdjacentSelectable(tokens: PickerToken[], fromIdx: number, dir: -1 | 1): number {
  for (let i = fromIdx + dir; i >= 0 && i < tokens.length; i += dir) {
    if (tokens[i].selectable) return i
  }
  return -1
}

function findInitialTokenRange(
  tokens: PickerToken[],
  sentence: string,
  word: string,
  anchorOffset?: number
): { start: number; end: number } | null {
  if (!tokens.length || !word) return null
  const cleanWord = word.trim()
  if (!cleanWord) return null
  // 搵距離觸控位置最近嘅一次出現，避免同字出現兩次時高亮錯位
  const lowerSent = sentence.toLowerCase()
  const lowerWord = cleanWord.toLowerCase()
  let bestPos = -1
  let bestDist = Infinity
  let from = 0
  while (from <= lowerSent.length - lowerWord.length) {
    const idx = lowerSent.indexOf(lowerWord, from)
    if (idx === -1) break
    const dist = anchorOffset !== undefined ? Math.abs(idx - anchorOffset) : idx
    if (dist < bestDist) {
      bestDist = dist
      bestPos = idx
    }
    from = idx + 1
  }
  if (bestPos < 0) return null
  const matchEnd = bestPos + cleanWord.length
  let start = -1
  let end = -1
  for (let i = 0; i < tokens.length; i++) {
    if (!tokens[i].selectable) continue
    if (tokens[i].end > bestPos && tokens[i].start < matchEnd) {
      if (start === -1) start = i
      end = i
    }
  }
  return start !== -1 ? { start, end } : null
}

// 達標後抽一條筆記重温（優先本輪未温／標記再重温 → 今日未温 → 全部筆記，唔主動改動 review-cycle-start）
function pickGoalReviewNote(excludeId?: string): { note: ReviewNote | null; total: number } {
  const valid = reviewStorage.getAll().filter(n => n.text.trim().length > 0)
  if (valid.length === 0) return { note: null, total: 0 }
  const notToday = valid.filter(n => !isReviewedToday(n))
  const cs = reviewStorage.getCycleStart()
  const unseen = notToday.filter(n => reviewStorage.unseenInCycle(n, cs))
  const basePool = unseen.length > 0 ? unseen : notToday.length > 0 ? notToday : valid
  const filtered = excludeId ? basePool.filter(n => n.id !== excludeId) : basePool
  const pool = filtered.length > 0 ? filtered : (excludeId ? valid.filter(n => n.id !== excludeId) : basePool)
  const finalPool = pool.length > 0 ? pool : valid
  return { note: finalPool[Math.floor(Math.random() * finalPool.length)], total: valid.length }
}

export default function Reader({ sentences, bookTitle, bookId, initialIndex, readingGoal, chapters, progressOffset = 0, recordCompletion = true, onReset, onArticleFinished, onOpenBook, dedaoColumn = false }: ReaderProps) {
  const [currentIndex, setCurrentIndex] = useState(initialIndex)
  const [startIndex, setStartIndex] = useState(initialIndex)
  const [goalCompleted, setGoalCompleted] = useState(false)
  // 遊戲化勝利資訊
  const [victory, setVictory] = useState<{ emoji: string; name: string; xp: number; earnedXP: number; multiplier: number; streak: number; todayKills: number; totalXP: number; loot?: MonsterLootResult } | null>(null)
  // 📝 達標兩階段過場：先顯示精簡勝利卡 → 接著由半屏滑出筆記逐句重温
  const [goalStage, setGoalStage] = useState<'idle' | 'victory' | 'victory-exit' | 'review' | 'review-exit'>('idle')
  const goalPendingActionRef = useRef<'rematch' | 'home'>('rematch')
  const goalStageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reviewSwipeStartYRef = useRef<number | null>(null)
  const [goalReviewNote, setGoalReviewNote] = useState<ReviewNote | null>(null)
  const [goalReviewIdx, setGoalReviewIdx] = useState(0)
  const [goalReviewDir, setGoalReviewDir] = useState<'next' | 'prev'>('next')
  const [goalReviewStatus, setGoalReviewStatus] = useState<'idle' | 'known' | 'again'>('idle')
  const [hasMultipleNotes, setHasMultipleNotes] = useState(false)
  const goalReviewSentences = useMemo(
    () => (goalReviewNote ? splitSentences(goalReviewNote.text) : []),
    [goalReviewNote]
  )
  // 💎 幸運加成：隨機觸發，顯示炫目卡片
  const [luckyReward, setLuckyReward] = useState<{ xp: number; emoji: string; label: string; color: string; shadow: string } | null>(null)
  const [luckyFading, setLuckyFading] = useState(false)
  const luckyBonusTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 📅 每日挑戰：初次從 localStorage 載入
  const [dailyChallenge, setDailyChallenge] = useState<DailyChallenge | null>(null)
  const [challengeDone, setChallengeDone] = useState(false)  // 本 session 剛完成 → 顯示慶祝
  const challengeDoneTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [articleCompleted, setArticleCompleted] = useState(false)
  const [fontFamily, setFontFamily] = useState('system-ui, -apple-system, sans-serif')
  // 等級 XP 顯示：初始讀 localStorage，XP 有變化時更新
  const [displayXP, setDisplayXP] = useState(() => gamifyStorage.get().xp)
  const [shortcuts, setShortcuts] = useState<KeyboardShortcuts>(DEFAULT_SHORTCUTS)
  const [displaySettings, setDisplaySettings] = useState<DisplaySettings>(DEFAULT_DISPLAY_SETTINGS)
  const [showSearch, setShowSearch] = useState(false)
  const [showGraph, setShowGraph] = useState(false)   // 閱讀時開啟人物關係圖
  const [showBreathing, setShowBreathing] = useState(false)   // 每 4 個循環出呼吸休息動畫
  const [glossaryCard, setGlossaryCard] = useState<{ word: string; note: string } | null>(null)   // 外刊：底部浮動詞解卡
  const [showSidebar, setShowSidebar] = useState(false)  // 預設收起：入閱讀唔主動彈出，需要時自己展開
  const [fadeVisible, setFadeVisible] = useState(true)
  const [animKey, setAnimKey] = useState(0)  // rise 模式：key 變化觸發 CSS 動畫
  // 揭頁過場：方向 + 舊句離場影子 + 快揭偵測
  const [animDir, setAnimDir] = useState<'up' | 'down' | 'none'>('up')
  const [exitGhost, setExitGhost] = useState<{ key: number; node: React.ReactNode; dir: 'up' | 'down' } | null>(null)
  const lastFlipRef = useRef(0)
  const ghostTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const RAPID_FLIP_MS = 230   // 兩次揭頁相隔少過呢個時間 = 快揭，唔播動畫
  const animSpeedMs = ({ slow: 480, normal: 340, fast: 220 } as const)[displaySettings.animationSpeed ?? 'normal']
  // 新句入場 class（按方向）；快揭／墨水屏／fade 模式唔加
  const sentenceInClass = (isEinkNow: boolean) =>
    (displaySettings.animationStyle ?? 'rise') === 'rise' && !isEinkNow && animDir !== 'none' ? `sentence-in-${animDir}` : ''
  // 舊句離場影子（疊喺新句位置，向上／下淡出）
  const renderExitGhost = (isEinkNow: boolean, pStyle: React.CSSProperties) => {
    if (isEinkNow || !exitGhost) return null
    return (
      <div aria-hidden style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', userSelect: 'none' }}>
        <p key={exitGhost.key} className={`sentence-out-${exitGhost.dir}`} style={{ ...pStyle, margin: 0, '--sentence-anim-speed': `${animSpeedMs}ms` } as React.CSSProperties}>
          {exitGhost.node}
        </p>
      </div>
    )
  }
  // 閱讀模式：'default'（現有樣式）或 'paper'（紙本質感）
  const [readerMode, setReaderMode] = useState<'default' | 'paper'>(() => {
    if (typeof window !== 'undefined') {
      return (localStorage.getItem('reader-mode') as 'default' | 'paper') || 'default'
    }
    return 'default'
  })
  // 墨水屏模式：關閉所有動畫、高對比黑白
  const [einkMode, setEinkMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('eink-mode') === 'true'
    }
    return false
  })
  const headerRef = useRef<HTMLElement>(null)
  // 下雨特效的開關狀態
  const [rainEnabled, setRainEnabled] = useState(true)
  // 🖼️ 壁紙（普通／紙本各一套；墨水屏唔顯示）
  const [wpDefault, setWpDefault] = useState<WallpaperSettings>(DEFAULT_WP)
  const [wpPaper, setWpPaper] = useState<WallpaperSettings>(DEFAULT_WP)
  const [wpCustomUrl, setWpCustomUrl] = useState<string | null>(null)
  const [showWpPanel, setShowWpPanel] = useState(false)
  useEffect(() => { setWpDefault(loadWp('default')); setWpPaper(loadWp('paper')); getCustomImageUrl().then(setWpCustomUrl) }, [])
  // Canvas 元素的引用
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // requestAnimationFrame 的 ID，用於清除動畫
  const rainAnimRef = useRef<number | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<number[]>([])
  // 上下文預覽：點擊搜索結果後顯示，不直接跳句
  const [contextPreviewIndex, setContextPreviewIndex] = useState<number | null>(null)
  // 墨水屏自適應字體大小
  const [einkAutoFontSize, setEinkAutoFontSize] = useState(80)
  // 注釋彈窗
  const [showAnnotation, setShowAnnotation] = useState(false)
  const measureDivRef = useRef<HTMLDivElement>(null)
  // 墨水屏模式：⋯ 設定選單
  const [showEinkMenu, setShowEinkMenu] = useState(false)
  // 循環提示：進入新循環時短暫顯示
  const [cycleToast, setCycleToast] = useState<string | null>(null)
  const cycleToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const prevCycleIdxRef = useRef<number>(-1)
  // 📝 筆記儲存狀態（沿用舊變數名，儲存目標已改為自己網站嘅每日温習卡庫）
  const [flomoStatus, setFlomoStatus] = useState<'idle' | 'sending' | 'ok' | 'error'>('idle')
  // 🌿 Flomo 暫存區：逐句加入，最後一起發
  const [flomoBuffer, setFlomoBuffer] = useState<string[]>([])
  const [flomoAddFlash, setFlomoAddFlash] = useState(false)
  const [showFlomoNPicker, setShowFlomoNPicker] = useState(false)
  // 預覽模態框：null = 關閉，有內容 = 顯示預覽
  const [flomoPreview, setFlomoPreview] = useState<string[] | null>(null)
  // 章節目錄側邊欄
  const [showToc, setShowToc] = useState(false)
  // 閱讀速度追蹤：session 開始時間 + 開始句子 index
  const sessionStartRef = useRef<{ time: number; index: number }>({ time: Date.now(), index: initialIndex })
  // 最新 currentIndex 的 ref（讓 unmount 清理函數能讀到最新值）
  const currentIndexRef = useRef(initialIndex)
  // 速度計時：只計算 Tab 可見期間的時間，排除鎖屏/切Tab
  const activeTimeRef = useRef(0)          // 累計有效毫秒
  const lastVisibleRef = useRef(Date.now()) // 最後一次進入前台的時間
  // 背景音樂
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const musicUrlRef = useRef<string | null>(null)
  const [musicEnabled, setMusicEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true
    const saved = localStorage.getItem('reader-music-enabled')
    return saved === null ? true : saved === 'true'   // 預設開啟
  })
  const [musicVolume, setMusicVolume] = useState<number>(() => {
    if (typeof window === 'undefined') return 0.4
    return parseFloat(localStorage.getItem('reader-music-volume') ?? '0.4')
  })
  const musicEnabledRef = useRef(true)
  useEffect(() => { musicEnabledRef.current = musicEnabled }, [musicEnabled])
  const [showVolumeSlider, setShowVolumeSlider] = useState(false)
  const [hasMusicFile, setHasMusicFile] = useState(false)
  const [musicCurrentTime, setMusicCurrentTime] = useState(0)
  const [musicDuration, setMusicDuration] = useState(0)
  // 播放清單（支援上傳檔案 + YouTube）
  const trackListRef = useRef<import('../utils/musicDB').MusicTrack[]>([])
  const trackIdxRef = useRef(0)
  const [trackName, setTrackName] = useState('')
  const [trackCount, setTrackCount] = useState(0)
  const [trackListState, setTrackListState] = useState<import('../utils/musicDB').MusicTrack[]>([])
  const [curTrackIdx, setCurTrackIdx] = useState(0)
  const [showTrackPicker, setShowTrackPicker] = useState(false)
  const ytPlayerRef = useRef<any>(null)              // YouTube IFrame 播放器
  const ytMountRef = useRef<HTMLDivElement>(null)    // YT 容器：只由 React 管理外層，內層由 YT 換成 iframe
  const currentKindRef = useRef<'file' | 'youtube'>('file')
  const musicVolumeRef = useRef(0.4)
  // 🎧 書本錄音（由 mp3 轉錄嘅書）：入閱讀自動播放
  const bookAudioRef = useRef<HTMLAudioElement | null>(null)
  const bookAudioActiveRef = useRef(false)
  const [hasBookAudio, setHasBookAudio] = useState(false)
  const [bookAudioPlaying, setBookAudioPlaying] = useState(false)
  const [bookAudioTime, setBookAudioTime] = useState(0)
  const [bookAudioDur, setBookAudioDur] = useState(0)
  const bookAudioTimesRef = useRef<number[]>([])
  // 🔗 跟讀模式：文字跟住錄音自動揭；手動揭頁時錄音跳去嗰句
  const [followAudio, setFollowAudio] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true
    return localStorage.getItem('book-audio-follow') !== 'false'
  })
  const followAudioRef = useRef(followAudio)
  useEffect(() => { followAudioRef.current = followAudio; try { localStorage.setItem('book-audio-follow', String(followAudio)) } catch {} }, [followAudio])
  const followTickRef = useRef<((t: number) => void) | null>(null)
  const autoNavRef = useRef(false)          // 呢次換句係跟讀自動做嘅（唔好反過嚟 seek 錄音）
  const manualSeekUntilRef = useRef(0)      // 手動揭頁後短時間內唔好自動揭（避免彈來彈去）
  const AUDIO_RATES = [0.75, 1, 1.25, 1.5, 1.75, 2]
  const [bookAudioRate, setBookAudioRate] = useState(1)
  const [showAudioKeys, setShowAudioKeys] = useState(false)
  // 🪄 DeepSeek 校對（已轉錄嘅錄音書）
  const [proofing, setProofing] = useState<{ done: number; total: number } | null>(null)
  const [proofMsg, setProofMsg] = useState('')
  const [audioKeys, setAudioKeys] = useState<AudioKeyConfig>(() => loadAudioKeys())
  // 📄 參考 PDF（每本書可附一份，喺側邊睇）
  const [pdfDoc, setPdfDoc] = useState<{ blob: Blob; name: string } | null>(null)
  const [showPdf, setShowPdf] = useState(false)
  const pdfInputRef = useRef<HTMLInputElement | null>(null)
  const [winW, setWinW] = useState(1200)
  const [winH, setWinH] = useState(800)
  // 📱 手機橫屏：闊過高、高度矮 → 頂欄收埋，閱讀區用盡成個螢幕
  const isLandscapePhone = winW > winH && winH <= 500
  const [landHdr, setLandHdr] = useState(false)
  useEffect(() => { if (!isLandscapePhone) setLandHdr(false) }, [isLandscapePhone])
  // 橫屏收埋頂欄時，進度條仍然顯示 → 量佢高度，閱讀區讓位
  const [landHudH, setLandHudH] = useState(0)
  useEffect(() => {
    if (!isLandscapePhone) { setLandHudH(0); return }
    const el = headerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => { if (!el.classList.contains('land-compact')) return; setLandHudH(el.offsetHeight) }
    const ro = new ResizeObserver(measure); ro.observe(el); measure()
    return () => ro.disconnect()
  }, [isLandscapePhone, landHdr])
  useEffect(() => {
    const on = () => { setWinW(window.innerWidth); setWinH(window.innerHeight) }
    on(); window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])

  useEffect(() => {
    if (goalStageTimerRef.current) {
      clearTimeout(goalStageTimerRef.current)
      goalStageTimerRef.current = null
    }
    setCurrentIndex(initialIndex)
    setStartIndex(initialIndex)
    setGoalCompleted(false)
    setVictory(null)
    setGoalStage('idle')
    setGoalReviewNote(null)
    setGoalReviewIdx(0)
    setGoalReviewStatus('idle')
    passedCheckpoints.current = new Set()   // 重置檢查點旗仔
  }, [initialIndex])

  useEffect(() => {
    return () => {
      if (goalStageTimerRef.current) clearTimeout(goalStageTimerRef.current)
    }
  }, [])

  // 安全網：若 currentIndex 落在空白句（PARA_SEP 段落標記或分句殘留的空句）上，自動跳到最近有效句
  useEffect(() => {
    if (isBlankSentence(sentences[currentIndex])) {
      let next = currentIndex + 1
      while (next < sentences.length && isBlankSentence(sentences[next])) next++
      if (next < sentences.length) { setCurrentIndex(next); return }
      let prev = currentIndex - 1
      while (prev >= 0 && isBlankSentence(sentences[prev])) prev--
      if (prev >= 0) setCurrentIndex(prev)
    }
  }, [currentIndex, sentences])

  // 換句時自動關閉外刊詞解卡
  useEffect(() => { setGlossaryCard(null) }, [currentIndex])

  // 下雨特效動畫（eink 模式下強制關閉）
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    // 關閉時清除畫布並停止動畫（eink 模式也視為關閉）
    if (!rainEnabled || einkMode) {
      if (rainAnimRef.current) cancelAnimationFrame(rainAnimRef.current)
      const ctx = canvas.getContext('2d')
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
      return
    }
    // 設定畫布尺寸為全螢幕
    canvas.width = window.innerWidth
    canvas.height = window.innerHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    // 初始化每一條雨滴（斜角線段，有遠近大小差異）
    interface Drop { x: number; y: number; len: number; speed: number; width: number; opacity: number }
    const angle = 0.25 // 斜角弧度（約 14 度）
    // 紙本模式：雨絲少一半、改暖灰、好淡（唔好似紙張刮花）
    const paperRain = readerMode === 'paper'
    const rgb = paperRain ? '168, 150, 118' : '200, 230, 255'
    const opMul = paperRain ? 0.28 : 1
    const drops: Drop[] = Array.from({ length: Math.floor(canvas.width / (paperRain ? 28 : 14)) }, () => ({
      x: Math.random() * (canvas.width + 200) - 100,
      y: Math.random() * canvas.height - canvas.height,
      len: Math.random() * 30 + 10,   // 長度差異模擬遠近感
      speed: Math.random() * 5 + 3,
      width: Math.random() * 1.2 + 0.4, // 粗細差異
      opacity: Math.random() * 0.5 + 0.2
    }))
    // 每一幀：清除畫布，用漸變（頭亮尾透明）畫出斜向雨滴
    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      for (const drop of drops) {
        const dx = Math.sin(angle) * drop.len
        const dy = Math.cos(angle) * drop.len
        // 建立從頭（亮）到尾（透明）的線性漸變
        const grad = ctx.createLinearGradient(drop.x, drop.y, drop.x + dx, drop.y + dy)
        grad.addColorStop(0, `rgba(${rgb}, ${drop.opacity * opMul})`)
        grad.addColorStop(1, `rgba(${rgb}, 0)`)
        ctx.beginPath()
        ctx.moveTo(drop.x, drop.y)
        ctx.lineTo(drop.x + dx, drop.y + dy)
        ctx.lineWidth = drop.width
        ctx.strokeStyle = grad
        ctx.stroke()
        drop.x += Math.sin(angle) * drop.speed
        drop.y += Math.cos(angle) * drop.speed
        // 超出底部或右側後重置到頂部
        if (drop.y > canvas.height || drop.x > canvas.width + 100) {
          drop.y = -drop.len - Math.random() * 100
          drop.x = Math.random() * (canvas.width + 200) - 200
        }
      }
      rainAnimRef.current = requestAnimationFrame(draw)
    }
    draw()
    // 視窗縮放時更新畫布尺寸
    const handleResize = () => { canvas.width = window.innerWidth; canvas.height = window.innerHeight }
    window.addEventListener('resize', handleResize)
    return () => {
      if (rainAnimRef.current) cancelAnimationFrame(rainAnimRef.current)
      window.removeEventListener('resize', handleResize)
    }
  }, [rainEnabled, einkMode, readerMode])


  // ── 墨水屏自適應字體大小：binary search ──
  // 每次換句子就重新計算最大能填滿屏幕的字體大小
  // 使用 effectiveSentence（已合併注尾碎片），確保量尺字數與顯示字數一致
  useEffect(() => {
    if (!einkMode) return
    const sentence = sentences[currentIndex]
    if (!sentence || isImageSentence(sentence)) return
    const measure = measureDivRef.current
    if (!measure) return

    // textFontFamily 邏輯（與下方 const 保持一致）
    const resolvedFont = fontFamily.includes(',')
      ? fontFamily
      : `"${fontFamily}", system-ui, -apple-system, sans-serif`

    // 可用寬高：動態量取 header 真實高度，再加 padding buffer
    // main area: padding 8px top+bottom = 16px
    // inner container: padding 24px top+bottom = 48px
    // 額外 buffer: 20px 防止邊緣截字
    const headerH = isLandscapePhone ? 0 : (headerRef.current?.offsetHeight ?? 100)
    const availW = window.innerWidth - 64   // 左右 padding：main(12) + container(20) = 32px × 2
    const availH = window.innerHeight - headerH - 84  // header + 16 + 48 + 20 buffer

    // 計算有效顯示文字（含注尾碎片）：與 effectiveSentence 邏輯保持一致
    let displayText = sentence
    const nextIdx = currentIndex + 1
    if (nextIdx < sentences.length && isImageSentence(sentences[nextIdx])) {
      let tail = ''; let i = nextIdx + 1
      while (i < sentences.length) {
        const s = sentences[i]
        if (isImageSentence(s)) break
        if (s.length > 8) break
        tail += s; i++
      }
      displayText = sentence + tail
    }

    // 設定量尺樣式（與正式顯示一致）
    measure.style.width = `${availW}px`
    measure.style.fontFamily = resolvedFont
    measure.style.whiteSpace = 'pre-wrap'
    measure.style.wordBreak = 'break-word'
    measure.style.lineHeight = '1.5'
    measure.textContent = displayText

    // Binary search：找最大符合的 px
    let lo = 16, hi = 240
    while (lo < hi - 1) {
      const mid = Math.floor((lo + hi) / 2)
      measure.style.fontSize = `${mid}px`
      // 高度不超過可用高度的 82%（保留呼吸空間，防止截字）
      if (measure.scrollHeight <= availH * 0.82) {
        lo = mid
      } else {
        hi = mid
      }
    }
    setEinkAutoFontSize(lo)
  }, [currentIndex, einkMode, sentences, fontFamily, isLandscapePhone])

  useEffect(() => {
    const loadSavedFont = async () => {
      try {
        const saved = await getFontFromIDB()
        if (saved) {
          // 有上傳過的自定義字體：從 IDB 載入字型檔
          const isFontLoaded = Array.from(document.fonts.values()).some(
            font => font.family === saved.fontFamily
          )
          if (!isFontLoaded) {
            const fontFace = new FontFace(saved.fontFamily, `url(${saved.fontData})`)
            const loadedFace = await fontFace.load()
            document.fonts.add(loadedFace)
            await document.fonts.load(`16px "${saved.fontFamily}"`)
          }
          setFontFamily(saved.fontFamily)
        } else {
          // 無自定義字體：改從 localStorage 讀取系統字體選擇
          const savedFont = fontStorage.getFont()
          if (savedFont) setFontFamily(savedFont.fontFamily)
        }
      } catch (error) {
        console.error('Failed to load saved custom font:', error)
        const savedFont = fontStorage.getFont()
        if (savedFont) setFontFamily(savedFont.fontFamily)
      }
    }

    loadSavedFont()
    
    const savedShortcuts = shortcutsStorage.getShortcuts()
    setShortcuts(savedShortcuts)

    const savedDisplaySettings = displayStorage.getSettings()
    setDisplaySettings(savedDisplaySettings)

    // 載入每日挑戰
    setDailyChallenge(getDailyChallenge())
  }, [])

  useEffect(() => {
    if (readingGoal > 0) {
      const sentencesRead = countStops(startIndex, currentIndex)
      if (sentencesRead >= readingGoal && !goalCompleted) {
        setGoalCompleted(true)
        // 遊戲化：擊敗怪物 → 記錄 XP（加連打卡倍數）+ 擊殺
        const monster = monsterForGoal(readingGoal)
        const streak = getStreak()
        const multiplier = getStreakMultiplier(streak)
        const baseXP = xpForGoal(readingGoal)   // 按實際句數計算，不再用固定 monster.xp
        const earnedXP = Math.round(baseXP * multiplier)
        gamifyStorage.addXP(earnedXP)
        gamifyStorage.recordKill(monster.id)
        // 🎁 戰利品掉落（靈氣 + 稀有藏書印章 / 靈氣寶箱）
        const loot = spiritWorldStorage.rollMonsterLoot(monster.id)
        // 📝 每次達標預先抽好一條筆記，待結算後由半屏抽屜逐句重温（「每日温習」本身已係重温故跳過）
        if (bookId !== REVIEW_BOOK_ID) {
          const picked = pickGoalReviewNote()
          setGoalReviewNote(picked.note)
          setGoalReviewIdx(0)
          setGoalReviewDir('next')
          setGoalReviewStatus('idle')
          setHasMultipleNotes(picked.total > 1)
        } else {
          setGoalReviewNote(null)
          setGoalReviewIdx(0)
          setGoalReviewStatus('idle')
          setHasMultipleNotes(false)
        }
        // 每日挑戰：更新「擊殺怪獸」進度
        const updatedCh = updateDailyChallenge('kill_monsters', 1)
        setDailyChallenge({ ...updatedCh })
        if (updatedCh.completed && !dailyChallenge?.completed) {
          setChallengeDone(true)
          if (challengeDoneTimer.current) clearTimeout(challengeDoneTimer.current)
          challengeDoneTimer.current = setTimeout(() => setChallengeDone(false), 4000)
        }
        // 戰果任何模式都顯示（墨水屏用靜態無動畫版本）；彩帶只在非墨水屏模式
        const totalXP = gamifyStorage.get().xp
        setDisplayXP(totalXP)
        setVictory({ emoji: monster.emoji, name: monster.name, xp: baseXP, earnedXP, multiplier, streak, todayKills: gamifyStorage.getTodayKills(), totalXP, loot })
        setGoalStage('victory')
        if (!einkMode) fireConfetti(120)
      }
    }
  }, [currentIndex, startIndex, readingGoal, goalCompleted, onReset, einkMode, bookId])

  // 讀到最後一句：觸發完成畫面；只有真正書本先寫入「完書誌」（文章／專欄／RSS／每日温習／外刊唔記）
  useEffect(() => {
    if (sentences.length > 0 && currentIndex === sentences.length - 1 && !articleCompleted) {
      setArticleCompleted(true)
      if (recordCompletion && bookId !== REVIEW_BOOK_ID && bookId !== EXTERNAL_BOOK_ID && !bookId.startsWith('article-')) {
        completionStorage.record(bookTitle, bookId)
      }
      if (onArticleFinished) onArticleFinished()
    }
  }, [currentIndex, sentences.length, onArticleFinished, articleCompleted, bookTitle, bookId, recordCompletion])

  useEffect(() => {
    if (bookId) {
      updateBookProgressInIDB(bookId, currentIndex + progressOffset)
    }
  }, [currentIndex, bookId, progressOffset])

  // 背景音樂：載入 IDB，自動播放，unmount 時停止並釋放 URL
  useEffect(() => {
    let cancelled = false
    let ytPollTimer: ReturnType<typeof setInterval> | null = null
    const audio = new Audio()
    audio.volume = parseFloat(localStorage.getItem('reader-music-volume') ?? '0.4')
    musicVolumeRef.current = audio.volume
    audioRef.current = audio
    audio.addEventListener('timeupdate', () => setMusicCurrentTime(audio.currentTime))
    audio.addEventListener('durationchange', () => setMusicDuration(audio.duration || 0))
    audio.addEventListener('loadedmetadata', () => setMusicDuration(audio.duration || 0))
    audio.addEventListener('ended', () => { loadTrack(trackIdxRef.current + 1, true) })

    // 載入 YouTube IFrame API（只載一次）
    const ensureYT = (): Promise<void> => new Promise(resolve => {
      const w = window as any
      if (w.YT && w.YT.Player) { resolve(); return }
      if (!document.getElementById('yt-iframe-api')) {
        const tag = document.createElement('script')
        tag.id = 'yt-iframe-api'
        tag.src = 'https://www.youtube.com/iframe_api'
        document.body.appendChild(tag)
      }
      const iv = setInterval(() => { if (w.YT && w.YT.Player) { clearInterval(iv); resolve() } }, 150)
    })
    const createYT = (): Promise<void> => new Promise(async resolve => {
      await ensureYT()
      if (cancelled) { resolve(); return }
      const w = window as any
      // ⚠️ 唔可以將 React 自己 render 嘅節點交給 YT.Player：
      // YT 會用 iframe 直接替換該節點，React 仍然以為舊節點喺原位，
      // 之後插入面板／目錄就會拋 insertBefore NotFoundError。
      // 所以只交出我哋自己 createElement 嘅內層 div，外層容器留返俾 React。
      const host = ytMountRef.current
      if (!host) { resolve(); return }
      const el = document.createElement('div')
      host.appendChild(el)
      ytPlayerRef.current = new w.YT.Player(el, {
        height: '1', width: '1',
        playerVars: { autoplay: 0, controls: 0, disablekb: 1, playsinline: 1 },
        events: {
          onReady: () => resolve(),
          onStateChange: (e: any) => {
            if (e.data === w.YT.PlayerState.ENDED) {
              const list = trackListRef.current
              if (list.length === 1) { ytPlayerRef.current?.seekTo(0); ytPlayerRef.current?.playVideo() }
              else loadTrack(trackIdxRef.current + 1, true)
            }
          },
        },
      })
    })
    const startYtPoll = () => {
      if (ytPollTimer) clearInterval(ytPollTimer)
      ytPollTimer = setInterval(() => {
        const p = ytPlayerRef.current
        if (p && p.getCurrentTime) { setMusicCurrentTime(p.getCurrentTime() || 0); setMusicDuration(p.getDuration() || 0) }
      }, 500)
    }
    const stopYtPoll = () => { if (ytPollTimer) { clearInterval(ytPollTimer); ytPollTimer = null } }

    // 載入第 i 首（會 wrap），autoplay=係咪即刻播
    const loadTrack = async (i: number, autoplay: boolean) => {
      const list = trackListRef.current
      if (list.length === 0) return
      const idx = ((i % list.length) + list.length) % list.length
      trackIdxRef.current = idx
      const t = list[idx]
      setTrackName(t.name.replace(/\.[^.]+$/, ''))
      setCurTrackIdx(idx)
      try { localStorage.setItem('reader-music-track-id', t.id) } catch {}
      if (t.kind === 'youtube' && t.youtubeId) {
        currentKindRef.current = 'youtube'
        audio.pause()
        if (!ytPlayerRef.current) await createYT()
        if (cancelled || !ytPlayerRef.current) return
        try { ytPlayerRef.current.setVolume(Math.round(musicVolumeRef.current * 100)) } catch {}
        if (autoplay) ytPlayerRef.current.loadVideoById(t.youtubeId)
        else ytPlayerRef.current.cueVideoById?.(t.youtubeId)
        startYtPoll()
      } else {
        currentKindRef.current = 'file'
        stopYtPoll()
        try { ytPlayerRef.current?.pauseVideo?.() } catch {}
        const url = await getTrackObjectURL(t.id)
        if (cancelled || !url) return
        if (musicUrlRef.current) URL.revokeObjectURL(musicUrlRef.current)
        musicUrlRef.current = url
        audio.src = url
        audio.loop = list.length === 1
        if (autoplay) audio.play().catch(() => {})
      }
    }
    loadTrackRef.current = loadTrack

    // iPad/Safari：重新入閱讀器時，新 audio 的 play() 可能被當成自動播放而 block。
    // 等用戶第一次觸碰（通常係翻頁）就即刻恢復，避免「第二次入去冇聲」。
    const resumeMusic = () => {
      if (!musicEnabledRef.current) return
      if (currentKindRef.current === 'youtube') {
        try {
          const p = ytPlayerRef.current
          if (p && p.getPlayerState && p.getPlayerState() !== 1) p.playVideo?.()
        } catch {}
      } else {
        const a = audioRef.current
        if (a && a.paused && a.src) a.play().catch(() => {})
      }
    }
    document.addEventListener('pointerdown', resumeMusic, true)
    document.addEventListener('touchstart', resumeMusic, true)
    const onVisible = () => { if (document.visibilityState === 'visible') resumeMusic() }
    document.addEventListener('visibilitychange', onVisible)

    listTracks().then(list => {
      if (cancelled || list.length === 0) return
      trackListRef.current = list
      setTrackListState(list)
      setTrackCount(list.length)
      setHasMusicFile(true)
      const enabled = localStorage.getItem('reader-music-enabled')
      const savedId = localStorage.getItem('reader-music-track-id')
      const startIdx = Math.max(0, list.findIndex(t => t.id === savedId))
      loadTrack(startIdx, (enabled === null || enabled === 'true') && !bookAudioActiveRef.current)   // 有書本錄音就唔自動播背景音樂
    })
    return () => {
      cancelled = true
      document.removeEventListener('pointerdown', resumeMusic, true)
      document.removeEventListener('touchstart', resumeMusic, true)
      document.removeEventListener('visibilitychange', onVisible)
      stopYtPoll()
      if (audioRef.current) { audioRef.current.pause(); audioRef.current = null }
      if (musicUrlRef.current) { URL.revokeObjectURL(musicUrlRef.current); musicUrlRef.current = null }
      try { ytPlayerRef.current?.destroy?.() } catch {}
      ytPlayerRef.current = null
      // 清走 YT 換入嘅 iframe（外層容器本身由 React 移除）
      try { ytMountRef.current?.replaceChildren() } catch {}
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 🎧 載入書本錄音並自動播放（同時暫停背景音樂）
  useEffect(() => {
    let cancelled = false
    let url: string | null = null
    getBookAudio(bookId).then(a => {
      if (cancelled || !a) return
      bookAudioActiveRef.current = true
      try { audioRef.current?.pause() } catch {}
      try { ytPlayerRef.current?.pauseVideo?.() } catch {}
      url = URL.createObjectURL(a.blob)
      const au = new Audio(url)
      au.preload = 'auto'
      bookAudioRef.current = au
      bookAudioTimesRef.current = Array.isArray(a.times) ? a.times : []
      const savedRate = parseFloat(localStorage.getItem('book-audio-rate') || '1')
      if (isFinite(savedRate) && savedRate > 0) { au.playbackRate = savedRate; au.defaultPlaybackRate = savedRate; setBookAudioRate(savedRate) }
      // 續播位置：上次播到邊就由邊度開始；冇記錄就由當前句嘅時間戳開始
      const posKey = 'book-audio-pos:' + bookId
      const saved = parseFloat(localStorage.getItem(posKey) || '')
      const startAt = isFinite(saved) && saved > 0
        ? saved
        : (Array.isArray(a.times) && a.times[currentIndexRef.current] ? a.times[currentIndexRef.current] : 0)
      let lastSave = 0
      const savePos = (force = false) => {
        const now = Date.now()
        if (!force && now - lastSave < 2000) return
        lastSave = now
        try { localStorage.setItem(posKey, String(au.currentTime || 0)) } catch {}
      }
      au.addEventListener('timeupdate', () => { setBookAudioTime(au.currentTime); savePos(); followTickRef.current?.(au.currentTime) })
      au.addEventListener('play', () => setBookAudioPlaying(true))
      au.addEventListener('pause', () => { setBookAudioPlaying(false); savePos(true) })
      au.addEventListener('ended', () => {
        setBookAudioPlaying(false)
        try { localStorage.removeItem(posKey) } catch {}   // 播完：下次由頭開始
      })
      au.addEventListener('loadedmetadata', () => {
        setBookAudioDur(au.duration || 0)
        if (startAt > 0 && startAt < (au.duration || Infinity) - 1) {
          au.currentTime = startAt
          setBookAudioTime(startAt)
        }
        if (!cancelled) au.play().catch(() => { /* 瀏覽器擋自動播：顯示播放掣等用戶撳 */ })
      }, { once: true })
      setHasBookAudio(true)
    })
    return () => {
      cancelled = true
      bookAudioActiveRef.current = false
      if (bookAudioRef.current) {
        try { if (!bookAudioRef.current.ended) localStorage.setItem('book-audio-pos:' + bookId, String(bookAudioRef.current.currentTime || 0)) } catch {}
        bookAudioRef.current.pause(); bookAudioRef.current = null
      }
      if (url) URL.revokeObjectURL(url)
      setHasBookAudio(false); setBookAudioPlaying(false); setBookAudioTime(0); setBookAudioDur(0)
    }
  }, [bookId])

  // 載入呢本書嘅參考 PDF（上次開住就自動再開）
  useEffect(() => {
    let cancelled = false
    setPdfDoc(null); setShowPdf(false)
    getBookPdf(bookId).then(p => {
      if (cancelled || !p) return
      setPdfDoc({ blob: p.blob, name: p.name })
      if (localStorage.getItem('pdf-open:' + bookId) === 'true') setShowPdf(true)
    })
    return () => { cancelled = true }
  }, [bookId])
  const setPdfOpen = (v: boolean) => {
    setShowPdf(v)
    try { localStorage.setItem('pdf-open:' + bookId, String(v)) } catch {}
  }
  const handlePdfPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (/\.doc$/i.test(f.name)) { alert('舊版 Word（.doc）唔支援，請喺 Word「另存新檔」做 .docx 再試'); return }
    const okType = /\.(pdf|docx)$/i.test(f.name) || f.type === 'application/pdf' || f.type.includes('wordprocessingml')
    if (!okType) { alert('請揀 PDF 或 Word（.docx）檔案'); return }
    await saveBookPdf({ bookId, blob: f, name: f.name, savedAt: Date.now() })
    try { localStorage.removeItem('pdf-scroll:' + bookId) } catch {}
    setPdfDoc({ blob: f, name: f.name })
    setPdfOpen(true)
    // 同步收入講稿庫（背景做，唔阻住閱讀）
    import('../utils/pdfLib').then(m => m.syncAttachmentsToLibrary({ [bookId]: bookTitle })).catch(() => {})
  }
  const removePdf = async () => {
    if (!confirm('移除呢本書嘅參考檔？')) return
    await deleteBookPdf(bookId)
    try { localStorage.removeItem('pdf-scroll:' + bookId) } catch {}
    setPdfDoc(null); setPdfOpen(false)
  }
  const pdfWide = winW >= 900
  const pdfPanelW = pdfWide ? Math.min(Math.round(winW * 0.46), 760) : winW
  const pdfOffset = showPdf && pdfDoc && pdfWide ? pdfPanelW : 0   // 正文同左下控件要讓位

  // 跟讀：錄音播到邊句，畫面就揭到邊句
  followTickRef.current = (t: number) => {
    if (!followAudioRef.current || Date.now() < manualSeekUntilRef.current) return
    const times = bookAudioTimesRef.current
    if (!times.length) return
    let lo = 0, hi = Math.min(times.length, sentences.length) - 1, ans = 0
    while (lo <= hi) { const m = (lo + hi) >> 1; if (times[m] <= t + 0.15) { ans = m; lo = m + 1 } else hi = m - 1 }
    const cur = currentIndexRef.current
    if (ans === cur) return
    autoNavRef.current = true
    triggerFade(() => setCurrentIndex(ans), ans > cur ? 'up' : 'down')
    if (ans > cur) recordAdvance(ans)
  }
  // 手動揭頁（← → 或撳屏幕）→ 錄音跳去嗰句
  useEffect(() => {
    if (autoNavRef.current) { autoNavRef.current = false; return }
    const au = bookAudioRef.current
    if (!au || !followAudioRef.current) return
    const t = bookAudioTimesRef.current[currentIndex]
    if (typeof t === 'number' && Math.abs(au.currentTime - t) > 0.6) {
      manualSeekUntilRef.current = Date.now() + 900
      au.currentTime = Math.max(0, t)
      setBookAudioTime(t)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex])

  const proofreadThisBook = async () => {
    if (proofing) return
    const key = localStorage.getItem('deepseek-api-key') || ''
    if (!key) { alert('未設定 DeepSeek key：請到書架右上角「Vision OCR」設定'); return }
    if (!confirm('用 DeepSeek AI 校對成本書嘅錯別字？\n只會改錯字同聽錯嘅詞，唔會改寫，句數唔變（錄音對應照舊）。')) return
    try {
      const books = await getAllBooksFromIDB()
      const book = books.find(b => b.id === bookId)
      if (!book) return
      setProofing({ done: 0, total: 1 })
      const r = await proofreadLines(book.sentences, key, (done, total) => setProofing({ done, total }))
      const updated = { ...book, sentences: r.lines, currentIndex: currentIndexRef.current }
      await saveBookToIDB(updated)
      onOpenBook?.(updated, currentIndexRef.current)   // 即時換上校對後嘅文字，停喺同一句
      setProofMsg(r.failedBatches ? `🪄 校對完成：改咗 ${r.changed} 句（${r.failedBatches} 批失敗，保留原文）` : `🪄 校對完成：改咗 ${r.changed} 句`)
    } catch (e) {
      console.error(e)
      setProofMsg('校對失敗，請稍後再試')
    } finally {
      setProofing(null)
      setTimeout(() => setProofMsg(''), 5000)
    }
  }

  const toggleBookAudio = () => {
    const au = bookAudioRef.current
    if (!au) return
    if (au.paused) {
      try { audioRef.current?.pause() } catch {}
      try { ytPlayerRef.current?.pauseVideo?.() } catch {}
      au.play().catch(() => {})
    } else au.pause()
  }
  const seekBookAudio = (d: number) => {
    const au = bookAudioRef.current
    if (!au) return
    au.currentTime = Math.max(0, Math.min((au.duration || 0), au.currentTime + d))
  }
  // 播放速度：[ 慢啲、] 快啲（記住設定）
  const changeBookAudioRate = (dir: number) => {
    const au = bookAudioRef.current
    const cur = au?.playbackRate ?? bookAudioRate
    let i = AUDIO_RATES.findIndex(r => Math.abs(r - cur) < 0.01)
    if (i < 0) i = 1
    const next = AUDIO_RATES[Math.max(0, Math.min(AUDIO_RATES.length - 1, i + dir))]
    if (au) { au.playbackRate = next; au.defaultPlaybackRate = next }
    setBookAudioRate(next)
    try { localStorage.setItem('book-audio-rate', String(next)) } catch {}
  }
  const cycleBookAudioRate = () => {
    const i = AUDIO_RATES.findIndex(r => Math.abs(r - bookAudioRate) < 0.01)
    const next = AUDIO_RATES[(i + 1) % AUDIO_RATES.length]
    const au = bookAudioRef.current
    if (au) { au.playbackRate = next; au.defaultPlaybackRate = next }
    setBookAudioRate(next)
    try { localStorage.setItem('book-audio-rate', String(next)) } catch {}
  }
  // R：由畫面上當前句開始播
  const playFromCurrentSentence = () => {
    const au = bookAudioRef.current
    const t = bookAudioTimesRef.current[currentIndexRef.current]
    if (!au || typeof t !== 'number') return
    au.currentTime = Math.max(0, t - 0.3)
    if (au.paused) toggleBookAudio()
  }

  // 切歌（上一首/下一首）供 UI 呼叫
  const loadTrackRef = useRef<((i: number, autoplay: boolean) => void) | null>(null)
  const playTrackDelta = (d: number) => {
    setMusicEnabled(true)
    loadTrackRef.current?.(trackIdxRef.current + d, true)
  }
  const playTrackAt = (i: number) => {
    setMusicEnabled(true)
    loadTrackRef.current?.(i, true)
    setShowTrackPicker(false)
  }

  // 音樂開關：按當前音源（檔案／YouTube）播放或暫停
  useEffect(() => {
    if (currentKindRef.current === 'youtube') {
      const p = ytPlayerRef.current
      try { if (musicEnabled) p?.playVideo?.(); else p?.pauseVideo?.() } catch {}
    } else {
      const audio = audioRef.current
      if (audio) { if (musicEnabled) audio.play().catch(() => {}); else audio.pause() }
    }
    localStorage.setItem('reader-music-enabled', String(musicEnabled))
  }, [musicEnabled])

  // 音量：同步到 Audio 同 YouTube 播放器
  useEffect(() => {
    musicVolumeRef.current = musicVolume
    if (audioRef.current) audioRef.current.volume = musicVolume
    try { ytPlayerRef.current?.setVolume?.(Math.round(musicVolume * 100)) } catch {}
    localStorage.setItem('reader-music-volume', String(musicVolume))
  }, [musicVolume])

  // 速度追蹤：每次 currentIndex 變化時同步到 ref
  useEffect(() => { currentIndexRef.current = currentIndex }, [currentIndex])

  // 速度追蹤：只計 Tab 可見時間，排除鎖屏/切Tab
  useEffect(() => {
    sessionStartRef.current = { time: Date.now(), index: initialIndex }
    activeTimeRef.current = 0
    lastVisibleRef.current = Date.now()

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        // 進入後台：把這段可見時間加到累計
        activeTimeRef.current += Date.now() - lastVisibleRef.current
      } else {
        // 回到前台：重設計時起點
        lastVisibleRef.current = Date.now()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      // 結束時加上最後一段可見時間
      if (document.visibilityState !== 'hidden') {
        activeTimeRef.current += Date.now() - lastVisibleRef.current
      }
      const { index } = sessionStartRef.current
      const sentences_read = currentIndexRef.current - index
      speedStorage.record(sentences_read, activeTimeRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return
      }

      // 📝 達標結算 / 半屏重温抽屜開啟時：鎖住底層書頁，改為控制筆記逐句翻閱
      if (goalStage !== 'idle') {
        if (goalStage !== 'review') return
        if (e.key === 'Escape') {
          e.preventDefault()
          closeGoalReview()
          return
        }
        if (e.key === ' ') {
          e.preventDefault()
          if (goalReviewIdx < goalReviewSentences.length - 1) {
            goalReviewNext()
          } else if (goalReviewStatus === 'idle') {
            handleGoalReviewKnown()
          }
          return
        }
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === shortcuts.nextSentence) {
          e.preventDefault()
          goalReviewNext()
          return
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === shortcuts.previousSentence) {
          e.preventDefault()
          goalReviewPrev()
          return
        }
        return
      }

      // 📝 每日温習：喺「最後一句頁」按空白鍵 = 温習咗（唔使用滑鼠撳掣）
      if (e.key === ' ' && bookId === REVIEW_BOOK_ID) {
        e.preventDefault()
        const pg = parseReviewPage(sentences[currentIndex] || '')
        if (pg && (!pg.sc || pg.si === pg.sc)) {
          // 最後一句：未温就標記温習咗（帶打卡動畫），然後跳去下一張
          if (!isReviewedToday(reviewStorage.getAll().find(n => n.id === pg.id))) {
            markReviewKnown(pg.id)
            setTimeout(() => goToNext(), 260)   // 畀動畫閃一閃先跳下一張
          } else {
            goToNext()
          }
        } else {
          // 唔係最後一句：空白鍵照樣揭去下一句
          goToNext()
        }
        return
      }

      // 🎧 錄音快捷鍵（只喺有錄音嘅書生效；鍵位可自訂）
      if (bookAudioRef.current) {
        const combo = comboOf(e)
        const act = combo ? actionForCombo(audioKeys, combo) : null
        if (act) {
          e.preventDefault()
          switch (act) {
            case 'playPause': toggleBookAudio(); break
            case 'back': seekBookAudio(-audioKeys.shortJump); break
            case 'fwd': seekBookAudio(audioKeys.shortJump); break
            case 'backLong': seekBookAudio(-audioKeys.longJump); break
            case 'fwdLong': seekBookAudio(audioKeys.longJump); break
            case 'slower': changeBookAudioRate(-1); break
            case 'faster': changeBookAudioRate(1); break
            case 'fromSentence': playFromCurrentSentence(); break
            case 'help': setShowAudioKeys(v => !v); break
          }
          return
        }
      }

      if (e.key === shortcuts.nextSentence) {
        e.preventDefault()
        goToNext()
      } else if (e.key === shortcuts.previousSentence) {
        e.preventDefault()
        goToPrevious()
      } else if (e.key === shortcuts.returnHome) {
        e.preventDefault()
        onReset()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex, sentences, shortcuts, onReset, bookId, audioKeys, goalStage, goalReviewNote, goalReviewIdx, goalReviewSentences.length, goalReviewStatus, einkMode])

  const mainRef = useRef<HTMLElement | null>(null)
  const [selPill, setSelPill] = useState<{ text: string; anchorOffset?: number } | null>(null)
  const hadSelectionAtDownRef = useRef(false)
  const suppressTapUntilRef = useRef(0)
  const selActiveRef = useRef(false)
  const lastTouchAtRef = useRef(0)

  const noteMainPointerDownCapture = (e: React.SyntheticEvent<HTMLElement>) => {
    if (e.type === 'touchstart' || ('pointerType' in e && e.pointerType === 'touch')) {
      lastTouchAtRef.current = Date.now()
    }
    const target = e.target as HTMLElement | null
    if (target?.closest('[data-sel-pill="1"]')) return
    const sel = window.getSelection()
    const hasSel = selActiveRef.current || Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0)
    if (hasSel) {
      hadSelectionAtDownRef.current = true
      suppressTapUntilRef.current = Date.now() + 650
    } else {
      hadSelectionAtDownRef.current = false
    }
  }

  const shouldBlockTapForSelection = () => {
    if (longPressFired.current) return true
    if (hadSelectionAtDownRef.current) {
      hadSelectionAtDownRef.current = false
      return true
    }
    if (Date.now() < suppressTapUntilRef.current) return true
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return true
    return false
  }

  // 手機/平板觸摸區點擊：右上 = 上一句、右下 = 下一句，左半 = 上一句
  // 過濾掉點按鈕、輸入框等互動元素的情況，反饋改用振動（無視覺閃光）
  const handleMainTap = (e: React.MouseEvent<HTMLElement>) => {
    if (shouldBlockTapForSelection()) return
    const target = e.target as HTMLElement
    if (target.closest('button, input, textarea, a, [role="button"], select, [data-sel-pill="1"]')) return
    const rect = e.currentTarget.getBoundingClientRect()
    const isRight = e.clientX - rect.left > rect.width / 2
    const relY = e.clientY - rect.top
    // 右手預設：左半＝上一句；右半上半＝上一句、下半＝下一句（單手拇指易撳）
    // 左手模式：左半上面 1/4＝上一句，其餘（左下大範圍）＝下一句
    if (isRight) {
      if (relY < rect.height / 2) goToPrevious()
      else goToNext()
    } else if (displaySettings.leftHandMode) {
      if (relY < rect.height * 0.25) goToPrevious()
      else goToNext()
    } else {
      goToPrevious()
    }
  }

  const handleSearch = (query: string) => {
    setSearchQuery(query)
    if (!query.trim()) {
      setSearchResults([])
      return
    }
    const results = sentences.reduce<number[]>((acc, s, i) => {
      if (!isImageSentence(s) && s.toLowerCase().includes(query.toLowerCase())) acc.push(i)
      return acc
    }, [])
    setSearchResults(results)
    setContextPreviewIndex(null)
  }

  // 點擊搜索結果 → 先顯示上下文預覽，不直接跳句
  const handleClickSearchResult = (idx: number) => {
    setContextPreviewIndex(idx)
  }

  // 從上下文預覽確認跳句
  const handleJumpFromContext = (idx: number) => {
    setCurrentIndex(idx)
    setStartIndex(idx)
    setGoalCompleted(false)
    setContextPreviewIndex(null)
    setShowSearch(false)
    setSearchQuery('')
    setSearchResults([])
  }

  const vibrate = (_ms: number) => {
    if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return
    const { VIBRATION_PRESETS } = require('../utils/storage')
    const preset = VIBRATION_PRESETS[displaySettings.vibrationPattern ?? 'standard']
    if (!preset || preset.pattern === 0) return
    navigator.vibrate(preset.pattern)
  }

  // dir：'up' = 向前（新句由下浮上、舊句向上離場）；'down' = 返轉頭（新句由上落、舊句向下離場）
  const triggerFade = (action: () => void, dir: 'up' | 'down' = 'up') => {
    // 墨水屏模式：跳過動畫，直接切換（避免殘影）
    if (einkMode) { action(); return }
    const style = displaySettings.animationStyle ?? 'rise'
    if (style === 'rise') {
      const now = Date.now()
      const rapid = now - lastFlipRef.current < RAPID_FLIP_MS
      lastFlipRef.current = now
      if (rapid) {
        // 連續快揭：唔播動畫，直接出字，唔阻跳讀
        if (ghostTimerRef.current) clearTimeout(ghostTimerRef.current)
        setExitGhost(null)
        setAnimDir('none')
        action()
        setAnimKey(k => k + 1)
        return
      }
      // 舊句影子：同新句交疊離場（圖片頁唔做）
      const cur = sentences[currentIndex]
      if (cur && !isImageSentence(cur)) {
        const key = now
        setExitGhost({ key, node: renderSentenceContent(), dir })
        if (ghostTimerRef.current) clearTimeout(ghostTimerRef.current)
        ghostTimerRef.current = setTimeout(() => setExitGhost(g => (g && g.key === key ? null : g)), animSpeedMs + 60)
      } else {
        setExitGhost(null)
      }
      setAnimDir(dir)
      action()
      setAnimKey(k => k + 1)
      return
    }
    // fade 模式（原有行為）
    setFadeVisible(false)
    setTimeout(() => {
      action()
      setFadeVisible(true)
    }, 160)
  }

  // ── 🔍 墨水屏長按查詞 ──
  // 長按句子中嘅字 → 定位按住嘅字符 → 自動組詞查字典（中文試 4/3/2/1 字，英文擴展成整個單詞）
  const [einkDict, setEinkDict] = useState<{
    word: string
    status: 'loading' | 'ok' | 'notfound' | 'error'
    definition?: string
  } | null>(null)
  // AI 上下文釋義（DeepSeek）：與字典彈窗共用，context 為該詞所在句子
  const dictContext = useRef('')
  const dictOriginalWord = useRef('')   // 使用者實際選中的完整詞（字典可能縮短，AI 用呢個）
  const [aiDef, setAiDef] = useState<{ status: 'idle' | 'loading' | 'ok' | 'error'; text?: string }>({ status: 'idle' })
  // 👥 人物關係（DeepSeek + 人物關係圖快取）
  const [charRel, setCharRel] = useState<{ status: 'idle' | 'loading' | 'ok' | 'error'; text?: string }>({ status: 'idle' })
  // 🖼️ 選字參考圖片（維基優先，缺圖時可由 SerpApi / Serper Google Images 補底）
  type RefImageItem = { thumbUrl: string; fullUrl: string; title: string; source: 'zh-wiki' | 'en-wiki' | 'commons' | 'google'; pageUrl: string }
  const [dictImages, setDictImages] = useState<{
    status: 'idle' | 'loading' | 'ok' | 'empty'
    title?: string
    extract?: string | null
    pageUrl?: string | null
    source?: 'wiki' | 'google' | 'none'
    googleAvailable?: boolean
    images: RefImageItem[]
  }>({ status: 'idle', images: [] })
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null)
  // 🎯 查詞彈窗內置「逐字／逐詞點選微調條」（手機／平板精準選字，免同系統藍柄搏鬥）
  const [dictPicker, setDictPicker] = useState<{
    sentence: string
    tokens: PickerToken[]
    start: number
    end: number
    phase: 'ready' | 'picking-end'
  } | null>(null)
  const dictImgAbortRef = useRef<AbortController | null>(null)
  const aiAbortRef = useRef<AbortController | null>(null)
  const dictReqSeqRef = useRef(0)
  const pickerDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastSelQueryRef = useRef<{ word: string; at: number }>({ word: '', at: 0 })
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressFired = useRef(false)        // 長按已觸發：抑制隨後嘅 click 翻頁
  const longPressStart = useRef<{ x: number; y: number; t: number; moved: boolean } | null>(null)
  const dictOpenedAt = useRef(0)              // 開啟時間：吸收 touchend 後嘅合成 click

  const fetchDictImages = async (word: string, opts?: { google?: boolean }) => {
    if (dictImgAbortRef.current) dictImgAbortRef.current.abort()
    const ctrl = new AbortController()
    dictImgAbortRef.current = ctrl
    const forceGoogle = Boolean(opts?.google)
    setLightboxIdx(null)
    setDictImages(prev => ({
      status: 'loading',
      images: forceGoogle ? prev.images : [],
      title: forceGoogle ? prev.title : undefined,
      extract: forceGoogle ? prev.extract : null,
      pageUrl: forceGoogle ? prev.pageUrl : null,
      source: forceGoogle ? prev.source : undefined,
      googleAvailable: prev.googleAvailable,
    }))
    try {
      const qs = `q=${encodeURIComponent(word)}${forceGoogle ? '&google=1' : ''}&v=3`
      const res = await fetch(`/api/images?${qs}`, { signal: ctrl.signal })
      if (!res.ok) {
        setDictImages(prev => ({ status: 'empty', images: [], googleAvailable: prev.googleAvailable }))
        return
      }
      const data = await res.json()
      if (ctrl.signal.aborted) return
      const list: RefImageItem[] = Array.isArray(data.images) && data.images.length > 0
        ? data.images
        : data.imageUrl
          ? [{
              thumbUrl: data.imageUrl,
              fullUrl: data.imageUrl,
              title: data.title || word,
              source: data.source === 'google' ? 'google' : (data.lang === 'en' ? 'en-wiki' : 'zh-wiki'),
              pageUrl: data.pageUrl || `https://${data.lang || 'zh'}.wikipedia.org/wiki/${encodeURIComponent(data.title || word)}`,
            }]
          : []
      const src: 'wiki' | 'google' | 'none' = data.source ?? (list.length > 0 ? (forceGoogle ? 'google' : 'wiki') : 'none')
      setDictImages(prev => ({
        status: list.length > 0 ? 'ok' : 'empty',
        title: forceGoogle ? (prev.title || data.title || word) : (data.title || word),
        extract: forceGoogle ? (prev.extract ?? null) : (data.extract ?? null),
        pageUrl: forceGoogle ? (prev.pageUrl ?? null) : (data.pageUrl ?? null),
        source: src,
        googleAvailable: typeof data.googleAvailable === 'boolean' ? data.googleAvailable : prev.googleAvailable,
        images: list,
      }))
    } catch {
      if (!ctrl.signal.aborted) setDictImages(prev => ({ status: 'empty', images: [], googleAvailable: prev.googleAvailable }))
    }
  }

  const closeEinkDict = () => {
    dictReqSeqRef.current += 1
    if (pickerDebounceRef.current) {
      clearTimeout(pickerDebounceRef.current)
      pickerDebounceRef.current = null
    }
    if (dictImgAbortRef.current) {
      dictImgAbortRef.current.abort()
      dictImgAbortRef.current = null
    }
    if (aiAbortRef.current) {
      aiAbortRef.current.abort()
      aiAbortRef.current = null
    }
    setLightboxIdx(null)
    setDictPicker(null)
    setEinkDict(null)
  }

  // 清理計時器與進行中請求（unmount 時）
  useEffect(() => () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current)
    if (pickerDebounceRef.current) clearTimeout(pickerDebounceRef.current)
    if (dictImgAbortRef.current) dictImgAbortRef.current.abort()
    if (aiAbortRef.current) aiAbortRef.current.abort()
  }, [])

  // 查詞彈窗 / 圖片燈箱開啟時攔截 Esc 及左右鍵，避免誤翻底層書頁
  useEffect(() => {
    if (!einkDict && lightboxIdx === null) return
    const onKey = (e: KeyboardEvent) => {
      if (lightboxIdx !== null) {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopImmediatePropagation()
          setLightboxIdx(null)
        } else if (e.key === 'ArrowRight' && dictImages.images.length > 1) {
          e.preventDefault()
          e.stopImmediatePropagation()
          setLightboxIdx(i => (i === null ? null : (i + 1) % dictImages.images.length))
        } else if (e.key === 'ArrowLeft' && dictImages.images.length > 1) {
          e.preventDefault()
          e.stopImmediatePropagation()
          setLightboxIdx(i => (i === null ? null : (i - 1 + dictImages.images.length) % dictImages.images.length))
        }
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        closeEinkDict()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [einkDict, lightboxIdx, dictImages.images.length])

  // 由螢幕座標定位文字節點 + 字符 offset（Safari/Chrome 用 caretRangeFromPoint，Firefox 用 caretPositionFromPoint）
  const charFromPoint = (x: number, y: number): { text: string; offset: number } | null => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const doc = document as any
    let node: Node | null = null
    let offset = 0
    if (doc.caretRangeFromPoint) {
      const r = doc.caretRangeFromPoint(x, y)
      if (!r) return null
      node = r.startContainer
      offset = r.startOffset
    } else if (doc.caretPositionFromPoint) {
      const p = doc.caretPositionFromPoint(x, y)
      if (!p) return null
      node = p.offsetNode
      offset = p.offset
    }
    /* eslint-enable @typescript-eslint/no-explicit-any */
    if (!node || node.nodeType !== Node.TEXT_NODE) return null
    return { text: node.textContent ?? '', offset }
  }

  // 由按住嘅字符組出候選詞（由長到短逐個查，命中即停）
  const wordCandidates = (text: string, offset: number): string[] => {
    const isCJK = (ch: string) => /[一-鿿]/.test(ch)
    const isLatin = (ch: string) => /[A-Za-z]/.test(ch)
    let i = Math.min(Math.max(offset, 0), text.length - 1)
    if (i < 0 || text.length === 0) return []
    // 按到標點 / 空白：往前移一格
    if (!isCJK(text[i]) && !isLatin(text[i]) && i > 0) i--
    const ch = text[i]

    if (isLatin(ch)) {
      // 英文：向兩邊擴展成整個單詞
      let s = i, e = i
      while (s > 0 && /[A-Za-z'-]/.test(text[s - 1])) s--
      while (e < text.length - 1 && /[A-Za-z'-]/.test(text[e + 1])) e++
      return [text.slice(s, e + 1)]
    }

    if (isCJK(ch)) {
      // 中文：以按住字為首，向後取 n 個連續漢字
      const grab = (n: number) => {
        let w = ''
        for (let k = i; k < text.length && w.length < n; k++) {
          if (!isCJK(text[k])) break
          w += text[k]
        }
        return w
      }
      const cands: string[] = []
      const w4 = grab(4), w3 = grab(3), w2 = grab(2)
      if (w4.length === 4) cands.push(w4)
      if (w3.length === 3) cands.push(w3)
      if (w2.length === 2) cands.push(w2)
      // 按住字可能係詞尾：前一字 + 按住字
      if (i > 0 && isCJK(text[i - 1])) cands.push(text[i - 1] + ch)
      cands.push(ch)
      return Array.from(new Set(cands))
    }
    return []
  }

  // 統一查詢入口（支援序號防競態，微調選字時唔會被舊請求覆蓋）
  const runDictLookup = async (word: string, explicitCands?: string[]) => {
    const clean = word.trim()
    if (!clean) return
    const seq = ++dictReqSeqRef.current
    dictOriginalWord.current = clean
    setEinkDict({ word: clean, status: 'loading' })
    fetchDictImages(clean)
    aiDefine(clean)
    if (findCachedCharacter(clean).matched) explainCharacter(clean)
    else setCharRel({ status: 'idle' })

    const cands = explicitCands ?? (() => {
      const list: string[] = [clean]
      if (/[一-鿿]/.test(clean) && clean.length > 1) {
        for (let n = Math.min(clean.length - 1, 4); n >= 1; n--) list.push(clean.slice(0, n))
      }
      return list
    })()
    for (const w of cands) {
      try {
        const res = await fetch(`/api/dict?word=${encodeURIComponent(w)}`)
        const data = await res.json()
        if (dictReqSeqRef.current !== seq) return
        if (res.ok && data.definition) {
          setEinkDict({ word: w, status: 'ok', definition: data.definition })
          return
        }
      } catch {
        if (dictReqSeqRef.current !== seq) return
        setEinkDict({ word: clean, status: 'error' })
        return
      }
    }
    if (dictReqSeqRef.current !== seq) return
    setEinkDict({ word: clean, status: 'notfound' })
  }

  const initDictPicker = (sentence: string, word: string, anchorOffset?: number) => {
    const cleanSent = sentence.trim()
    if (!cleanSent) {
      setDictPicker(null)
      return
    }
    const tokens = tokenizeForPicker(cleanSent)
    const range = findInitialTokenRange(tokens, cleanSent, word, anchorOffset)
    if (!range) {
      const firstSel = findAdjacentSelectable(tokens, -1, 1)
      setDictPicker(firstSel >= 0 ? { sentence: cleanSent, tokens, start: firstSel, end: firstSel, phase: 'ready' } : null)
      return
    }
    setDictPicker({ sentence: cleanSent, tokens, start: range.start, end: range.end, phase: 'ready' })
  }

  const schedulePickerLookup = (word: string, delayMs: number) => {
    if (pickerDebounceRef.current) clearTimeout(pickerDebounceRef.current)
    const clean = word.trim()
    if (!clean) return
    if (delayMs <= 0) {
      pickerDebounceRef.current = null
      runDictLookup(clean)
      return
    }
    pickerDebounceRef.current = setTimeout(() => {
      pickerDebounceRef.current = null
      setDictPicker(prev => (prev ? { ...prev, phase: 'ready' } : null))
      runDictLookup(clean)
    }, delayMs)
  }

  const handlePickerTokenTap = (idx: number) => {
    if (!dictPicker || !dictPicker.tokens[idx]?.selectable) return
    vibrate(10)
    if (dictPicker.phase === 'picking-end') {
      if (idx === dictPicker.start && idx === dictPicker.end) {
        const word = dictPicker.sentence.slice(dictPicker.tokens[idx].start, dictPicker.tokens[idx].end)
        setDictPicker({ ...dictPicker, phase: 'ready' })
        schedulePickerLookup(word, 0)
      } else {
        const start = Math.min(dictPicker.start, idx)
        const end = Math.max(dictPicker.end, idx)
        const word = dictPicker.sentence.slice(dictPicker.tokens[start].start, dictPicker.tokens[end].end)
        setDictPicker({ ...dictPicker, start, end, phase: 'ready' })
        schedulePickerLookup(word, 220)
      }
    } else {
      const word = dictPicker.sentence.slice(dictPicker.tokens[idx].start, dictPicker.tokens[idx].end)
      setDictPicker({ ...dictPicker, start: idx, end: idx, phase: 'picking-end' })
      schedulePickerLookup(word, 680)
    }
  }

  const adjustPickerEdge = (side: 'left' | 'right', delta: 1 | -1) => {
    if (!dictPicker) return
    let { start, end } = dictPicker
    if (side === 'left') {
      if (delta === 1) {
        const prev = findAdjacentSelectable(dictPicker.tokens, start, -1)
        if (prev < 0) return
        start = prev
      } else {
        const next = findAdjacentSelectable(dictPicker.tokens, start, 1)
        if (next < 0 || next > end) return
        start = next
      }
    } else {
      if (delta === 1) {
        const next = findAdjacentSelectable(dictPicker.tokens, end, 1)
        if (next < 0) return
        end = next
      } else {
        const prev = findAdjacentSelectable(dictPicker.tokens, end, -1)
        if (prev < start) return
        end = prev
      }
    }
    vibrate(10)
    const word = dictPicker.sentence.slice(dictPicker.tokens[start].start, dictPicker.tokens[end].end)
    setDictPicker({ ...dictPicker, start, end, phase: 'ready' })
    schedulePickerLookup(word, 300)
  }

  // 執行查詢：逐個候選詞試，第一個命中嘅就顯示
  const einkDictLookup = async (x: number, y: number) => {
    const pos = charFromPoint(x, y)
    if (!pos) return
    const cands = wordCandidates(pos.text, pos.offset)
    if (cands.length === 0) return

    longPressFired.current = true
    setTimeout(() => { longPressFired.current = false }, 700)   // 自動復位，避免食咗下一次翻頁
    vibrate(30)
    dictOpenedAt.current = Date.now()
    const ctx = pos.text && !pos.text.startsWith('data:') ? pos.text : ''
    dictContext.current = ctx
    initDictPicker(ctx, cands[0], pos.offset)
    runDictLookup(cands[0], cands)
  }

  // ── 🔍 普通模式：打開選字查詞（AI 解釋 + 參考圖片 + 字典）──
  const openLookupForText = (rawText: string, anchorOffset?: number) => {
    const text = rawText.trim()
    // 放寬上限以免手機自動選長少少時無反應，打開後可用頂部逐字條快速修剪
    const isEnglishSel = /^[A-Za-z][A-Za-z'’\- ]*$/.test(text)
    if (!text || text.length > (isEnglishSel ? 40 : 18)) return
    const now = Date.now()
    if (lastSelQueryRef.current.word === text && now - lastSelQueryRef.current.at < 350) return
    lastSelQueryRef.current = { word: text, at: now }
    selActiveRef.current = false
    suppressTapUntilRef.current = now + 500
    setSelPill(null)
    // 外刊：若選中的字有預生成的詞解，向外延伸一張解釋卡（不開字典彈窗）
    if (bookId === EXTERNAL_BOOK_ID) {
      const note = lookupGlossary(text)
      if (note) {
        try { window.getSelection()?.removeAllRanges() } catch {}
        setGlossaryCard({ word: text, note })
        return
      }
    }
    dictOpenedAt.current = now
    const rawCur = sentences[currentIndex] || ''
    const cur = rawCur.startsWith(REVIEW_NOTE_PREFIX)
      ? (parseReviewPage(rawCur)?.text ?? '')
      : (rawCur.startsWith('data:') ? '' : rawCur)
    // 清走系統原生選取藍框，避免 iOS / Android「複製／查詢」氣泡遮住微調條
    try { window.getSelection()?.removeAllRanges() } catch {}
    dictContext.current = cur
    initDictPicker(cur, text, anchorOffset)
    runDictLookup(text)
  }

  // 桌面滑鼠拖選放手即刻查詞；觸屏裝置改由 selectionchange 顯示底部懸浮查詞膠囊，避免同系統水滴手把打架
  const selectionDictLookup = () => {
    if (isEink) return   // 墨水屏用長按，不用 selection
    if (Date.now() - lastTouchAtRef.current < 800) return
    const sel = window.getSelection()
    const text = sel?.toString().trim() ?? ''
    if (!text) return
    const rawCur = sentences[currentIndex] || ''
    const cur = rawCur.startsWith(REVIEW_NOTE_PREFIX)
      ? (parseReviewPage(rawCur)?.text ?? '')
      : (rawCur.startsWith('data:') ? '' : rawCur)
    let anchorOffset: number | undefined
    if (sel && sel.rangeCount > 0 && cur) {
      const r = sel.getRangeAt(0)
      if (r.startContainer.nodeType === Node.TEXT_NODE) {
        const nodeText = r.startContainer.textContent ?? ''
        const nodePos = cur.indexOf(nodeText)
        if (nodePos >= 0) anchorOffset = nodePos + Math.min(r.startOffset, r.endOffset)
      }
    }
    openLookupForText(text, anchorOffset)
  }

  // 監聽系統原生選字（Android / iOS 長按或拖拉水滴手把）：顯示懸浮「AI 解釋 · 圖片」按鈕並防止誤觸翻頁
  useEffect(() => {
    if (einkMode || einkDict || goalStage !== 'idle') {
      selActiveRef.current = false
      setSelPill(null)
      return
    }
    const onSelectionChange = () => {
      const sel = window.getSelection()
      const text = sel && !sel.isCollapsed ? sel.toString().trim() : ''
      const mainEl = mainRef.current
      const inMain = Boolean(
        sel && mainEl && (
          (sel.anchorNode && mainEl.contains(sel.anchorNode)) ||
          (sel.focusNode && mainEl.contains(sel.focusNode))
        )
      )
      const isEnglishSel = /^[A-Za-z][A-Za-z'’\- ]*$/.test(text)
      if (text && inMain && text.length <= (isEnglishSel ? 40 : 18)) {
        const rawCur = sentences[currentIndex] || ''
        const cur = rawCur.startsWith(REVIEW_NOTE_PREFIX)
          ? (parseReviewPage(rawCur)?.text ?? '')
          : (rawCur.startsWith('data:') ? '' : rawCur)
        let anchorOffset: number | undefined
        if (sel && sel.rangeCount > 0 && cur) {
          const r = sel.getRangeAt(0)
          if (r.startContainer.nodeType === Node.TEXT_NODE) {
            const nodeText = r.startContainer.textContent ?? ''
            const nodePos = cur.indexOf(nodeText)
            if (nodePos >= 0) anchorOffset = nodePos + Math.min(r.startOffset, r.endOffset)
          }
        }
        selActiveRef.current = true
        setSelPill(prev => (prev && prev.text === text && prev.anchorOffset === anchorOffset ? prev : { text, anchorOffset }))
      } else {
        if (selActiveRef.current) {
          suppressTapUntilRef.current = Date.now() + 550
          selActiveRef.current = false
        }
        setSelPill(prev => (prev ? null : prev))
      }
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [einkMode, einkDict, goalStage, sentences, currentIndex])

  useEffect(() => {
    selActiveRef.current = false
    setSelPill(null)
  }, [currentIndex])

  // ── ✨ AI 上下文釋義（DeepSeek）：用該詞所在句子解釋詞義 ──
  const aiDefine = async (word: string) => {
    if (aiAbortRef.current) aiAbortRef.current.abort()
    const key = typeof window !== 'undefined' ? (localStorage.getItem('deepseek-api-key') || '') : ''
    if (!key) {
      setAiDef({ status: 'error', text: '未設定 DeepSeek key，請到書架頁右上角「Vision OCR / 設定」貼上 DeepSeek key。' })
      return
    }
    const ctrl = new AbortController()
    aiAbortRef.current = ctrl
    setAiDef({ status: 'loading' })
    const ctx = dictContext.current
    const prompt = ctx
      ? `下面是一本書中的句子：\n「${ctx}」\n\n請用淺白中文解釋句中「${word}」一詞在此語境下的意思（如有古義、引申義或雙關，亦請點出）。控制在 80 字內，直接給解釋，不要重複句子、不要客套。`
      : `請用淺白中文解釋「${word}」的意思，控制在 80 字內，直接給解釋。`
    try {
      const res = await fetch('https://api.deepseek.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: 'deepseek-v4-flash',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.3,
          max_tokens: 300,
          thinking: { type: 'disabled' },   // 關閉思考模式：直接答，避免推理食晒 token 令 content 變空
        }),
      })
      const data = await res.json()
      if (ctrl.signal.aborted) return
      if (!res.ok) {
        const msg = data?.error?.message ?? data?.message ?? res.status
        setAiDef({ status: 'error', text: `DeepSeek 錯誤：${msg}` })
        return
      }
      const txt: string = data.choices?.[0]?.message?.content?.trim() ?? ''
      setAiDef(txt ? { status: 'ok', text: txt } : { status: 'error', text: 'AI 沒有回傳內容' })
    } catch {
      if (!ctrl.signal.aborted) setAiDef({ status: 'error', text: '網絡錯誤，請稍後再試' })
    }
  }

  // 由人物關係圖快取中尋找該人物，回傳是否命中與已知關係字串（作為 AI 的依據）
  const findCachedCharacter = (name: string): { matched: boolean; canonical: string; grounding: string } => {
    if (typeof window === 'undefined' || !bookId) return { matched: false, canonical: name, grounding: '' }
    try {
      const raw = localStorage.getItem('char-graph:v1:' + bookId)
      if (!raw) return { matched: false, canonical: name, grounding: '' }
      const data = JSON.parse(raw)
      const chars: { name: string }[] = data?.characters ?? []
      const hit = chars.find(c => c.name === name || name.includes(c.name) || c.name.includes(name))
      if (!hit) return { matched: false, canonical: name, grounding: '' }
      const rels: { source: string; target: string; label?: string }[] = data?.relations ?? []
      const grounding = rels
        .filter(r => r.source === hit.name || r.target === hit.name)
        .map(r => `${r.source}—${r.label || '相關'}—${r.target}`)
        .join('；')
      return { matched: true, canonical: hit.name, grounding }
    } catch {
      return { matched: false, canonical: name, grounding: '' }
    }
  }

  // 👥 用 DeepSeek 介紹人物 + 列出關係（以快取關係圖與上下文作依據）
  const explainCharacter = async (name: string) => {
    const key = typeof window !== 'undefined' ? (localStorage.getItem('deepseek-api-key') || '') : ''
    if (!key) {
      setCharRel({ status: 'error', text: '未設定 DeepSeek key，請到書架頁設定。' })
      return
    }
    setCharRel({ status: 'loading' })
    const { canonical, grounding } = findCachedCharacter(name)
    const ctx = dictContext.current
    const prompt =
      `在小說《${bookTitle}》中，「${canonical || name}」是誰？\n` +
      `請：1) 用一句話介紹呢個角色；2) 列出佢同其他主要人物嘅關係，每行一條，格式「對象 — 關係（例如 夫妻／兄妹／朋友）」。\n` +
      (grounding ? `已知人物關係資料（請參考，可補充）：${grounding}\n` : '') +
      (ctx ? `出現語境：「${ctx}」\n` : '') +
      `只輸出介紹同關係，唔好客套，控制在 120 字內。`
    try {
      const res = await fetch('https://api.deepseek.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
        body: JSON.stringify({
          model: 'deepseek-v4-flash',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.3,
          max_tokens: 400,
          thinking: { type: 'disabled' },   // 關閉思考模式：直接答，避免推理食晒 token 令 content 變空
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        const msg = data?.error?.message ?? data?.message ?? res.status
        setCharRel({ status: 'error', text: `DeepSeek 錯誤：${msg}` })
        return
      }
      const txt: string = data.choices?.[0]?.message?.content?.trim() ?? ''
      setCharRel(txt ? { status: 'ok', text: txt } : { status: 'error', text: 'AI 沒有回傳內容' })
    } catch {
      setCharRel({ status: 'error', text: '網絡錯誤，請稍後再試' })
    }
  }

  // ── 墨水屏：輕觸 = 翻頁、長按 = AI 查詞 ──
  // 關鍵：喺「放手嗰刻」先按實際按住時長判斷，唔用計時器喺按住途中觸發，
  // 咁墨水屏事件延遲都唔會令快速輕觸被誤判成長按。
  const LONG_PRESS_MS = 480   // 按住 ≥ 480ms 且冇移動 → 長按查詞；短於此 = 輕觸翻頁
  const beginPress = (x: number, y: number) => {
    if (!einkMode) return
    longPressStart.current = { x, y, t: Date.now(), moved: false }
  }
  const movePress = (x: number, y: number) => {
    const s = longPressStart.current
    if (s && (Math.abs(x - s.x) > 10 || Math.abs(y - s.y) > 10)) s.moved = true  // 移動 = 想滑動/選字，取消長按
  }
  const endPress = (x: number, y: number) => {
    const s = longPressStart.current
    longPressStart.current = null
    if (!einkMode || !s || s.moved) return
    if (Date.now() - s.t >= LONG_PRESS_MS) {
      // 長按 → 查詞 + AI；標記已觸發，抑制隨後嘅 click 翻頁
      longPressFired.current = true
      setTimeout(() => { longPressFired.current = false }, 700)
      einkDictLookup(x, y)
    }
    // 否則：輕觸 → 唔做嘢，交俾 handleMainTap 翻頁
  }

  // 掛喺句子 <p> 上嘅事件（只在墨水屏模式生效）
  const einkPressHandlers = einkMode ? {
    onTouchStart: (e: React.TouchEvent) => beginPress(e.touches[0].clientX, e.touches[0].clientY),
    onTouchMove: (e: React.TouchEvent) => movePress(e.touches[0].clientX, e.touches[0].clientY),
    onTouchEnd: (e: React.TouchEvent) => { const t = e.changedTouches[0]; if (t) endPress(t.clientX, t.clientY) },
    onTouchCancel: () => { longPressStart.current = null },
    onMouseDown: (e: React.MouseEvent) => beginPress(e.clientX, e.clientY),
    onMouseMove: (e: React.MouseEvent) => { if (e.buttons === 1) movePress(e.clientX, e.clientY) },
    onMouseUp: (e: React.MouseEvent) => endPress(e.clientX, e.clientY),
    onMouseLeave: () => { longPressStart.current = null },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),   // 阻止長按彈出系統選單
  } : {}

  // 純文字注釋（epub footnote）才是「注」；真正的圖片是獨立頁面
  const PARA_SEP = ' '  // 段落分隔符（與 epubParser.ts 一致）
  const isParaSep = (s: string) => s === PARA_SEP
  const isAnnotationItem = (s: string) => s?.startsWith('data:image/annotation;')

  // 短碎片判斷：注文後緊接的短文字（≤8字）視為前句的尾巴，合併顯示
  const isAnnotationTail = (idx: number) =>
    idx >= 0 &&
    idx < sentences.length &&
    !isImageSentence(sentences[idx]) &&
    sentences[idx].length <= 8 &&
    isAnnotationItem(sentences[idx - 1])

  // 找下一個可停留的 index：跳過注文碎片 + 注尾碎片，但真實圖片是合法停留點
  // (a, b] 之間有幾多個可停留嘅真句
  function countStops(a: number, b: number): number {
    let n = 0
    for (let i = Math.max(a + 1, 0); i <= b && i < sentences.length; i++) {
      if (isBlankSentence(sentences[i]) || isAnnotationItem(sentences[i]) || isAnnotationTail(i)) continue
      n++
    }
    return n
  }
  // 今次閱讀揭到最遠嘅位置：返轉頭再揭唔重複計
  const maxReachedRef = useRef(-1)
  useEffect(() => { maxReachedRef.current = startIndex }, [startIndex, bookId])
  const recordAdvance = (to: number) => {
    const from = Math.max(maxReachedRef.current, startIndex)
    if (to <= from) return 0
    const n = countStops(from, to)
    maxReachedRef.current = to
    if (n > 0) { historyStorage.recordRead(n); bookReadingStorage.recordRead(bookId, n) }
    return n
  }

  const nextTextIndex = (from: number) => {
    let i = from + 1
    while (i < sentences.length) {
      if (isBlankSentence(sentences[i])) { i++; continue }    // 跳過段落分隔符與空白句
      if (isAnnotationItem(sentences[i])) { i++; continue }   // 跳過注文（附屬於前句）
      if (isAnnotationTail(i)) { i++; continue }              // 跳過已合併的尾巴
      break
    }
    return i < sentences.length ? i : -1
  }
  // 找上一個可停留的 index
  const prevTextIndex = (from: number) => {
    let i = from - 1
    while (i >= 0) {
      if (isBlankSentence(sentences[i])) { i--; continue }    // 跳過段落分隔符與空白句
      if (isAnnotationItem(sentences[i])) { i--; continue }
      if (isAnnotationTail(i)) { i--; continue }
      break
    }
    return i >= 0 ? i : -1
  }

  const goToNext = () => {
    const next = nextTextIndex(currentIndex)
    if (next !== -1) {
      vibrate(displaySettings.vibrationIntensity)
      recordAdvance(next)   // 只計新讀嘅句（返轉頭再揭唔重複計）
      // 📅 每日挑戰：讀句進度
      if (!einkMode) {
        const ch = updateDailyChallenge('read_sentences', 1)
        if (ch.type === 'read_sentences') {
          setDailyChallenge({ ...ch })
          if (ch.completed && !dailyChallenge?.completed) {
            setChallengeDone(true)
            if (challengeDoneTimer.current) clearTimeout(challengeDoneTimer.current)
            challengeDoneTimer.current = setTimeout(() => setChallengeDone(false), 4000)
          }
        }
      }
      // 💎 幸運加成：~6% 機率，非已完成目標（墨水屏有靜態版）
      if (!goalCompleted && Math.random() < 0.06) {
        const bonusAmounts = [10, 20, 30, 50]
        const bonus = bonusAmounts[Math.floor(Math.random() * bonusAmounts.length)]
        const type = LUCKY_TYPES[Math.floor(Math.random() * LUCKY_TYPES.length)]
        gamifyStorage.addXP(bonus)
        setDisplayXP(gamifyStorage.get().xp)
        setLuckyFading(false)
        setLuckyReward({ xp: bonus, ...type })
        if (luckyBonusTimer.current) clearTimeout(luckyBonusTimer.current)
        luckyBonusTimer.current = setTimeout(() => {
          setLuckyFading(true)
          setTimeout(() => { setLuckyReward(null); setLuckyFading(false) }, 420)
        }, 2100)
      }
      triggerFade(() => setCurrentIndex(next))
    }
  }

  const goToPrevious = () => {
    const prev = prevTextIndex(currentIndex)
    if (prev !== -1) {
      vibrate(displaySettings.vibrationIntensity)
      triggerFade(() => setCurrentIndex(prev), 'down')
    }
  }

  const handleFontChange = (newFontFamily: string, fontData?: string) => {
    if (fontData) {
      const fontFace = new FontFace(newFontFamily, `url(${fontData})`)
      fontFace
        .load()
        .then((loadedFace) => {
          document.fonts.add(loadedFace)
          setFontFamily(newFontFamily)
          saveFontToIDB(newFontFamily, fontData).catch(console.error)
        })
        .catch((error) => {
          console.error('Failed to apply custom font:', error)
          setFontFamily(newFontFamily)
        })
    } else {
      setFontFamily(newFontFamily)
      clearFontFromIDB().catch(console.error)
    }
    fontStorage.saveFont(newFontFamily)
  }

  const handleShortcutsChange = (newShortcuts: KeyboardShortcuts) => {
    setShortcuts(newShortcuts)
    shortcutsStorage.saveShortcuts(newShortcuts)
  }

  const handleDisplaySettingsChange = (newSettings: DisplaySettings) => {
    setDisplaySettings(newSettings)
    displayStorage.saveSettings(newSettings)
  }

  // 讀咗幾句＝由開始位置向前揭過幾多個「真句」（唔計段落分隔／注文；同每日統計一致）
  const sentencesRead = useMemo(() => countStops(startIndex, currentIndex), [startIndex, currentIndex, sentences])   // eslint-disable-line react-hooks/exhaustive-deps
  const totalForProgress = readingGoal > 0 ? readingGoal : sentences.length

  // 達標後的小結：今日目標仲差幾句＋用最近閱讀速度估本書幾時讀完
  const goalSummary = useMemo(() => {
    const daily = dailyGoalStorage.get()
    const today = dailyGoalStorage.todayRead(bookId)
    const remainingToday = Math.max(0, daily - today)
    const remainingBook = Math.max(0, sentences.length - 1 - currentIndex)

    // 最近 14 日總句數 ÷ 14（包括冇讀嘅日），更貼近真實每日進度
    const days = bookReadingStorage.getBookDays(bookId)
    let sum = 0
    for (let i = 0; i < 14; i++) {
      const d = new Date(); d.setDate(d.getDate() - i)
      sum += days[d.toLocaleDateString('en-CA')] || 0
    }
    const avg = Math.round(sum / 14)
    const pace = Math.max(1, avg || daily || readingGoal || 1)
    const paceLabel = avg > 0 ? '最近 14 日平均每日' : '每日目標'
    const daysNeeded = remainingBook > 0 ? Math.ceil(remainingBook / pace) : 0
    const eta = new Date(); eta.setDate(eta.getDate() + daysNeeded)
    const etaLabel = remainingBook <= 0
      ? '呢本書已經讀完 🎉'
      : daysNeeded <= 0 ? '今日'
      : daysNeeded === 1 ? '明日'
      : `${eta.getMonth() + 1}月${eta.getDate()}日`

    return { daily, today, remainingToday, remainingBook, avg, pace, paceLabel, daysNeeded, etaLabel }
  }, [bookId, currentIndex, sentences.length, readingGoal])   // eslint-disable-line react-hooks/exhaustive-deps

  // ── ⚔️ 怪物戰鬥條（代替循環進度條；只在非墨水屏 + 有目標時使用） ──
  const battleMonster = readingGoal > 0 ? monsterForGoal(readingGoal) : null
  const battleHp = Math.max(readingGoal - sentencesRead, 0)
  const battleHpPct = readingGoal > 0 ? (battleHp / readingGoal) * 100 : 0
  const battleBarColor = goalCompleted
    ? '#22c55e'
    : battleHpPct > 60 ? '#eab308' : battleHpPct > 25 ? '#fb923c' : '#ef4444'
  // 扣血震動：偵測「又讀咗一句」
  const [hudShake, setHudShake] = useState(false)
  const prevReadRef = useRef(sentencesRead)
  useEffect(() => {
    if (!einkMode && readingGoal > 0 && sentencesRead > prevReadRef.current) {
      setHudShake(true)
      const t = setTimeout(() => setHudShake(false), 380)
      prevReadRef.current = sentencesRead
      return () => clearTimeout(t)
    }
    prevReadRef.current = sentencesRead
  }, [sentencesRead, einkMode, readingGoal])

  // ── ② 檢查點：25/50/75% 旗仔（非墨水屏；閃光 + micro-toast） ──
  const passedCheckpoints = useRef<Set<number>>(new Set())
  const [cpFlash, setCpFlash] = useState<number | null>(null)
  const [cpToast, setCpToast] = useState<string | null>(null)
  const cpToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (einkMode || readingGoal <= 0) return
    const pct = (sentencesRead / readingGoal) * 100
    const MSGS: Record<number, string> = { 25: '🚩 25%！旗開得勝', 50: '⚡ 過半啦！', 75: '🔥 75%！最後衝刺' }
    for (const m of [25, 50, 75]) {
      if (pct >= m && !passedCheckpoints.current.has(m)) {
        passedCheckpoints.current.add(m)
        if (pct >= 100) continue   // 直接衝線：終點有勝利卡，唔使再彈 checkpoint toast
        setCpFlash(m)
        setTimeout(() => setCpFlash(null), 750)
        setCpToast(MSGS[m])
        if (cpToastTimer.current) clearTimeout(cpToastTimer.current)
        cpToastTimer.current = setTimeout(() => setCpToast(null), 2200)
      }
    }
  }, [sentencesRead, readingGoal, einkMode])

  // ── 循環生成：按顯示設定嘅句數範圍（預設 13–30 句；相同即固定句數）生成循環 ──
  const cycleMin = Math.max(1, Math.min(500, Math.round(displaySettings.cycleMin ?? 13)))
  const cycleMax = Math.max(cycleMin, Math.min(500, Math.round(displaySettings.cycleMax ?? 30)))
  const cycleData = useMemo(() => {
    const total = totalForProgress
    if (total <= 0) return { sizes: [1], boundaries: [0, 1], count: 1 }

    const MIN = cycleMin, MAX = cycleMax
    let seed = 2166136261
    for (const ch of `${bookId}|${startIndex}|${MIN}-${MAX}`) { seed ^= ch.charCodeAt(0); seed = Math.imul(seed, 16777619) }
    seed = (seed >>> 0) % 2147483646 + 1
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    const sizes: number[] = []
    let remaining = total
    while (remaining > 0) {
      const sz = Math.min(MIN === MAX ? MIN : MIN + Math.floor(rand() * (MAX - MIN + 1)), remaining)
      sizes.push(sz)
      remaining -= sz
    }

    // 計算累積邊界
    const boundaries = [0]
    for (const sz of sizes) boundaries.push(boundaries[boundaries.length - 1] + sz)

    return { sizes, boundaries, count: sizes.length }
  }, [totalForProgress, bookId, startIndex, cycleMin, cycleMax])

  // ── 注釋偵測：當前是文字句，且下一句是圖片（注釋圖）時 ──
  // 把注前文字 + 注後緊接的文字碎片拼合為完整句，供彈窗顯示
  // 只有 data:image/annotation; 才是「注」；真實圖片不觸發此邏輯
  const annotationBlock = useMemo(() => {
    const cur = sentences[currentIndex]
    if (!cur || isImageSentence(cur)) return null
    const nextIdx = currentIndex + 1
    if (nextIdx >= sentences.length) return null
    if (!isAnnotationItem(sentences[nextIdx])) return null   // 只對注文生效

    // 收集注文後面的文字碎片
    const afterFragments: string[] = []
    let i = nextIdx + 1
    while (i < sentences.length && afterFragments.length < 6) {
      const s = sentences[i]
      if (isImageSentence(s)) break
      if (afterFragments.length > 0 && s.length > 30) break
      afterFragments.push(s)
      i++
    }

    const fullSentence = cur + afterFragments.join('')
    return {
      fullSentence,
      afterFragments,
      annotationImage: sentences[nextIdx],
    }
  }, [currentIndex, sentences])

  // ── 有效顯示句：當前句 + 注文後的短尾巴碎片 ──
  const effectiveSentence = useMemo(() => {
    const cur = sentences[currentIndex]
    if (!cur || isImageSentence(cur)) return cur ?? ''
    const nextIdx = currentIndex + 1
    if (nextIdx >= sentences.length || !isAnnotationItem(sentences[nextIdx])) return cur
    let tail = ''
    let i = nextIdx + 1
    while (i < sentences.length) {
      const s = sentences[i]
      if (isImageSentence(s)) break
      if (s.length > 8) break
      tail += s
      i++
    }
    return cur + tail
  }, [currentIndex, sentences])

  // 外刊詞彙表（有解釋的字，會在正文加虛線底提示）
  const glossaryMap = useMemo(
    () => (bookId === EXTERNAL_BOOK_ID ? getGlossary() : {}),
    [bookId]
  )

  // 把一段英文中「有詞解」的詞加虛線底 + 可點（點開時記錄該詞位置，供連線動畫）
  const renderGlossary = (str: string): React.ReactNode => {
    if (Object.keys(glossaryMap).length === 0) return str
    const parts = str.split(/([A-Za-z][A-Za-z'’-]*)/)
    return parts.map((seg, i) => {
      if (i % 2 === 1) {
        const note = glossaryMap[seg.toLowerCase()]
        if (note) {
          return (
            <span
              key={i}
              onClick={(e) => { e.stopPropagation(); setGlossaryCard({ word: seg, note }) }}
              style={{
                textDecoration: 'underline dashed',
                textUnderlineOffset: '6px',
                textDecorationColor: '#14b8a6',
                textDecorationThickness: '1.5px',
                color: '#0f766e',
                cursor: 'pointer',
              }}
            >{seg}</span>
          )
        }
      }
      return seg
    })
  }

  // ── 每日温習書：一頁一張卡（書名／日期／內容 + ✓ 確認掣）──
  const [reviewTick, setReviewTick] = useState(0)   // ✓ 後強制重繪
  const [reviewDoneFlash, setReviewDoneFlash] = useState(0)   // 打卡動畫觸發（每次 +1 重播）

  // 統一：標記「温習咗」+ 打卡動畫（非墨水屏先播）
  const markReviewKnown = (id: string) => {
    reviewStorage.markKnown(id)
    reviewStorage.sessionMarkKnown(id)
    setReviewTick(t => t + 1)
    if (!isEink) setReviewDoneFlash(f => f + 1)
  }
  const reviewNoteMap = useMemo(() => {
    if (bookId !== REVIEW_BOOK_ID) return new Map<string, import('../utils/storage').ReviewNote>()
    void reviewTick
    return new Map(reviewStorage.getAll().map(n => [n.id, n]))
  }, [bookId, reviewTick])

  const renderReviewCard = (raw: string): React.ReactNode => {
    const pg = parseReviewPage(raw)
    if (!pg) return raw
    const note = reviewNoteMap.get(pg.id)
    const done = isReviewedToday(note)
    const muted = isEink ? '#555' : '#a8a29e'
    return (
      <span style={{ display: 'block', width: '100%', maxWidth: 640, margin: '0 auto', textAlign: 'left' }}>
        {/* 書本名稱 + 日期 */}
        <span style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.5em', marginBottom: '1.2em', fontWeight: isEink ? 700 : 600 }}>
          {pg.source && (
            <span style={isEink
              ? { border: '1.5px solid #000', padding: '2px 10px', color: '#000' }
              : { background: '#f5f0e8', borderRadius: 999, padding: '3px 12px', color: '#78716c' }}>
              {pg.source}
            </span>
          )}
          <span style={{ color: muted, fontWeight: 500 }}>{pg.date}</span>
          {!!pg.sc && pg.sc > 1 && <span style={{ color: muted, fontWeight: 500 }}>{pg.si}/{pg.sc} 句</span>}
          {done && <span style={{ marginLeft: 'auto', color: isEink ? '#000' : '#0f766e' }}>✓ 已温習</span>}
        </span>
        {/* 內容 */}
        <span style={{ display: 'block', fontSize: '0.85em', lineHeight: 1.9, whiteSpace: 'pre-wrap' }}>{pg.text}</span>
        {pg.meta && (
          <span style={{ display: 'block', fontSize: '0.42em', color: muted, marginTop: '1.4em', whiteSpace: 'pre-wrap', fontWeight: 400 }}>{pg.meta}</span>
        )}
        {/* 最後一句先出確認掣：✓ 温習咗（唔會再出現）／再重温（下次抽卡再返嚟） */}
        {!done && (!pg.sc || pg.si === pg.sc) && (
          <span style={{ display: 'flex', gap: 12, marginTop: '1.6em' }}>
            <button
              onClick={(e) => {
                e.stopPropagation()
                markReviewKnown(pg.id)
              }}
              onTouchEnd={(e) => e.stopPropagation()}
              onMouseUp={(e) => e.stopPropagation()}
              style={isEink ? {
                padding: '10px 26px',
                border: '2px solid #000', background: '#000', color: '#fff',
                fontSize: '0.55em', fontWeight: 700, borderRadius: 0,
              } : {
                padding: '10px 26px',
                border: 'none', background: '#0f766e', color: '#fff',
                fontSize: '0.55em', fontWeight: 600, borderRadius: 12,
                cursor: 'pointer', boxShadow: '0 2px 10px rgba(15,118,110,0.25)',
              }}
            >
              ✓ 温習咗
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation()
                reviewStorage.markAgainLater(pg.id)
                reviewStorage.sessionMarkKnown(pg.id)
                setReviewTick(t => t + 1)
              }}
              onTouchEnd={(e) => e.stopPropagation()}
              onMouseUp={(e) => e.stopPropagation()}
              title="今日計進度，但呢張卡下次抽卡會再出現"
              style={isEink ? {
                padding: '10px 26px',
                border: '2px solid #000', background: '#fff', color: '#000',
                fontSize: '0.55em', fontWeight: 700, borderRadius: 0,
              } : {
                padding: '10px 26px',
                border: '1.5px solid #d6d3d1', background: '#fff', color: '#78716c',
                fontSize: '0.55em', fontWeight: 600, borderRadius: 12,
                cursor: 'pointer',
              }}
            >
              ↻ 再重温
            </button>
          </span>
        )}
      </span>
    )
  }

  // 渲染正文：外刊採「左英右中」雙欄精讀排版；其他書本原樣輸出
  const renderSentenceContent = (): React.ReactNode => {
    const text = effectiveSentence
    if (bookId === REVIEW_BOOK_ID && text.startsWith(REVIEW_NOTE_PREFIX)) return renderReviewCard(text)
    if (bookId !== EXTERNAL_BOOK_ID) return text
    const sep = text.indexOf('\n\n')
    const isSpecial = text.startsWith('📰') || text.startsWith('💡')
    if (sep !== -1 && !isSpecial) {
      const en = text.slice(0, sep)
      const zh = text.slice(sep + 2)
      return (
        <span className="grid grid-cols-1 md:grid-cols-[1.1fr_1fr]" style={{ columnGap: 'clamp(28px, 6vw, 88px)', rowGap: '24px', alignItems: 'start', width: '100%', textAlign: 'left' }}>
          <span style={{ fontSize: '0.78em', lineHeight: 2.05, color: 'inherit', letterSpacing: '0.012em', display: 'block' }}>{renderGlossary(en)}</span>
          <span style={{ paddingTop: '10px', display: 'block' }}>
            <span style={{ display: 'block', width: '28px', height: '1px', background: 'currentColor', opacity: 0.3, marginBottom: '22px' }} />
            <span style={{ fontSize: '0.68em', lineHeight: 2.05, color: 'inherit', opacity: 0.9, letterSpacing: '0.015em', display: 'block' }}>{zh}</span>
          </span>
        </span>
      )
    }
    return renderGlossary(text)
  }

  // ＋ 加入暫存：把當前句子加入 buffer，閃爍提示
  const addToFlomoBuffer = () => {
    const sentence = effectiveSentence
    if (!sentence || isImageSentence(sentence)) return
    setFlomoBuffer(prev => [...prev, sentence])
    setFlomoAddFlash(true)
    setTimeout(() => setFlomoAddFlash(false), 600)
  }

  // 抓最近 N 句（過濾圖片句 + PARA_SEP）→ 顯示預覽
  const sendLastN = (n: number) => {
    setShowFlomoNPicker(false)
    const collected: string[] = []
    for (let i = currentIndex; i >= 0 && collected.length < n; i--) {
      const s = sentences[i]
      if (s && !isImageSentence(s) && s !== ' ') collected.unshift(s)
    }
    if (collected.length === 0) return
    setFlomoPreview(collected)
  }

  // 以當前句為中心，按書本段落邊界取前後 N 段
  // 有 PARA_SEP 標記時（重新上傳的書）按真實段落；否則退化為句子偏移
  const sendContext = (paragraphsBefore: number, paragraphsAfter: number) => {
    setShowFlomoNPicker(false)
    const hasPara = sentences.some(s => s === PARA_SEP)

    if (!hasPara) {
      // 舊書沒有段落標記：退化為 ±N 句（仍 join 顯示）
      const fallbackN = paragraphsBefore === 0 ? 0 : paragraphsBefore === 1 ? 2 : 5
      const collected: string[] = []
      for (let i = currentIndex - fallbackN; i <= currentIndex + fallbackN; i++) {
        if (i < 0 || i >= sentences.length) continue
        const s = sentences[i]
        if (s && !isImageSentence(s)) collected.push(s)
      }
      if (collected.length === 0) return
      setFlomoPreview(collected)
      return
    }

    // 找當前段落的起止 index
    let paraStart = currentIndex
    while (paraStart > 0 && sentences[paraStart - 1] !== PARA_SEP) paraStart--

    let paraEnd = currentIndex
    while (paraEnd < sentences.length - 1 && sentences[paraEnd + 1] !== PARA_SEP) paraEnd++

    // 向前擴展 N 個段落
    let start = paraStart
    for (let p = 0; p < paragraphsBefore; p++) {
      // 跳過 PARA_SEP
      if (start <= 0) break
      start-- // 進入上一個 PARA_SEP
      // 再往前找那個段落的起點
      while (start > 0 && sentences[start - 1] !== PARA_SEP) start--
    }

    // 向後擴展 N 個段落
    let end = paraEnd
    for (let p = 0; p < paragraphsAfter; p++) {
      if (end >= sentences.length - 1) break
      end++ // 跳過 PARA_SEP
      while (end < sentences.length - 1 && sentences[end + 1] !== PARA_SEP) end++
    }

    // 保留 PARA_SEP 作段落分隔，過濾圖片句
    const collected = sentences
      .slice(start, end + 1)
      .filter(s => !isImageSentence(s))
    // 去掉首尾多餘的 PARA_SEP
    while (collected.length > 0 && collected[0] === PARA_SEP) collected.shift()
    while (collected.length > 0 && collected[collected.length - 1] === PARA_SEP) collected.pop()
    if (collected.length === 0) return
    setFlomoPreview(collected)
  }

  // 🌿 核心發送函數（接受要發送的句子陣列）
  // 📝 儲存筆記到自己網站嘅「每日温習」卡庫（唔再經 Flomo）
  const sendToFlomoWithContent = async (toSend: string[]) => {
    if (!toSend[0] || isImageSentence(toSend[0])) return
    // 按 PARA_SEP 分段，段內句子 join 成一行
    const paragraphs: string[] = []
    let cur: string[] = []
    for (const s of toSend) {
      if (s === PARA_SEP) {
        if (cur.length > 0) { paragraphs.push(cur.join('')); cur = [] }
      } else {
        cur.push(s)
      }
    }
    if (cur.length > 0) paragraphs.push(cur.join(''))
    setFlomoStatus('sending')
    // 每段一張卡，依文字去重；來源記住書名（雲端同步會帶去其他裝置）
    reviewStorage.addMany(paragraphs, bookTitle)
    setFlomoStatus('ok')
    setFlomoBuffer([])
    setTimeout(() => setFlomoStatus('idle'), 2000)
  }

  // 📝 點筆記按鈕：有暫存就存，沒暫存就彈出 N 句選擇器
  const sendToFlomo = () => {
    if (flomoBuffer.length > 0) {
      sendToFlomoWithContent(flomoBuffer)
    } else {
      setShowFlomoNPicker(v => !v)
    }
  }

  // 找出當前在第幾個循環
  const currentCycleIdx = useMemo(() => {
    const capped = Math.min(sentencesRead, totalForProgress)
    // 未開始讀（0 句）屬於第 1 個循環；否則會跌到「最後一個循環」而出現負進度
    if (capped <= 0) return 0
    for (let i = 0; i < cycleData.boundaries.length - 1; i++) {
      if (capped > cycleData.boundaries[i] && capped <= cycleData.boundaries[i + 1]) return i
    }
    return cycleData.count - 1
  }, [sentencesRead, totalForProgress, cycleData])

  // 🖌️ 墨暈動畫狀態
  const [inkKey, setInkKey] = useState(0)
  const inkTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 調整循環句數設定時重置記錄，避免即時誤觸發墨暈／呼吸提示
  useEffect(() => {
    prevCycleIdxRef.current = -1
  }, [cycleMin, cycleMax])

  // 偵測循環切換，顯示提示
  useEffect(() => {
    if (prevCycleIdxRef.current === -1) {
      prevCycleIdxRef.current = currentCycleIdx
      return
    }
    if (currentCycleIdx !== prevCycleIdxRef.current) {
      const prevIdx = prevCycleIdxRef.current
      prevCycleIdxRef.current = currentCycleIdx
      const sz = cycleData.sizes[currentCycleIdx]
      setCycleToast(`第 ${currentCycleIdx + 1} 循環 · ${sz} 句`)
      if (cycleToastTimer.current) clearTimeout(cycleToastTimer.current)
      cycleToastTimer.current = setTimeout(() => setCycleToast(null), 2500)
      // 每看完 6 個循環（進入第 6、12、18… 個循環）→ 呼吸休息動畫
      // 跟讀模式（錄音書 + 跟讀開住）唔出：錄音照播緊，彈出嚟會打斷聽
      // 🖌️ 每完成一個循環（向前）：墨暈漾開
      if (currentCycleIdx > prevIdx) {
        setInkKey(Date.now())
        if (inkTimer.current) clearTimeout(inkTimer.current)
        inkTimer.current = setTimeout(() => setInkKey(0), 1400)
      }
      // 每 6 個循環：叮咚提示音（同地鐵到站一樣）
      if (currentCycleIdx > prevIdx && currentCycleIdx % 6 === 0) chime()
      if (currentCycleIdx > prevIdx && currentCycleIdx % 6 === 0 && !(hasBookAudio && followAudio)) {
        setShowBreathing(true)
      }
    }
  }, [currentCycleIdx, cycleData.sizes, hasBookAudio, followAudio])

  const cycleStart  = cycleData.boundaries[currentCycleIdx]
  const cycleSize   = cycleData.sizes[currentCycleIdx]
  const posInCycle  = Math.min(sentencesRead - cycleStart, cycleSize)

  // 當前循環的最大填充高度（線性遞增，最後一個循環 = 100%）
  const maxFill = (currentCycleIdx + 1) / cycleData.count

  // 再戰一場：由當前句開始新一場戰鬥（同一目標、同一隻怪）
  // 書剩低句數唔夠一場先唔顯示「再戰」掣
  const canRematch = readingGoal > 0 && (sentences.length - 1 - currentIndex) >= readingGoal
  const scheduleGoalStep = (fn: () => void, ms: number) => {
    if (goalStageTimerRef.current) clearTimeout(goalStageTimerRef.current)
    goalStageTimerRef.current = setTimeout(() => {
      goalStageTimerRef.current = null
      fn()
    }, ms)
  }
  const finishGoalFlow = (action: 'rematch' | 'home') => {
    setGoalStage('idle')
    setGoalReviewNote(null)
    setGoalReviewIdx(0)
    setGoalReviewStatus('idle')
    if (action === 'home') {
      onReset()
      return
    }
    setStartIndex(currentIndex)
    setGoalCompleted(false)
    setVictory(null)
    passedCheckpoints.current = new Set()
  }
  const advanceFromVictory = (action: 'rematch' | 'home') => {
    if (goalStage !== 'victory') return
    goalPendingActionRef.current = action
    if (!goalReviewNote) {
      finishGoalFlow(action)
      return
    }
    setGoalReviewIdx(0)
    setGoalReviewDir('next')
    setGoalReviewStatus('idle')
    if (isEink) {
      setGoalStage('review')
      return
    }
    // 勝利卡輕輕後退淡出後，半屏筆記抽屜緊接滑出
    setGoalStage('victory-exit')
    scheduleGoalStep(() => setGoalStage('review'), 180)
  }
  const closeGoalReview = () => {
    if (goalStage !== 'review') return
    const action = goalPendingActionRef.current
    if (isEink) {
      finishGoalFlow(action)
      return
    }
    setGoalStage('review-exit')
    scheduleGoalStep(() => finishGoalFlow(action), 240)
  }
  const goalReviewNext = () => {
    if (goalReviewIdx < goalReviewSentences.length - 1) {
      setGoalReviewDir('next')
      setGoalReviewIdx(i => i + 1)
    }
  }
  const goalReviewPrev = () => {
    if (goalReviewIdx > 0) {
      setGoalReviewDir('prev')
      setGoalReviewIdx(i => i - 1)
    }
  }
  const handleGoalReviewStageTap = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    if (target.closest('button, a, [role="button"]')) return
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const relX = (e.clientX - rect.left) / rect.width
    if (relX < 0.35) goalReviewPrev()
    else goalReviewNext()
  }
  const drawGoalReviewNote = (excludeId?: string) => {
    if (goalReviewStatus !== 'idle') return
    const picked = pickGoalReviewNote(excludeId)
    setGoalReviewNote(picked.note)
    setGoalReviewIdx(0)
    setGoalReviewDir('next')
    setGoalReviewStatus('idle')
    setHasMultipleNotes(picked.total > 1)
  }
  const handleGoalReviewKnown = () => {
    if (!goalReviewNote || goalReviewStatus !== 'idle') return
    markReviewKnown(goalReviewNote.id)
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('msw-local-change'))
    setGoalReviewStatus('known')
    if (isEink) {
      finishGoalFlow(goalPendingActionRef.current)
      return
    }
    scheduleGoalStep(() => {
      setGoalStage('review-exit')
      scheduleGoalStep(() => finishGoalFlow(goalPendingActionRef.current), 240)
    }, 520)
  }
  const handleGoalReviewAgain = () => {
    if (!goalReviewNote || goalReviewStatus !== 'idle') return
    reviewStorage.markAgainLater(goalReviewNote.id)
    reviewStorage.sessionMarkKnown(goalReviewNote.id)
    setReviewTick(t => t + 1)
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('msw-local-change'))
    setGoalReviewStatus('again')
    if (isEink) {
      finishGoalFlow(goalPendingActionRef.current)
      return
    }
    scheduleGoalStep(() => {
      setGoalStage('review-exit')
      scheduleGoalStep(() => finishGoalFlow(goalPendingActionRef.current), 240)
    }, 420)
  }

  // ── ④ 合併單條：一條 bar 顯示成個循環（普通 + 墨水屏共用數值） ──
  const mergedBarWidth = Math.min(100, Math.max(0, (cycleSize > 0 ? posInCycle / cycleSize : 0) * maxFill * 100))
  // ① 戰鬥征途：勇者位置 = 目標進度
  const questPct = readingGoal > 0 ? Math.min((Math.max(sentencesRead, 0) / readingGoal) * 100, 100) : 0
  // 🚇 地鐵站：章節 → 偵測標題 → 平均分站（每本書計一次）
  const stations = useMemo(() => computeStations(sentences, chapters), [sentences, chapters])
  // ⑤ 全書薄條：今日疆土分段
  const bookBeforePct = sentences.length > 1 ? (startIndex / (sentences.length - 1)) * 100 : 0
  const bookTodayPct = sentences.length > 1 ? (Math.max(currentIndex - startIndex, 0) / (sentences.length - 1)) * 100 : 0

  const getProgressColor = () => {
    if (einkMode) return '#000000'
    if (goalCompleted) return '#22c55e'
    return displaySettings.progressColor
  }

  // 根據進度百分比插值計算單一顏色：紅(0%) → 黃(50%) → 瑞幸藍(100%)
  const getBarColor = (pct: number): string => {
    if (einkMode) return '#000000'   // 墨水屏：純黑
    if (goalCompleted) return '#22c55e'
    const stops = [
      { p: 0,   r: 239, g: 68,  b: 68  },  // #EF4444 紅
      { p: 50,  r: 234, g: 179, b: 8   },  // #EAB308 黃
      { p: 100, r: 0,   g: 164, b: 228 },  // #00A4E4 瑞幸藍
    ]
    const capped = Math.min(Math.max(pct, 0), 100)
    let from = stops[0], to = stops[1]
    for (let i = 0; i < stops.length - 1; i++) {
      if (capped >= stops[i].p && capped <= stops[i + 1].p) {
        from = stops[i]; to = stops[i + 1]; break
      }
    }
    const t = (to.p === from.p) ? 0 : (capped - from.p) / (to.p - from.p)
    const r = Math.round(from.r + (to.r - from.r) * t)
    const g = Math.round(from.g + (to.g - from.g) * t)
    const b = Math.round(from.b + (to.b - from.b) * t)
    return `rgb(${r},${g},${b})`
  }
  const textFontFamily = fontFamily.includes(',')
    ? fontFamily
    : `"${fontFamily}", system-ui, -apple-system, sans-serif`

  // ── E-ink 墨水屏模式 ──
  const isEink = einkMode
  // 墨水屏模式配色：純白底 + 純黑（避免暖灰底在真墨水屏造成刷新殘影）
  const einkTheme = {
    bg: '#ffffff',
    text: '#000000',
    muted: '#555555',
    cardBorder: '#000000',
    barColor: '#000000',
    barTrack: '#e5e5e5',
  }
  const toggleEinkMode = () => {
    const next = !einkMode
    setEinkMode(next)
    if (typeof window !== 'undefined') localStorage.setItem('eink-mode', String(next))
  }

  // ── Paper 模式主題 ──
  const isPaper = readerMode === 'paper'
  const wp = isPaper ? wpPaper : wpDefault
  const wpBg = wp.id === 'custom' ? (wpCustomUrl ? `url("${wpCustomUrl}")` : null) : presetUrl(wp.id)
  const wpActive = !isEink && wp.id !== 'none' && !!wpBg
  const paperTheme = {
    bg: '#fdfaf3',
    text: '#3a342b',
    muted: '#a89d8a',
    cardBg: '#fffef8',
    cardShadow: '0 1px 0 #f0e9d8, 0 12px 32px rgba(120,90,40,.08)',
    border: '#ebe2cd',
    accentColor: '#a16207',
    fontFamily: '"Noto Serif TC", STSong, "Songti TC", "宋體", Georgia, serif',
  }

  // 🎨 紙本模式暖色（墨啡／赭石／淡金），取代藍紫綠
  const warm = {
    track: '#efe6d2', track2: '#f4ecdb', tick: '#dccaa4',
    fill: 'linear-gradient(90deg,#d8b98a,#a0723f)', strong: '#a0723f',
    quest: 'linear-gradient(90deg,#e3cfa8,#b08d57)',
    btnBg: 'rgba(253,250,243,0.85)', btnBorder: '#e2d3b3', btnText: '#8a6a3c', okBg: '#8a6a3c',
  }

  // 📜 紙本模式精簡進度：同正文一樣闊、左右留白、三條幼線統一粗細，平時半透明，滑鼠移上去先清楚
  // 進度條保持彩色（用戶鍾意原本有顏色嘅版本）；精簡版保留備用
  const paperBars = false as boolean
  const renderPaperHud = () => {
    const dot = (left: number, on: boolean) => (
      <span key={left} style={{ position: 'absolute', left: `${left}%`, top: '50%', width: 5, height: 5, borderRadius: 99, transform: 'translate(-50%,-50%)', background: on ? warm.strong : warm.tick, transition: 'background .3s' }} />
    )
    const track = (h: number, children: React.ReactNode, mt = 0) => (
      <div style={{ position: 'relative', height: h, borderRadius: 99, background: warm.track, marginTop: mt }}>{children}</div>
    )
    return (
      <div className="paper-hud" style={{ maxWidth: 'min(900px, 80vw)', margin: '0 auto', padding: '10px 0 4px', fontFamily: paperTheme.fontFamily }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 11, letterSpacing: '0.08em', color: paperTheme.muted, marginBottom: 8 }}>
          <span>
            {battleMonster && <>{battleMonster.emoji} {battleMonster.name}{goalCompleted ? ' · 已擊敗' : ''}　</>}
            第 {currentCycleIdx + 1}/{cycleData.count} 循環 · {Math.max(posInCycle, 0)}/{cycleSize} 句
          </span>
          <span className="tabular-nums" style={{ color: battleMonster && !goalCompleted ? paperTheme.accentColor : paperTheme.muted }}>
            {battleMonster ? (goalCompleted ? `+${xpForGoal(readingGoal)} XP · ` : `HP ${battleHp}/${readingGoal} · `) : ''}{mergedBarWidth.toFixed(0)}%
          </span>
        </div>
        {/* 循環進度 */}
        {track(3, <>
          <div style={{ position: 'absolute', inset: 0, width: `${mergedBarWidth}%`, borderRadius: 99, background: warm.fill, transition: 'width .35s var(--ease-out)' }} />
          {[25, 50, 75].map(m => dot(m, mergedBarWidth >= m))}
        </>)}
        {/* 打怪征途（有目標先顯示）：細勇者行向怪物 */}
        {battleMonster && track(3, <>
          <div style={{ position: 'absolute', inset: 0, width: `${questPct}%`, borderRadius: 99, background: warm.quest, transition: 'width .35s var(--ease-out)' }} />
          {[25, 50, 75].map(m => dot(m, questPct >= m))}
          <span style={{ position: 'absolute', left: `${Math.min(questPct, 97)}%`, top: '50%', transform: 'translate(-50%,-55%)', fontSize: 11, lineHeight: 1, transition: 'left .35s var(--ease-out)', animation: hudShake ? 'gamify-hero-step 350ms var(--ease-out)' : undefined }}>⚔️</span>
          <span style={{ position: 'absolute', right: -4, top: '50%', transform: 'translate(0,-55%)', fontSize: 11, lineHeight: 1, filter: goalCompleted ? 'grayscale(1)' : undefined, opacity: goalCompleted ? 0.5 : 1 }}>{battleMonster.emoji}</span>
        </>, 10)}
        {/* 全書：之前讀咗＋今日 */}
        <div title={`全書 ${currentIndex + 1}/${sentences.length} 句`} style={{ position: 'relative', height: 2, borderRadius: 99, background: warm.track2, marginTop: 10, overflow: 'hidden' }}>
          <div style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: `${bookBeforePct}%`, background: '#e6d6b3' }} />
          <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${bookBeforePct}%`, width: `${bookTodayPct}%`, background: '#b7791f', transition: 'width .35s var(--ease-out)' }} />
        </div>
      </div>
    )
  }

  const toggleReaderMode = () => {
    const next = readerMode === 'paper' ? 'default' : 'paper'
    setReaderMode(next)
    if (typeof window !== 'undefined') localStorage.setItem('reader-mode', next)
  }

  return (
    <div
      className={`cartoon-reader ${isEink ? 'cc-eink' : isPaper ? 'cc-paper' : 'cc-default'} min-h-screen flex flex-col overflow-x-hidden transition-all duration-300`}
      style={{
        backgroundColor: isEink ? einkTheme.bg : isPaper ? paperTheme.bg : displaySettings.backgroundColor,
        // 紙本模式：好淡嘅紙紋（SVG 雜訊），取代「刮花」感
        backgroundImage: isPaper && !isEink ? PAPER_GRAIN : undefined,
        paddingRight: (!isEink && showSidebar) ? SIDEBAR_WIDTH : 0,
        paddingLeft: pdfOffset,
        animation: isEink ? undefined : 'reader-in 340ms cubic-bezier(0.23,1,0.32,1) both',
        isolation: 'isolate',   // 壁紙層用 zIndex -1，要喺呢個容器入面
      }}
    >
      {/* 讀完正中紅印 */}
      {articleCompleted && dedaoColumn && (
        <div
          className="fixed inset-0 z-[80] pointer-events-none"
          style={{ animation: 'seal-stamp-in 900ms cubic-bezier(.2,1.4,.4,1) both, seal-stamp-fade 700ms ease 2000ms both' }}
        >
          <ReadSeal size={150} />
        </div>
      )}

      {/* 隱藏嘅 YouTube 背景音樂播放器（只作聲音用途） */}
      <style>{`
        .land-compact > :not(.hud-bars) { display: none !important; }
        .land-compact > .hud-bars { padding: 6px 12px 4px; }
        .land-compact .hud-hide { display: none !important; }
      `}</style>
      {/* 🖌️ 循環完成：墨暈漾開（墨水屏只淡淡閃一下） */}
      {inkKey > 0 && (isEink ? (
        <div key={inkKey} aria-hidden style={{ position: 'fixed', inset: 0, zIndex: 35, background: '#fff', pointerEvents: 'none', animation: 'cycle-eink-flash 180ms linear forwards' }} />
      ) : (
        <div key={inkKey} aria-hidden style={{
          position: 'fixed', left: '50%', top: '50%', width: '160vmax', height: '160vmax', borderRadius: '50%', zIndex: 35, pointerEvents: 'none',
          background: isPaper
            ? 'radial-gradient(circle, rgba(176,141,87,.34) 0%, rgba(176,141,87,.12) 45%, rgba(176,141,87,0) 70%)'
            : 'radial-gradient(circle, rgba(99,102,241,.22) 0%, rgba(99,102,241,.08) 45%, rgba(99,102,241,0) 70%)',
          animation: 'cycle-ink 1.3s cubic-bezier(.2,.7,.2,1) forwards',
        }} />
      ))}
 {/* 🖼️ 壁紙層 */}
      {wpActive && (
        <>
          <div aria-hidden style={{ position: 'fixed', inset: wp.blur ? -40 : 0, zIndex: -1, backgroundImage: wpBg!, backgroundSize: 'cover', backgroundPosition: 'center', filter: wp.blur ? `blur(${wp.blur}px)` : undefined, pointerEvents: 'none' }} />
          <div aria-hidden style={{ position: 'fixed', inset: 0, zIndex: -1, background: isPaper ? paperTheme.bg : displaySettings.backgroundColor, opacity: wp.wash / 100, pointerEvents: 'none' }} />
        </>
      )}
      {showWpPanel && (
        <WallpaperPanel
          modeLabel={isPaper ? '紙本模式' : '普通模式'}
          value={wp}
          customUrl={wpCustomUrl}
          onChange={v => { if (isPaper) { setWpPaper(v); saveWp('paper', v) } else { setWpDefault(v); saveWp('default', v) } }}
          onCustomUploaded={() => getCustomImageUrl().then(u => { if (wpCustomUrl) URL.revokeObjectURL(wpCustomUrl); setWpCustomUrl(u) })}
          onClose={() => setShowWpPanel(false)}
        />
      )}
      <div ref={ytMountRef} aria-hidden="true" style={{ position: 'fixed', width: 1, height: 1, left: -9999, top: -9999, pointerEvents: 'none', opacity: 0 }} />

      {/* 章節目錄抽屜（非墨水屏模式，有 chapters 才顯示）*/}
      {!isEink && showToc && chapters && chapters.length > 0 && (
        <>
          {/* 半透明遮罩 */}
          <div
            className="fixed inset-0 bg-black bg-opacity-20 z-40"
            onClick={() => setShowToc(false)}
          />
          {/* 側邊抽屜 */}
          <div
            className="fixed left-0 top-0 bottom-0 z-50 bg-white shadow-2xl flex flex-col"
            style={{ width: 280, maxWidth: '80vw' }}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <List className="w-4 h-4 text-indigo-500" />
                <span className="text-sm font-semibold text-gray-800">章節目錄</span>
              </div>
              <button
                onClick={() => setShowToc(false)}
                className="p-1 hover:bg-gray-100 rounded-lg text-gray-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul className="flex-1 overflow-y-auto py-2">
              {chapters.map((ch, i) => {
                const isActive = i === chapters.length - 1
                  ? currentIndex >= ch.startIndex
                  : currentIndex >= ch.startIndex && currentIndex < chapters[i + 1].startIndex
                return (
                  <li key={i}>
                    <button
                      className={`w-full text-left px-4 py-2.5 text-sm transition-colors hover:bg-indigo-50 ${isActive ? 'bg-indigo-50 text-indigo-700 font-medium' : 'text-gray-700'}`}
                      onClick={() => {
                        setCurrentIndex(ch.startIndex)
                        setShowToc(false)
                      }}
                    >
                      <span className="text-gray-300 mr-2 text-xs">#{i + 1}</span>
                      {ch.title}
                    </button>
                  </li>
                )
              })}
            </ul>
            <div className="px-4 py-2 border-t border-gray-50 text-xs text-gray-400">
              共 {chapters.length} 章
            </div>
          </div>
        </>
      )}

      {/* 下雨特效畫布：固定在全螢幕，不攔截點擊事件；eink 模式下隱藏 */}
      <canvas ref={canvasRef} className="fixed inset-0 pointer-events-none" style={{ zIndex: 1, display: isEink ? 'none' : 'block' }} />
      {/* 隱藏量尺：e-ink 自適應字體大小的 binary search 用 */}
      <div
        ref={measureDivRef}
        aria-hidden="true"
        style={{ position: 'fixed', top: 0, left: 0, visibility: 'hidden', pointerEvents: 'none', zIndex: -1 }}
      />

      {isPaper && (
        <style>{`
          .paper-cap { opacity: 0; pointer-events: none; transition: opacity .25s ease; }
          .paper-hdr:hover .paper-cap { opacity: 1; pointer-events: auto; }
          .paper-hud { opacity: .55; transition: opacity .25s ease; }
          .paper-hud:hover { opacity: 1; }
          .paper-foot:hover .paper-foot-cap { opacity: 1 !important; transform: translateX(-50%) translateY(0) !important; pointer-events: auto !important; }
        `}</style>
      )}
      {/* 📱 橫屏：頂欄收埋，右上角細掣叫返出嚟 */}
      {isLandscapePhone && (
        <button
          onClick={e => { e.stopPropagation(); setLandHdr(v => !v) }}
          aria-label={landHdr ? '收起頂欄' : '打開頂欄'}
          style={{
            position: 'fixed', top: 8, right: 10, zIndex: 47, width: 34, height: 34,
            borderRadius: isEink ? 0 : 999, border: isEink ? '1.5px solid #000' : '1px solid rgba(0,0,0,0.08)',
            background: isEink ? '#fff' : 'rgba(255,255,255,0.85)', color: isEink ? '#000' : '#6b7280',
            fontSize: 16, lineHeight: '32px', opacity: landHdr ? 1 : 0.55,
            boxShadow: isEink ? 'none' : '0 2px 8px rgba(0,0,0,0.08)', backdropFilter: 'blur(6px)',
          }}
        >{landHdr ? '✕' : '☰'}</button>
      )}
      {isLandscapePhone && landHdr && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 44, background: isEink ? 'transparent' : 'rgba(0,0,0,0.12)' }}
          onClick={e => { e.stopPropagation(); setLandHdr(false) }} />
      )}
      <header
        ref={headerRef}
        className={`${isPaper ? 'paper-hdr relative' : 'bg-white'}${isLandscapePhone && !landHdr ? ' land-compact' : ''}`}
        style={{
          ...(isEink
            ? { borderBottom: '2px solid #000', boxShadow: 'none' }
            : isPaper
              ? (wpActive ? { background: 'rgba(253,250,243,0.86)', backdropFilter: 'blur(8px)', boxShadow: 'none' } : { background: 'transparent', boxShadow: 'none' })
              : { boxShadow: '0 1px 3px rgba(0,0,0,.08)' }),
          ...(isLandscapePhone ? {
            position: 'fixed', top: 0, left: pdfOffset, right: 0, zIndex: 45,
            background: isEink ? '#fff' : isPaper ? paperTheme.bg : '#fff',
            paddingRight: 48, maxHeight: '85vh', overflowY: 'auto',
            // 收埋時只顯示進度條（工具列收起），撳 ☰ 先展開全部
            ...(landHdr ? {} : { background: isEink ? '#fff' : isPaper ? (wpActive ? 'rgba(253,250,243,0.86)' : 'rgba(253,250,243,0.92)') : 'rgba(255,255,255,0.92)', backdropFilter: 'blur(6px)', overflow: 'hidden' }),
          } : {}),
        }}
      >
        {isEink ? (
          /* ── 墨水屏極簡 Header：只剩書名、句數、⋯設定、🏠 ── */
          <div className="px-3 py-1.5 flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-bold text-black truncate max-w-[180px]" title={bookTitle}>{bookTitle}</span>
              <span className="text-xs text-gray-500 whitespace-nowrap flex-shrink-0">
                句 {currentIndex + 1}/{sentences.length}
              </span>
            </div>
            <div className="flex items-center gap-1 relative flex-shrink-0">
              {/* ⋯ 設定選單按鈕 */}
              <button
                onClick={() => setShowEinkMenu(v => !v)}
                className="px-2 py-1 text-sm font-bold"
                style={{ border: '1.5px solid #000', borderRadius: 4 }}
                title="設定"
              >⋯</button>
              {/* 返回首頁 */}
              <button
                onClick={onReset}
                className="px-2 py-1 text-sm font-bold"
                style={{ border: '1.5px solid #000', borderRadius: 4 }}
                title="返回首頁"
              >🏠</button>
              {/* ⋯ 展開的設定浮窗 */}
              {showEinkMenu && (
                <div
                  className="absolute top-full right-0 z-50 bg-white flex flex-col"
                  style={{ border: '2px solid #000', minWidth: 160, marginTop: 4 }}
                  onClick={() => setShowEinkMenu(false)}
                >
                  <div className="p-1" onClick={e => e.stopPropagation()}><FontSelector currentFont={fontFamily} onFontChange={handleFontChange} /></div>
                  <div className="p-1" style={{ borderTop: '1px solid #ccc' }} onClick={e => e.stopPropagation()}><KeyboardSettings shortcuts={shortcuts} onSave={handleShortcutsChange} /></div>
                  <div className="p-1" style={{ borderTop: '1px solid #ccc' }} onClick={e => e.stopPropagation()}><DisplaySettingsPanel settings={displaySettings} onSave={handleDisplaySettingsChange} /></div>
                  <button
                    onClick={toggleEinkMode}
                    className="p-2 text-sm text-left font-medium"
                    style={{ borderTop: '1px solid #ccc' }}
                  >🖊️ 關閉墨水屏模式</button>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* ── 正常模式 Header（紙本模式：改為 hover 頂部喚出的浮動膠囊）── */
          <div
            className={`flex items-center gap-2 ${isPaper ? 'paper-cap' : 'max-w-7xl mx-auto px-3 py-2 sm:py-4'}`}
            style={isPaper ? {
              position: 'relative', margin: '8px auto 0', width: 'max-content', maxWidth: '92vw',
              background: 'rgba(255,255,255,0.96)',
              border: '1px solid rgba(0,0,0,0.06)', borderRadius: 14, boxShadow: '0 10px 30px rgba(0,0,0,0.10)',
              padding: '8px 14px', zIndex: 45, flexWrap: 'nowrap',
            } : undefined}
          >
            {/* 返回首頁：永遠顯示在最左邊，手機上只顯示圖示 */}
            <button
              onClick={onReset}
              className="flex items-center gap-1 px-1.5 sm:px-3 py-1.5 text-gray-500 hover:bg-gray-100 rounded-lg transition-colors flex-shrink-0"
              title="返回首頁"
            >
              <Home className="w-5 h-5" />
              <span className="hidden sm:inline text-sm">首頁</span>
            </button>

            <div className="flex items-center space-x-2 flex-shrink-0">
              <BookOpen className="w-5 h-5 text-indigo-600" />
              {!showSearch && (
                <h1 className="text-sm sm:text-xl font-semibold text-gray-800 max-w-[100px] sm:max-w-xs md:max-w-sm truncate" title={bookTitle}>{bookTitle}</h1>
              )}
            </div>

            {/* 書內搜索框（展開時） */}
            {showSearch && (
              <div className="relative flex-1">
                <div className="flex items-center w-full px-3 py-1.5 border-2 border-indigo-400 rounded-full bg-white shadow-sm">
                  <Search className="w-4 h-4 text-gray-400 mr-2 flex-shrink-0" />
                  <input
                    autoFocus
                    type="text"
                    value={searchQuery}
                    onChange={(e) => handleSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') { setShowSearch(false); setSearchQuery(''); setSearchResults([]) }
                    }}
                    placeholder="搜索句子..."
                    className="flex-1 text-sm outline-none bg-transparent"
                  />
                  {searchQuery && (
                    <button onClick={() => { setSearchQuery(''); setSearchResults([]) }} className="ml-1 p-0.5 hover:bg-gray-100 rounded-full">
                      <X className="w-3.5 h-3.5 text-gray-400" />
                    </button>
                  )}
                </div>
                {searchQuery && (
                  <div className="absolute top-full left-0 mt-1 w-96 bg-white rounded-xl shadow-xl border border-gray-100 z-50 overflow-hidden">
                    {searchResults.length === 0 ? (
                      <div className="px-4 py-3 text-sm text-gray-400">無符合結果</div>
                    ) : (
                      <>
                        <div className="px-3 py-1.5 text-xs text-gray-400 border-b border-gray-50">
                          共 {searchResults.length} 個結果 · 點擊預覽上下文
                        </div>
                        <ul className="max-h-64 overflow-y-auto">
                          {searchResults.slice(0, 10).map((idx) => {
                            const sentence = sentences[idx]
                            const lower = sentence.toLowerCase()
                            const qLower = searchQuery.toLowerCase()
                            const matchPos = lower.indexOf(qLower)
                            const preview = sentence.length > 60
                              ? sentence.slice(Math.max(0, matchPos - 15), matchPos + searchQuery.length + 30) + '…'
                              : sentence
                            const before = preview.slice(0, preview.toLowerCase().indexOf(qLower))
                            const match = preview.slice(preview.toLowerCase().indexOf(qLower), preview.toLowerCase().indexOf(qLower) + searchQuery.length)
                            const after = preview.slice(preview.toLowerCase().indexOf(qLower) + searchQuery.length)
                            return (
                              <li key={idx}>
                                <button
                                  onClick={() => handleClickSearchResult(idx)}
                                  className="w-full px-4 py-2.5 text-left text-sm hover:bg-indigo-50 transition-colors flex items-start space-x-2"
                                >
                                  <Search className="w-3.5 h-3.5 text-gray-300 mt-0.5 flex-shrink-0" />
                                  <span className="text-gray-600 leading-snug">
                                    {before}
                                    <strong className="text-indigo-600 font-semibold">{match}</strong>
                                    {after}
                                  </span>
                                  <span className="text-xs text-gray-300 flex-shrink-0 ml-auto pl-2">#{idx + 1}</span>
                                </button>
                              </li>
                            )
                          })}
                          {searchResults.length > 10 && (
                            <li className="px-4 py-2 text-xs text-gray-400 border-t border-gray-50">
                              還有 {searchResults.length - 10} 個結果…
                            </li>
                          )}
                        </ul>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 右側工具列：橫向可滾動，手機可左滑看到更多 */}
            <div className="flex items-center gap-0.5 ml-auto overflow-x-auto scrollbar-hide flex-shrink-0 max-w-[60vw] sm:max-w-none">
              {/* 書內搜索按鈕 */}
              {!showSearch && (
                <button onClick={() => setShowSearch(true)} className="p-1.5 hover:bg-gray-100 rounded-lg transition-colors flex-shrink-0" title="書內搜索">
                  <Search className="w-4 h-4 text-gray-500" />
                </button>
              )}
              {/* 人物關係圖按鈕 */}
              <button onClick={() => setShowGraph(true)} className="p-1.5 hover:bg-indigo-50 rounded-lg transition-colors flex-shrink-0" title="人物關係圖">
                <Network className="w-4 h-4 text-indigo-500" />
              </button>
              {/* 章節目錄（只有 EPUB 有 chapters 才顯示）*/}
              {chapters && chapters.length > 0 && (
                <button
                  onClick={() => setShowToc(v => !v)}
                  className={`p-1.5 rounded-lg transition-colors flex-shrink-0 ${showToc ? 'bg-indigo-100 text-indigo-600' : 'text-gray-500 hover:bg-gray-100'}`}
                  title="章節目錄"
                >
                  <List className="w-4 h-4" />
                </button>
              )}
              {onOpenBook && <span className="hidden md:block flex-shrink-0"><SearchPanel onOpenBook={onOpenBook} /></span>}
              <span className="flex-shrink-0"><DictionaryPanel /></span>
              <span className="flex-shrink-0"><DisplaySettingsPanel settings={displaySettings} onSave={handleDisplaySettingsChange} /></span>
              <span className="hidden md:block flex-shrink-0"><KeyboardSettings shortcuts={shortcuts} onSave={handleShortcutsChange} /></span>
              <span className="flex-shrink-0"><FontSelector currentFont={fontFamily} onFontChange={handleFontChange} /></span>

              {/* 🌿 Flomo 按鈕組 */}
              <div className="flex items-center gap-0.5 flex-shrink-0">
                {/* ＋ 加入暫存 */}
                <button
                  onClick={addToFlomoBuffer}
                  className="px-1.5 py-1.5 rounded-lg text-sm font-bold transition-all"
                  style={{
                    background: flomoAddFlash ? '#bbf7d0' : '#f0fdf4',
                    color: flomoAddFlash ? '#15803d' : '#86efac',
                    transform: flomoAddFlash ? 'scale(1.2)' : 'scale(1)',
                    transition: 'transform 200ms cubic-bezier(0.23,1,0.32,1), background 200ms',
                  }}
                  title="加入筆記暫存"
                >
                  ＋
                </button>

                {/* 📝 儲存暫存做筆記（存入每日温習） */}
                <button
                  onClick={sendToFlomo}
                  disabled={flomoStatus === 'sending'}
                  className="px-2 py-1.5 rounded-lg text-sm flex items-center gap-1 disabled:opacity-50 relative"
                  style={{
                    background: flomoStatus === 'ok' ? '#dcfce7' : flomoStatus === 'error' ? '#fee2e2' : '#f0fdf4',
                    color: flomoStatus === 'ok' ? '#16a34a' : flomoStatus === 'error' ? '#dc2626' : '#15803d',
                  }}
                  title={flomoBuffer.length > 0 ? `儲存 ${flomoBuffer.length} 句做筆記（入每日温習）` : '儲存筆記（入每日温習）'}
                >
                  <span>{flomoStatus === 'sending' ? '⏳' : flomoStatus === 'ok' ? '✅' : flomoStatus === 'error' ? '❌' : '📝'}</span>
                  <span className="hidden sm:inline text-xs">
                    {flomoStatus === 'ok' ? '已儲存' : flomoStatus === 'error' ? '失敗' : '筆記'}
                  </span>
                  {/* 暫存計數徽章 */}
                  {flomoBuffer.length > 0 && flomoStatus === 'idle' && (
                    <span className="absolute -top-1.5 -right-1.5 w-4 h-4 bg-green-500 text-white rounded-full text-[10px] font-bold flex items-center justify-center leading-none">
                      {flomoBuffer.length}
                    </span>
                  )}
                </button>

                {/* 清空暫存按鈕（有暫存時才顯示） */}
                {flomoBuffer.length > 0 && (
                  <button
                    onClick={() => setFlomoBuffer([])}
                    className="px-1 py-1.5 rounded-lg text-xs text-gray-400 hover:text-red-400 hover:bg-red-50 transition-colors"
                    title="清空暫存"
                  >
                    ✕
                  </button>
                )}
              </div>

              <button
                onClick={() => setRainEnabled(v => !v)}
                className={`p-1.5 rounded-lg transition-colors flex-shrink-0 ${rainEnabled ? 'bg-blue-100 text-blue-500' : 'text-gray-400 hover:bg-gray-100'}`}
                title={rainEnabled ? '關閉雨聲' : '開啟下雨效果'}
              >
                <CloudRain className="w-4 h-4" />
              </button>
              <button
                onClick={() => setShowWpPanel(true)}
                className={`p-1.5 rounded-lg transition-colors flex-shrink-0 text-sm leading-none ${wpActive ? 'bg-indigo-50' : 'text-gray-400 hover:bg-gray-100'}`}
                title="壁紙"
              >🖼️</button>

              {/* 🎵 背景音樂播放器（有音樂文件才顯示）*/}
              {hasMusicFile && (() => {
                const fmt = (s: number) => {
                  if (!isFinite(s)) return '--:--'
                  const m = Math.floor(s / 60)
                  const sec = Math.floor(s % 60)
                  return `${m}:${sec.toString().padStart(2, '0')}`
                }
                return (
                  <div className="flex items-center gap-1 px-2 py-1 rounded-xl bg-purple-50 border border-purple-100 flex-shrink-0">
                    {/* 上一首（多首先顯示） */}
                    {trackCount > 1 && (
                      <button
                        onClick={() => playTrackDelta(-1)}
                        className="text-purple-400 hover:text-purple-700 transition-colors flex-shrink-0"
                        title="上一首"
                      >
                        <SkipBack className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {/* 靜音/播放切換 */}
                    <button
                      onClick={() => {
                        if (!musicEnabled) {
                          setMusicEnabled(true)
                          audioRef.current?.play().catch(() => {})
                        } else {
                          setMusicEnabled(false)
                        }
                      }}
                      className="text-purple-500 hover:text-purple-700 transition-colors flex-shrink-0"
                      title={musicEnabled ? '靜音' : '播放'}
                    >
                      {musicEnabled
                        ? <Music className="w-3.5 h-3.5" />
                        : <VolumeX className="w-3.5 h-3.5" />}
                    </button>
                    {/* 下一首（多首先顯示） */}
                    {trackCount > 1 && (
                      <button
                        onClick={() => playTrackDelta(1)}
                        className="text-purple-400 hover:text-purple-700 transition-colors flex-shrink-0"
                        title="下一首"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {/* 歌名 + 清單挑選（多首先顯示） */}
                    {trackCount > 1 && (
                      <div className="relative">
                        <button
                          onClick={() => setShowTrackPicker(v => !v)}
                          className="hidden md:flex items-center gap-0.5 text-[10px] text-purple-500 font-medium max-w-[110px] hover:text-purple-700"
                          title="揀一首播放"
                        >
                          <span className="truncate">{trackName || '選歌'}</span>
                          <List className="w-3 h-3 flex-shrink-0" />
                        </button>
                        {showTrackPicker && (
                          <>
                            <div className="fixed inset-0 z-40" onClick={() => setShowTrackPicker(false)} />
                            <div className="absolute right-0 bottom-full mb-2 w-56 max-h-64 overflow-y-auto bg-white rounded-xl shadow-xl border border-gray-100 z-50 p-1">
                              {trackListState.map((t, i) => (
                                <button
                                  key={t.id}
                                  onClick={() => playTrackAt(i)}
                                  className={`w-full flex items-center gap-2 px-2 py-2 rounded-lg text-left text-sm transition-colors ${i === curTrackIdx ? 'bg-purple-50 text-purple-700 font-medium' : 'text-gray-600 hover:bg-gray-50'}`}
                                >
                                  <span className="flex-shrink-0">{i === curTrackIdx ? '🔊' : (t.kind === 'youtube' ? '▶️' : '🎵')}</span>
                                  <span className="truncate flex-1">{t.name.replace(/\.[^.]+$/, '')}</span>
                                </button>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {/* 時間顯示 */}
                    <span className="text-[10px] text-purple-400 font-mono tabular-nums whitespace-nowrap">
                      {fmt(musicCurrentTime)}<span className="opacity-50"> / {fmt(musicDuration)}</span>
                    </span>

                    {/* 音量滑桿（永遠可見）*/}
                    <div className="flex items-center gap-1 ml-1">
                      <VolumeX className="w-3 h-3 text-purple-300 flex-shrink-0" />
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={musicVolume}
                        onChange={e => setMusicVolume(parseFloat(e.target.value))}
                        className="w-16 h-1 accent-purple-500 cursor-pointer"
                        title={`音量 ${Math.round(musicVolume * 100)}%`}
                      />
                      <Volume2 className="w-3 h-3 text-purple-400 flex-shrink-0" />
                    </div>
                  </div>
                )
              })()}
              <button
                onClick={toggleEinkMode}
                className="flex items-center gap-0.5 px-1.5 py-1.5 rounded-lg flex-shrink-0"
                style={{ color: '#6b7280' }}
                title="墨水屏模式"
              >
                <span className="text-sm">🖊️</span>
                <span className="hidden sm:inline text-sm">墨水屏</span>
              </button>
              <button
                onClick={toggleReaderMode}
                className="flex items-center gap-0.5 px-1.5 py-1.5 rounded-lg transition-colors flex-shrink-0"
                style={{ color: isPaper ? '#a16207' : '#6b7280', background: isPaper ? '#fef3c7' : 'transparent' }}
                title={isPaper ? '切換回預設模式' : '紙本質感'}
              >
                <span className="text-sm">{isPaper ? '📖' : '🖥️'}</span>
                <span className="hidden sm:inline text-sm">{isPaper ? '紙本' : '預設'}</span>
              </button>
            </div>
          </div>
        )}
        <div className="w-full hud-bars">
          {/* ── ⚔️ 戰況列：怪物 + HP，融合喺原進度條上方 ── */}
          {/* 普通模式：扣血震動 + HP 變色；墨水屏：純黑靜態文字，無動畫無轉場（避免殘影） */}
          {battleMonster && (
            <div className="flex items-center justify-between px-0.5" style={{ marginBottom: isEink ? 4 : 6 }}>
              <div className="flex items-center gap-1.5">
                <span
                  className="text-base leading-none"
                  style={isEink ? { fontSize: 15 } : {
                    display: 'inline-block',
                    animation: hudShake ? 'gamify-hud-shake 380ms var(--ease-out)' : undefined,
                    filter: goalCompleted ? 'grayscale(1)' : undefined,
                    opacity: goalCompleted ? 0.55 : 1,
                    transition: 'filter 400ms ease, opacity 400ms ease',
                  }}
                >
                  {battleMonster.emoji}
                </span>
                <span
                  className={isEink ? undefined : 'text-xs font-semibold text-gray-700'}
                  style={isEink ? { fontSize: 13, fontWeight: 700, color: '#000' } : undefined}
                >
                  {battleMonster.name}
                </span>
                {goalCompleted && (
                  <span
                    className={isEink ? undefined : 'text-xs font-semibold text-green-600'}
                    style={isEink ? { fontSize: 13, fontWeight: 700, color: '#000' } : undefined}
                  >
                    已擊敗！
                  </span>
                )}
              </div>
              <span
                className="text-xs tabular-nums font-medium"
                style={isEink
                  ? { fontSize: 13, fontWeight: 700, color: '#000' }
                  : { color: goalCompleted ? (paperBars ? '#7c8b4a' : '#16a34a') : (paperBars ? paperTheme.accentColor : battleBarColor) }}
              >
                {goalCompleted ? `⚡ +${xpForGoal(readingGoal)} XP` : `HP ${battleHp}/${readingGoal}`}
              </span>
            </div>
          )}

          {!isEink ? (
          /* ── 非墨水屏：④合併循環條 + ①②戰鬥征途 + ⑤今日疆土 ── */
          <>
          {/* ④ 合併循環條：一條 bar 顯示成個循環，50% 加粗中點刻度 = 上半/下半交界 */}
          <div
            className="hidden sm:flex justify-between text-xs mb-0.5 px-0.5 hud-hide"
            style={{ color: paperBars ? paperTheme.muted : getProgressColor() }}
          >
            <span>循環進度 · 第 {currentCycleIdx + 1}/{cycleData.count} 循環（{Math.max(posInCycle, 0)}/{cycleSize} 句）</span>
            <span className="tabular-nums">{mergedBarWidth.toFixed(0)}%</span>
          </div>
          <div className="w-full relative" style={{ height: 8 }}>
            <div className="absolute inset-0 rounded-full" style={{ background: paperBars ? warm.track : '#FFE3D9' }} />
            {/* 漸層色填充（紅→黃→瑞幸藍，沿用原插值邏輯；紙本模式用墨啡） */}
            <div
              className="absolute inset-y-0 left-0 rounded-full"
              style={{ width: `${mergedBarWidth}%`, background: paperBars ? warm.fill : getBarColor(mergedBarWidth), transition: 'all 0.3s' }}
            />
            {/* 發光尾端 */}
            {mergedBarWidth > 0.5 && (
              <div
                className="absolute top-1/2 rounded-full transition-all duration-300 pointer-events-none"
                style={{
                  left: `${mergedBarWidth}%`,
                  transform: 'translate(-50%,-50%)',
                  width: 14, height: 14,
                  backgroundColor: paperBars ? warm.strong : getBarColor(mergedBarWidth),
                  opacity: paperBars ? 0.35 : 0.5,
                  boxShadow: `0 0 8px 5px ${paperBars ? warm.strong : getBarColor(mergedBarWidth)}${paperBars ? '44' : '88'}`,
                }}
              />
            )}
            {/* 25/75 缺口 */}
            {[25, 75].map(m => (
              <div
                key={m}
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-10 pointer-events-none"
                style={{ left: `${m}%`, width: 2, height: 14, background: paperBars ? paperTheme.bg : 'white', borderRadius: 0 }}
              />
            ))}
            {/* 50% 加粗中點刻度 */}
            <div
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-10 pointer-events-none"
              style={{ left: '50%', width: 4, height: 18, background: paperBars ? warm.tick : '#a5b4fc', borderRadius: 2 }}
            />
          </div>

          {/* ①② 戰鬥征途：小勇者行向怪物 + 檢查點旗仔（有目標先顯示） */}
          {SHOW_QUEST_BAR && battleMonster && (
            <div className="w-full relative" style={{ height: 10, marginTop: 16 }}>
              <div className="absolute inset-0 rounded-full" style={paperBars ? { background: warm.track2, border: `1px solid ${paperTheme.border}` } : { background: '#FFF4E6', border: '2px solid #2E2A26' }} />
              <div
                className="absolute inset-y-0 left-0 rounded-full"
                style={{ width: `${questPct}%`, background: paperBars ? warm.quest : 'linear-gradient(90deg,#D5C8FF,#A78BFA)', transition: 'width 350ms var(--ease-out)' }}
              />
              {/* ② 檢查點旗仔：25/50/75，通過時著燈 + 閃光 */}
              {[25, 50, 75].map(m => (
                <div
                  key={m}
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 pointer-events-none"
                  style={{
                    left: `${m}%`, width: 2, height: 16,
                    background: questPct >= m ? (paperBars ? warm.strong : '#6366f1') : (paperBars ? warm.tick : '#c7d2fe'),
                    transition: 'background .3s',
                    animation: cpFlash === m ? 'gamify-cp-flash 700ms var(--ease-out)' : undefined,
                  }}
                >
                  <span style={{ position: 'absolute', top: -13, left: '50%', transform: 'translateX(-50%)', fontSize: 10, opacity: questPct >= m ? 1 : 0.35, transition: 'opacity .3s' }}>🚩</span>
                </div>
              ))}
              {/* ① 小勇者：企喺進度尖端，每讀一句踏前一步 */}
              <span
                className="pointer-events-none"
                style={{
                  position: 'absolute', left: `${Math.min(questPct, 96)}%`, top: '50%',
                  transform: 'translate(-50%,-58%)', fontSize: 16, zIndex: 12, display: 'inline-block',
                  transition: 'left 350ms var(--ease-out)',
                  filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.25))',
                  animation: hudShake ? 'gamify-hero-step 350ms var(--ease-out)' : undefined,
                }}
              >⚔️</span>
              {/* 怪物：右端等緊；HP 清零反白倒地 */}
              <span
                className="pointer-events-none"
                style={{
                  position: 'absolute', right: -2, top: '50%', transform: 'translate(0,-58%)',
                  fontSize: 17, zIndex: 11, display: 'inline-block',
                  animation: goalCompleted
                    ? 'gamify-monster-fall 900ms var(--ease-out) both'
                    : hudShake ? 'gamify-lane-hit 380ms var(--ease-out)' : undefined,
                }}
              >{battleMonster.emoji}</span>
            </div>
          )}

          {/* ⑤ 🚇 閱讀地鐵線（取代原本全書薄條）：每章一個站，到站叮咚 */}
          <SubwayLine stations={stations} index={currentIndex} total={sentences.length} marginTop={battleMonster ? 10 : 6} />

          {/* 📅 每日挑戰進度條（普通模式；紙本模式移入底部膠囊）*/}
          {!isPaper && dailyChallenge && !dailyChallenge.completed && (
            <div className="flex items-center gap-2 mt-2 px-0.5 hud-hide">
              <span style={{ fontSize: 11, color: '#6b7280', whiteSpace: 'nowrap', flexShrink: 0 }}>
                🎯 {dailyChallenge.type === 'kill_monsters'
                  ? `今日挑戰：擊敗 ${dailyChallenge.target} 隻怪獸`
                  : `今日挑戰：閱讀 ${dailyChallenge.target} 句`}
              </span>
              <div className="flex-1 relative h-1.5 rounded-full overflow-hidden" style={{ background: '#FFE3D9', minWidth: 40 }}>
                <div
                  style={{ height: '100%', width: `${Math.min((dailyChallenge.progress / dailyChallenge.target) * 100, 100)}%`, background: 'linear-gradient(90deg,#FFD166,#FF7A59)', borderRadius: 99, transition: 'width 350ms var(--ease-out)' }}
                />
              </div>
              <span style={{ fontSize: 11, color: '#6366f1', fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0 }}>
                {dailyChallenge.progress}/{dailyChallenge.target}
              </span>
            </div>
          )}
          {!isPaper && dailyChallenge?.completed && (
            <div className="flex items-center gap-1 mt-2 px-0.5">
              <span style={{ fontSize: 11, color: '#22c55e', fontWeight: 700 }}>✅ 今日挑戰已完成！+{dailyChallenge.bonusXP} XP</span>
            </div>
          )}
          </>
          ) : (
          /* ── 墨水屏：④合併循環條 + ①②戰鬥征途 + ⑤今日疆土（靜態高對比版，無動畫無轉場） ── */
          <>
          {/* ④ 合併循環條：純黑填充，50% 加粗中點刻度 */}
          <div
            className="flex justify-between mb-0.5 px-0.5"
            style={{ color: '#000', fontSize: 13, fontWeight: 600 }}
          >
            <span>第 {currentCycleIdx + 1}/{cycleData.count} 循環 · {Math.max(posInCycle, 0)}/{cycleSize} 句</span>
            <span className="tabular-nums">{mergedBarWidth.toFixed(0)}%</span>
          </div>
          {/* 點狀分段進度（墨水屏：虛線刻度軌 + 純色塊，無漸層無動畫） */}
          <div className="w-full relative" style={{ height: 8 }}>
            <div
              className="absolute inset-0"
              style={{ borderRadius: 3, background: 'repeating-linear-gradient(90deg, #9ca3af 0 1px, transparent 1px 6px)' }}
            />
            <div
              className="absolute inset-y-0 left-0"
              style={{ width: `${mergedBarWidth}%`, background: '#000', borderRadius: 3, transition: 'none' }}
            />
          </div>

          {/* ①② 戰鬥征途（墨水屏版） */}
          {SHOW_QUEST_BAR && battleMonster && (
            <div className="w-full relative" style={{ height: 12, marginTop: 18 }}>
              <div className="absolute inset-0 rounded-full" style={{ background: '#fff', border: '1.5px solid #000' }} />
              <div
                className="absolute inset-y-0 left-0 rounded-full overflow-hidden"
                style={{ width: `${questPct}%`, background: 'repeating-linear-gradient(45deg, #000 0 4px, #fff 4px 8px)', transition: 'none' }}
              />
              {/* ② 檢查點：通過實心黑加粗，未過幼灰 */}
              {[25, 50, 75].map(m => (
                <div
                  key={m}
                  className="absolute z-10 pointer-events-none"
                  style={{
                    left: `${m}%`, top: -3, bottom: -3,
                    width: questPct >= m ? 3 : 1,
                    background: questPct >= m ? '#000' : '#888',
                    transform: 'translateX(-50%)',
                  }}
                >
                  <span style={{ position: 'absolute', top: -14, left: '50%', transform: 'translateX(-50%)', fontSize: 10, opacity: questPct >= m ? 1 : 0.3 }}>🚩</span>
                </div>
              ))}
              {/* ① 勇者：靜態企喺進度尖端（位置跟翻頁更新，無動畫） */}
              <span
                className="pointer-events-none"
                style={{ position: 'absolute', left: `${Math.min(questPct, 96)}%`, top: '50%', transform: 'translate(-50%,-58%)', fontSize: 16, zIndex: 12, display: 'inline-block' }}
              >⚔️</span>
              {/* 怪物：右端等緊；擊敗後轉灰（靜態轉換） */}
              <span
                className="pointer-events-none"
                style={{
                  position: 'absolute', right: -2, top: '50%', transform: 'translate(0,-58%)',
                  fontSize: 17, zIndex: 11, display: 'inline-block',
                  filter: goalCompleted ? 'grayscale(1)' : undefined,
                  opacity: goalCompleted ? 0.4 : 1,
                }}
              >{battleMonster.emoji}</span>
            </div>
          )}

          {/* ⑤ 全書薄條 + 今日疆土：中灰=之前讀咗，黑=今日疆土，淺灰=未讀 */}
          <div
            className="w-full relative rounded-full overflow-hidden"
            style={{ height: 8, background: isPaper ? '#F0E2C8' : '#FFE3D9', border: isEink ? '1px solid #000' : '2px solid #2E2A26', marginTop: battleMonster ? 10 : 6 }}
            title={`全書 ${currentIndex + 1}/${sentences.length} 句 · 今日讀咗 ${Math.max(currentIndex - startIndex, 0) + 1} 句`}
          >
            <div className="absolute inset-y-0 left-0" style={{ width: `${bookBeforePct}%`, background: '#6ED3B6' }} />
            <div
              className="absolute inset-y-0"
              style={{ left: `${bookBeforePct}%`, width: `${bookTodayPct}%`, background: isEink ? '#000' : '#2E2A26', transition: 'none' }}
            />
          </div>
          </>
          )}
        </div>
      </header>

      {/* 循環完成氣泡（4b）：錨在循環進度游標下方，白底小膠囊 */}
      {!isEink && (
        <div
          className="fixed z-50 pointer-events-none transition-all duration-200"
          style={{
            top: 92,
            left: `clamp(16px, ${mergedBarWidth}%, calc(100vw - 16px))`,
            transform: `translateX(-50%) translateY(${cycleToast ? '0' : '-4px'})`,
            opacity: cycleToast ? 1 : 0,
          }}
        >
          <div className="flex flex-col items-center">
            {/* 小箭頭指向游標 */}
            <div style={{ width: 0, height: 0, borderLeft: '5px solid transparent', borderRight: '5px solid transparent', borderBottom: '6px solid #ffffff', filter: 'drop-shadow(0 -1px 1px rgba(0,0,0,0.04))' }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, background: '#ffffff', border: '1px solid rgba(99,102,241,0.2)', borderRadius: 999, padding: '6px 12px', boxShadow: '0 6px 20px rgba(0,0,0,0.08)', whiteSpace: 'nowrap' }}>
              <Check className="w-3 h-3" style={{ stroke: '#16a34a', strokeWidth: 2.5 }} />
              <span style={{ fontSize: 12, fontWeight: 600, color: '#4f46e5' }}>{cycleToast}</span>
            </div>
          </div>
        </div>
      )}

      {/* ② 檢查點 micro-toast */}
      <div
        className="fixed top-32 left-1/2 -translate-x-1/2 z-50 pointer-events-none transition-all duration-500"
        style={{ opacity: cpToast ? 1 : 0, transform: `translateX(-50%) translateY(${cpToast ? '0px' : '-8px'})` }}
      >
        <div className="px-4 py-2 bg-indigo-600/85 backdrop-blur-sm text-white text-sm font-medium rounded-full shadow-lg whitespace-nowrap">
          {cpToast}
        </div>
      </div>

      {/* 💎 幸運加成：墨水屏靜態版（黑框、無動畫） */}
      {isEink && luckyReward && (
        <div className="fixed left-0 right-0 z-50 pointer-events-none flex justify-center" style={{ top: 12 }}>
          <div style={{ background: '#fff', border: '2px solid #000', padding: '6px 14px', display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#000', fontSize: 15 }}>
            <span style={{ fontSize: 18 }}>{luckyReward.emoji}</span>
            <span>{luckyReward.label}</span>
            <span>+{luckyReward.xp} XP</span>
          </div>
        </div>
      )}

      {/* 💎 幸運加成：真實特效（只喺畫面上方發生，唔遮正文）＋ 細細粒 XP 膠囊 */}
      {!isEink && luckyReward && (
        <div className="fixed inset-0 z-50 pointer-events-none overflow-hidden" aria-hidden>
          {/* ⭐ 流星：由右上劃過去左邊 */}
          {luckyReward.emoji === '⭐' && (
            <div className="lucky-fx" style={{ position: 'absolute', top: 0, left: 0, animation: 'lucky-meteor 1300ms cubic-bezier(0.3,0.1,0.6,1) both' }}>
              <div style={{ position: 'relative', transform: 'rotate(-18deg)', transformOrigin: 'left center' }}>
                <div style={{ position: 'absolute', left: 6, top: -2, width: 180, height: 4, borderRadius: 4, background: 'linear-gradient(90deg, rgba(255,255,255,0.95), rgba(253,224,71,0.6) 30%, rgba(244,114,182,0.25) 65%, transparent)' }} />
                <div style={{ position: 'absolute', left: -9, top: -9, width: 18, height: 18, borderRadius: 999, background: 'radial-gradient(circle, #fff 30%, #fde047 60%, transparent 72%)', boxShadow: '0 0 18px 6px rgba(253,224,71,0.7)' }} />
              </div>
            </div>
          )}
          {/* ⚡ 閃電：上方劈一下＋畫面邊緣閃白 */}
          {luckyReward.emoji === '⚡' && (
            <>
              <div className="lucky-fx" style={{ position: 'absolute', inset: 0, boxShadow: 'inset 0 0 80px 10px rgba(199,210,254,0.9)', animation: 'lucky-flash 700ms ease both' }} />
              <svg className="lucky-fx" viewBox="0 0 60 120" style={{ position: 'absolute', top: '3vh', left: '50%', width: 56, height: 112, marginLeft: -28, filter: 'drop-shadow(0 0 10px rgba(129,140,248,0.9)) drop-shadow(0 0 22px rgba(255,255,255,0.8))', animation: 'lucky-bolt 900ms ease both' }}>
                <polygon points="34,0 8,66 28,66 18,120 54,46 33,46 46,0" fill="#fef9c3" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
              </svg>
            </>
          )}
          {/* 🍀 幸運草：由頂飄落 */}
          {luckyReward.emoji === '🍀' && [8, 22, 37, 50, 63, 78, 91].map((x, i) => (
            <span key={i} className="lucky-fx" style={{
              position: 'absolute', top: -40, left: `${x}%`, fontSize: 22 + (i % 3) * 5,
              animation: `lucky-leaf ${1500 + (i % 3) * 250}ms ease-in ${i * 90}ms both`,
              ['--drift' as string]: `${(i % 2 ? 1 : -1) * (18 + i * 4)}px`,
            }}>🍀</span>
          ))}
          {/* 💎 寶石：跌落嚟閃一閃，再四濺星火 */}
          {luckyReward.emoji === '💎' && (
            <div style={{ position: 'absolute', top: '4vh', left: '50%' }}>
              <span className="lucky-fx" style={{ position: 'absolute', left: -20, fontSize: 40, lineHeight: 1, animation: 'lucky-gem-drop 1400ms cubic-bezier(0.34,1.56,0.64,1) both', filter: 'drop-shadow(0 0 12px rgba(56,189,248,0.8))' }}>💎</span>
              {LUCKY_SPARKS.map((sp, i) => (
                <div key={i} className="lucky-fx" style={{
                  position: 'absolute', width: 8, height: 8, borderRadius: '50%', top: 60, left: -4,
                  background: sp.color, animation: 'gamify-lucky-spark 650ms ease 500ms both',
                  ['--spark-dx' as string]: sp.dx, ['--spark-dy' as string]: sp.dy,
                }} />
              ))}
            </div>
          )}
          {/* 細細粒 XP 膠囊（頂部，唔遮正文） */}
          <div style={{ position: 'absolute', top: 'max(12px, 2.5vh)', left: 0, right: 0, display: 'flex', justifyContent: 'center' }}>
            <div style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              background: luckyReward.color, color: '#fff', borderRadius: 999,
              padding: '6px 14px', fontSize: 14, fontWeight: 800,
              boxShadow: `0 6px 18px ${luckyReward.shadow}`,
              animation: luckyFading ? 'lucky-pill-out 420ms ease forwards' : 'lucky-pill-in 420ms cubic-bezier(0.34,1.56,0.64,1) 250ms both',
            }}>
              <span style={{ fontSize: 16 }}>{luckyReward.emoji}</span>
              <span style={{ fontWeight: 600, opacity: 0.9 }}>{luckyReward.label}</span>
              <span>+{luckyReward.xp} XP</span>
            </div>
          </div>
        </div>
      )}

      {/* 📄 參考 PDF 面板（左側；窄螢幕全屏） */}
      <input ref={pdfInputRef} type="file" accept="application/pdf,.pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden" onChange={handlePdfPicked} />
      {showPdf && pdfDoc && (
        <DocViewer
          key={pdfDoc.name + pdfDoc.blob.size}
          layout="panel"
          blob={pdfDoc.blob}
          name={pdfDoc.name}
          kind={/\.docx$/i.test(pdfDoc.name) || pdfDoc.blob.type.includes('wordprocessingml') ? 'docx' : 'pdf'}
          isEink={isEink}
          panelWidth={pdfWide ? pdfPanelW : '100%'}
          scrollKey={'pdf-scroll:' + bookId}
          onClose={() => setPdfOpen(false)}
          extraActions={<>
            <button className={isEink ? 'px-1.5 py-1 text-xs text-black border border-black' : 'px-1.5 py-1 rounded-lg text-xs text-gray-500 hover:text-gray-800 hover:bg-gray-100'} onClick={() => pdfInputRef.current?.click()} title="換另一份參考檔">換檔</button>
            <button className={isEink ? 'px-1.5 py-1 text-xs text-black border border-black' : 'px-1.5 py-1 rounded-lg text-xs text-gray-400 hover:text-red-500 hover:bg-red-50'} onClick={removePdf} title="由呢本書移除（講稿庫仍保留）">移除</button>
          </>}
        />
      )}

      {showAudioKeys && hasBookAudio && (
        <AudioKeysPanel
          config={audioKeys}
          onChange={setAudioKeys}
          onClose={() => setShowAudioKeys(false)}
          reservedKeys={[shortcuts.nextSentence, shortcuts.previousSentence, shortcuts.returnHome].map(k => (k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k))}
          isEink={isEink}
        />
      )}

      {/* 🎧 書本錄音播放器（左下角） */}
      {hasBookAudio && (() => {
        const fmtT = (t: number) => { if (!isFinite(t)) return '--:--'; const m = Math.floor(t / 60); return `${m}:${String(Math.floor(t % 60)).padStart(2, '0')}` }
        const pct = bookAudioDur > 0 ? (bookAudioTime / bookAudioDur) * 100 : 0
        return (
          <div
            className="fixed bottom-6 flex items-center gap-2 select-none"
            onClick={e => e.stopPropagation()}
            style={isEink ? {
              zIndex: 42,   // 要高過紙本模式底部嘅隱形感應區（z 40），否則右半邊撳唔到
              left: pdfOffset + 16,
              background: '#fff', border: '2px solid #000', borderRadius: 0, padding: '6px 10px',
            } : {
              zIndex: 42,
              left: pdfOffset + 16,
              background: 'rgba(255,255,255,0.95)', border: '1px solid #e0e7ff', borderRadius: 999,
              padding: '6px 12px 6px 6px', boxShadow: '0 6px 20px rgba(79,70,229,0.15)',
            }}
          >
            {proofMsg && (
              <div style={{ position: 'absolute', left: 0, bottom: 'calc(100% + 8px)', whiteSpace: 'nowrap', fontSize: 12, fontWeight: 600,
                padding: '6px 12px', borderRadius: isEink ? 0 : 999, background: isEink ? '#fff' : '#7c3aed', color: isEink ? '#000' : '#fff',
                border: isEink ? '2px solid #000' : 'none', boxShadow: isEink ? 'none' : '0 6px 18px rgba(124,58,237,0.3)' }}>
                {proofMsg}
              </div>
            )}
            <button
              onClick={toggleBookAudio}
              className="flex items-center justify-center flex-shrink-0"
              style={isEink
                ? { width: 34, height: 34, background: '#000', color: '#fff', fontSize: 14, fontWeight: 700 }
                : { width: 34, height: 34, borderRadius: 999, background: '#4f46e5', color: '#fff', fontSize: 13 }}
              title={`${bookAudioPlaying ? '暫停錄音' : '播放錄音'}（${(audioKeys.keys.playPause || []).map(prettyCombo).join(' / ') || '未設快捷鍵'}）`}
            >
              {bookAudioPlaying ? '❚❚' : '▶'}
            </button>
            <button onClick={() => seekBookAudio(-audioKeys.shortJump)} title={`倒退 ${audioKeys.shortJump} 秒（${(audioKeys.keys.back || []).map(prettyCombo).join(' / ') || '未設快捷鍵'}）`}
              style={{ fontSize: 12, fontWeight: 600, color: isEink ? '#000' : '#6366f1', padding: '0 2px' }}>−{audioKeys.shortJump}</button>
            <div className="flex flex-col" style={{ minWidth: 92 }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: isEink ? '#000' : '#4338ca', fontVariantNumeric: 'tabular-nums' }}>
                🎧 {fmtT(bookAudioTime)} / {fmtT(bookAudioDur)}
              </span>
              <div style={{ height: 3, marginTop: 3, background: isEink ? '#ddd' : '#e0e7ff', borderRadius: 2, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${pct}%`, background: isEink ? '#000' : '#6366f1' }} />
              </div>
            </div>
            <button onClick={() => seekBookAudio(audioKeys.shortJump)} title={`快進 ${audioKeys.shortJump} 秒（${(audioKeys.keys.fwd || []).map(prettyCombo).join(' / ') || '未設快捷鍵'}）`}
              style={{ fontSize: 12, fontWeight: 600, color: isEink ? '#000' : '#6366f1', padding: '0 2px' }}>+{audioKeys.shortJump}</button>
            <button onClick={() => setFollowAudio(v => !v)} title={followAudio ? '跟讀開緊：文字跟住錄音自動揭（撳一下關）' : '跟讀已關：撳一下開'}
              style={isEink
                ? { fontSize: 11, fontWeight: 700, padding: '2px 6px', border: '1px solid #000', background: followAudio ? '#000' : '#fff', color: followAudio ? '#fff' : '#000' }
                : { fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 6, background: followAudio ? '#4f46e5' : 'transparent', color: followAudio ? '#fff' : '#6366f1', border: '1px solid ' + (followAudio ? '#4f46e5' : '#c7d2fe') }}>
              🔗 跟讀
            </button>
            <button onClick={cycleBookAudioRate} title="播放速度（[ 慢、] 快）"
              style={{ fontSize: 11, fontWeight: 700, color: isEink ? '#000' : '#4338ca', padding: '2px 6px', borderRadius: isEink ? 0 : 6,
                border: isEink ? '1px solid #000' : '1px solid #c7d2fe', fontVariantNumeric: 'tabular-nums' }}>
              {bookAudioRate}×
            </button>
            {/* 📄 參考 PDF */}
            <button
              onClick={() => (pdfDoc ? setPdfOpen(!showPdf) : pdfInputRef.current?.click())}
              title={pdfDoc ? (showPdf ? '收起參考檔' : '打開參考檔') : '加一份參考檔（PDF／Word）'}
              style={isEink
                ? { marginLeft: 2, padding: '4px 8px', border: '2px solid #000', background: showPdf ? '#000' : '#fff', color: showPdf ? '#fff' : '#000', fontSize: 12, fontWeight: 700 }
                : { marginLeft: 2, padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600,
                    background: showPdf ? '#4f46e5' : '#eef2ff', color: showPdf ? '#fff' : '#4f46e5' }}
            >
              📄 {pdfDoc ? (/\.docx$/i.test(pdfDoc.name) ? 'Word' : 'PDF') : '加參考檔'}
            </button>
            <button onClick={proofreadThisBook} disabled={!!proofing} title="用 DeepSeek AI 校對成本書嘅錯別字"
              style={{ fontSize: 12, fontWeight: 700, color: isEink ? '#000' : '#7c3aed', padding: '0 3px', whiteSpace: 'nowrap' }}>
              {proofing ? `🪄 ${Math.min(proofing.done + 1, proofing.total)}/${proofing.total}` : '🪄'}
            </button>
            <button onClick={() => setShowAudioKeys(v => !v)} title="快捷鍵（可自訂）"
              style={{ fontSize: 12, fontWeight: 700, color: isEink ? '#000' : '#9ca3af', padding: '0 4px' }}>⌨</button>
          </div>
        )
      })()}

      {/* ✓ 温習咗打卡動畫（非墨水屏；每次觸發重播） */}
      {!isEink && reviewDoneFlash > 0 && (
        <div
          key={reviewDoneFlash}
          className="fixed inset-0 z-[60] flex items-center justify-center pointer-events-none"
        >
          <div style={{ position: 'relative', width: 96, height: 96, animation: 'review-check-pop 900ms cubic-bezier(0.23,1,0.32,1) both' }}>
            {/* 漣漪 */}
            <span style={{ position: 'absolute', inset: 0, borderRadius: '50%', border: '2px solid #34d399', animation: 'review-check-ripple 900ms ease-out both' }} />
            {/* 圓底 */}
            <span style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: '#10b981', boxShadow: '0 8px 30px rgba(16,185,129,0.45)' }} />
            {/* ✓ 勾 */}
            <svg viewBox="0 0 48 48" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
              <path d="M14 25 L21 32 L34 17" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"
                style={{ strokeDasharray: 32, animation: 'review-check-draw 360ms 120ms ease-out both' }} />
            </svg>
          </div>
        </div>
      )}

      {/* 📅 每日挑戰完成慶祝 toast（非墨水屏） */}
      {!isEink && challengeDone && (
        <div
          className="fixed z-50 pointer-events-none"
          style={{ top: 88, left: '50%', transform: 'translateX(-50%)', animation: 'gamify-victory-pop 300ms both' }}
        >
          <div style={{ background: 'linear-gradient(135deg,#6366f1,#8b5cf6)', color: '#fff', borderRadius: 99, padding: '8px 22px', fontWeight: 700, fontSize: 15, boxShadow: '0 4px 20px rgba(99,102,241,0.45)', whiteSpace: 'nowrap' }}>
            🎯 每日挑戰完成！+{dailyChallenge?.bonusXP ?? 0} XP 獎勵！
          </div>
        </div>
      )}

      {/* 🌿 Flomo 浮動按鈕組（右下角，拇指易按，各模式都保留） */}
      <div className="fixed bottom-6 right-4 z-40 flex flex-col items-end gap-2">

        {/* 上下文選擇器（點 🌿 且暫存為空時出現） */}
        {showFlomoNPicker && flomoBuffer.length === 0 && (
          <div
            className="flex flex-col items-end gap-1.5 mb-1"
            style={{ animation: 'panel-in 180ms cubic-bezier(0.23,1,0.32,1) both' }}
          >
            {/* 段落模式 */}
            <p className="text-xs font-medium px-2" style={{ color: isEink ? '#333' : '#6b7280' }}>
              按段落
            </p>
            {([
              { label: '這一段',     before: 0, after: 0 },
              { label: '加前後一段', before: 1, after: 1 },
              { label: '加前後兩段', before: 2, after: 2 },
              { label: '加前後三段', before: 3, after: 3 },
              { label: '加前後四段', before: 4, after: 4 },
            ] as { label: string; before: number; after: number }[]).map(opt => (
              <button
                key={opt.label}
                onClick={() => sendContext(opt.before, opt.after)}
                className="rounded-xl font-bold text-sm shadow"
                style={{
                  padding: '8px 18px',
                  background: isEink ? '#fff' : '#f0fdf4',
                  color: isEink ? '#000' : '#15803d',
                  border: isEink ? '2px solid #000' : '1.5px solid #86efac',
                  boxShadow: isEink ? '2px 2px 0 #000' : '0 3px 8px rgba(0,0,0,0.1)',
                  minWidth: 100,
                }}
              >
                {opt.label}
              </button>
            ))}

            {/* 分隔線 */}
            <div style={{ width: '100%', height: 1, background: isEink ? '#000' : '#e5e7eb', margin: '4px 0' }} />

            {/* 最近 N 句模式 */}
            <p className="text-xs font-medium px-2" style={{ color: isEink ? '#333' : '#6b7280' }}>
              最近幾句
            </p>
            {[3, 5, 10, 15, 20].map(n => (
              <button
                key={n}
                onClick={() => sendLastN(n)}
                className="rounded-xl font-bold text-sm shadow"
                style={{
                  padding: '8px 18px',
                  background: isEink ? '#fff' : '#f0faf4',
                  color: isEink ? '#000' : '#166534',
                  border: isEink ? '2px solid #000' : '1.5px solid #bbf7d0',
                  boxShadow: isEink ? '2px 2px 0 #000' : '0 3px 8px rgba(0,0,0,0.08)',
                  minWidth: 100,
                }}
              >
                最近 {n} 句
              </button>
            ))}

            <button
              onClick={() => setShowFlomoNPicker(false)}
              className="text-xs px-3 py-1 rounded-lg"
              style={{ color: isEink ? '#555' : '#9ca3af' }}
            >
              取消
            </button>
          </div>
        )}

        {/* 暫存計數提示 */}
        {flomoBuffer.length > 0 && (
          <div
            className="text-xs font-bold px-2.5 py-1 rounded-full"
            style={{
              background: isEink ? '#000' : isPaper ? warm.okBg : '#16a34a',
              color: '#fff',
              animation: 'panel-in 150ms cubic-bezier(0.23,1,0.32,1) both',
            }}
          >
            {flomoBuffer.length} 句待存
          </div>
        )}

        <div className="flex items-center gap-2">
          {/* ➖ 移除最後一句（有暫存時才顯示） */}
          {flomoBuffer.length > 0 && (
            <button
              onClick={() => setFlomoBuffer(prev => prev.slice(0, -1))}
              className="flex items-center justify-center rounded-xl font-bold text-base shadow-lg"
              style={{
                width: 44, height: 44,
                background: isEink ? '#fff' : '#fff',
                color: isEink ? '#000' : '#dc2626',
                border: isEink ? '2px solid #000' : '1.5px solid #fca5a5',
                boxShadow: isEink ? '2px 2px 0 #000' : '0 4px 12px rgba(0,0,0,0.12)',
              }}
              title="移除最後加入的句子"
            >
              ➖
            </button>
          )}

          {/* ➕ 加入當前句 */}
          <button
            onClick={addToFlomoBuffer}
            className="flex items-center justify-center rounded-xl font-bold text-base shadow-lg"
            style={{
              width: 44, height: 44,
              background: flomoAddFlash ? (isEink ? '#000' : isPaper ? warm.okBg : '#16a34a') : (isEink ? '#fff' : isPaper ? warm.btnBg : '#f0fdf4'),
              color: flomoAddFlash ? '#fff' : (isEink ? '#000' : isPaper ? warm.btnText : '#15803d'),
              border: isEink ? '2px solid #000' : isPaper ? `1px solid ${warm.btnBorder}` : '1.5px solid #86efac',
              boxShadow: isEink ? '2px 2px 0 #000' : isPaper ? '0 2px 8px rgba(120,90,40,0.08)' : '0 4px 12px rgba(0,0,0,0.12)',
              transform: flomoAddFlash ? 'scale(1.15)' : 'scale(1)',
              transition: 'transform 200ms cubic-bezier(0.23,1,0.32,1), background 200ms, color 200ms',
            }}
            title="加入暫存"
          >
            ➕
          </button>

          {/* 📝 儲存筆記（存入每日温習） */}
          <button
            onClick={sendToFlomo}
            disabled={flomoStatus === 'sending'}
            className="flex items-center justify-center rounded-xl font-bold text-base shadow-lg relative disabled:opacity-50"
            style={{
              width: 52, height: 44,
              background: flomoStatus === 'ok'
                ? (isEink ? '#000' : isPaper ? warm.okBg : '#16a34a')
                : flomoStatus === 'error'
                  ? (isEink ? '#000' : '#dc2626')
                  : (isEink ? '#fff' : isPaper ? warm.btnBg : '#f0fdf4'),
              color: (flomoStatus === 'ok' || flomoStatus === 'error')
                ? '#fff'
                : (isEink ? '#000' : isPaper ? warm.btnText : '#15803d'),
              border: isEink ? '2px solid #000' : isPaper ? `1px solid ${warm.btnBorder}` : '1.5px solid #86efac',
              boxShadow: isEink ? '2px 2px 0 #000' : isPaper ? '0 2px 8px rgba(120,90,40,0.08)' : '0 4px 12px rgba(0,0,0,0.12)',
            }}
            title={flomoBuffer.length > 0 ? `儲存 ${flomoBuffer.length} 句做筆記（入每日温習）` : '儲存筆記（入每日温習）'}
          >
            <span className="text-sm">
              {flomoStatus === 'sending' ? '⏳' : flomoStatus === 'ok' ? '✅' : flomoStatus === 'error' ? '❌' : '📝'}
            </span>
            {/* 計數徽章 */}
            {flomoBuffer.length > 0 && flomoStatus === 'idle' && (
              <span
                className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center"
                style={{ background: isEink ? '#000' : '#16a34a', color: '#fff' }}
              >
                {flomoBuffer.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 📝 筆記預覽彈窗：確認後才儲存 */}
      {flomoPreview && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-4"
          onClick={() => setFlomoPreview(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
            style={{
              background: isEink ? '#fff' : '#fff',
              border: isEink ? '2px solid #000' : 'none',
              animation: 'panel-in 200ms cubic-bezier(0.23,1,0.32,1) both',
            }}
            onClick={e => e.stopPropagation()}
          >
            {/* 標題 */}
            <div className="px-5 py-4 border-b flex items-center justify-between"
              style={{ borderColor: isEink ? '#000' : '#e5e7eb' }}>
              <div>
                <p className="font-bold text-base" style={{ color: isEink ? '#000' : '#1f2937' }}>
                  📝 預覽 · 確認後儲存做筆記
                </p>
                <p className="text-xs mt-0.5" style={{ color: isEink ? '#555' : '#6b7280' }}>
                  📖 {bookTitle}
                </p>
              </div>
              <button onClick={() => setFlomoPreview(null)}
                className="text-gray-400 hover:text-gray-600 text-xl leading-none">✕</button>
            </div>

            {/* 段落預覽（可滾動）：PARA_SEP 顯示為段落間距 */}
            <div className="px-5 py-4 max-h-64 overflow-y-auto">
              {(() => {
                // 按 PARA_SEP 切出各段，每段 join 成完整文字
                const paragraphs: string[] = []
                let cur: string[] = []
                for (const s of flomoPreview) {
                  if (s === PARA_SEP) {
                    if (cur.length > 0) { paragraphs.push(cur.join('')); cur = [] }
                  } else {
                    cur.push(s)
                  }
                }
                if (cur.length > 0) paragraphs.push(cur.join(''))
                return paragraphs.map((para, i) => (
                  <div key={i} style={{ marginBottom: i < paragraphs.length - 1 ? '1.2em' : 0 }}>
                    {paragraphs.length > 1 && (
                      <p className="text-[10px] font-semibold mb-1"
                        style={{ color: isEink ? '#555' : '#9ca3af', letterSpacing: '0.05em' }}>
                        第{['一','二','三','四','五','六','七','八','九'][i] ?? i + 1}段
                      </p>
                    )}
                    <p
                      className="text-sm leading-loose"
                      style={{ color: isEink ? '#000' : '#374151' }}
                    >
                      {para}
                    </p>
                  </div>
                ))
              })()}
            </div>

            {/* 操作按鈕 */}
            <div className="px-5 py-4 border-t flex gap-3"
              style={{ borderColor: isEink ? '#000' : '#e5e7eb' }}>
              <button
                onClick={() => setFlomoPreview(null)}
                className="flex-1 py-2.5 rounded-xl text-sm font-medium"
                style={{
                  background: isEink ? '#fff' : '#f3f4f6',
                  color: isEink ? '#000' : '#374151',
                  border: isEink ? '2px solid #000' : 'none',
                }}
              >
                取消
              </button>
              <button
                onClick={() => {
                  const toSend = flomoPreview
                  setFlomoPreview(null)
                  sendToFlomoWithContent(toSend)
                }}
                className="flex-1 py-2.5 rounded-xl text-sm font-bold"
                style={{
                  background: isEink ? '#000' : '#16a34a',
                  color: '#fff',
                  border: isEink ? '2px solid #000' : 'none',
                }}
              >
                確認儲存 📝
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 主閱讀區：整個 main 都可點，右半下一句，左半上一句 */}
      {/* eink 模式：去除 padding，讓文字佔滿整個可用高度；一般／紙本模式補償頂欄高度並微調下留白，令正文落在全螢幕視覺黃金中心（~45.5%） */}
      <main
        ref={mainRef}
        className={`flex-1 flex items-center justify-center relative ${isEink ? '' : isLandscapePhone ? 'px-12 py-2' : 'p-4 md:p-6'}`}
        style={
          isEink
            ? { padding: isLandscapePhone ? `${6 + landHudH}px 48px 6px 16px` : '8px 12px' }
            : isLandscapePhone
              ? { minHeight: winH, paddingTop: 8 + landHudH }
              : { paddingBottom: 'clamp(120px, 22vh, 220px)' }
        }
        onPointerDownCapture={noteMainPointerDownCapture}
        onTouchStartCapture={noteMainPointerDownCapture}
        onClick={handleMainTap}
      >

        {isPaper ? (
          /* ── Paper 紙本沉浸模式 ── */
          <div style={{ position: 'relative', maxWidth: 'min(900px, 80vw)', width: '100%', margin: '0 auto',
            ...(wpActive && wp.backing ? { background: 'rgba(253,250,243,0.82)', borderRadius: 18, padding: '28px 32px', boxShadow: '0 8px 30px rgba(60,40,10,.10)', backdropFilter: 'blur(6px)' } : {}) }}>


            {/* 章節頁眉：極淡置中，唔搶正文焦點 */}
            <div style={{ textAlign: 'center', marginBottom: 24 }}>
              <span className="cc-paper-stamp" style={{ fontFamily: paperTheme.fontFamily }}>
                {(() => {
                  const idx = Math.max(stationAt(stations, currentIndex), 0)
                  const st = stations[idx]
                  const name = st ? (st.auto ? st.title.split(' · ').slice(-1)[0] : st.title) : '正文'
                  return `${name} · ${bookTitle}`
                })()}
              </span>
            </div>

            {/* 沉浸內容：靜謐無框紙面＋平衡換行消滅孤字 */}
            <div className="cc-paper-card" style={{ position: 'relative', padding: '12px 0', minHeight: 160, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {isImageSentence(sentences[currentIndex]) ? (
                <img
                  src={imageSrc(sentences[currentIndex])}
                  referrerPolicy="no-referrer"
                  alt="圖片"
                  style={{
                    maxWidth: '100%', maxHeight: '60vh', objectFit: 'contain', borderRadius: 8,
                    opacity: fadeVisible ? 1 : 0,
                    transition: fadeVisible ? 'opacity 0.22s ease-in' : 'opacity 0.14s ease-out',
                  }}
                />
              ) : (
                <div style={{ position: 'relative', width: '100%' }}>
                  {renderExitGhost(false, {
                    fontSize: `${displaySettings.fontSize}px`, fontWeight: 500, color: paperTheme.text, textAlign: 'center',
                    lineHeight: displaySettings.lineHeight ?? 1.85, letterSpacing: `${displaySettings.letterSpacing ?? 0.05}em`,
                    fontFamily: fontFamily === 'system-ui, -apple-system, sans-serif' ? paperTheme.fontFamily : textFontFamily,
                    whiteSpace: 'pre-wrap', textWrap: 'balance', width: '100%',
                  })}
                  <p
                    key={(displaySettings.animationStyle ?? 'rise') === 'rise' ? animKey : undefined}
                    className={sentenceInClass(false) || undefined}
                    onMouseUp={selectionDictLookup}
                    style={{
                    '--sentence-anim-speed': `${animSpeedMs}ms`,
                    fontSize: `${displaySettings.fontSize}px`,
                    fontWeight: 500,
                    color: paperTheme.text,
                    textAlign: 'center',
                    lineHeight: displaySettings.lineHeight ?? 1.85,
                    letterSpacing: `${displaySettings.letterSpacing ?? 0.05}em`,
                    margin: 0,
                    fontFamily: fontFamily === 'system-ui, -apple-system, sans-serif' ? paperTheme.fontFamily : textFontFamily,
                    whiteSpace: 'pre-wrap',
                    textWrap: 'balance',
                    opacity: (displaySettings.animationStyle ?? 'rise') === 'rise' ? 1 : (fadeVisible ? 1 : 0),
                    transition: (displaySettings.animationStyle ?? 'rise') === 'rise' ? 'none' : (fadeVisible ? 'opacity 0.22s ease-in' : 'opacity 0.14s ease-out'),
                  } as React.CSSProperties}>
                    {renderSentenceContent()}
                  </p>
                  {/* 注釋按鈕（紙本模式） */}
                  {annotationBlock && (
                    <button
                      onClick={(e) => { e.stopPropagation(); setShowAnnotation(true) }}
                      style={{
                        position: 'absolute', bottom: 0, right: 0,
                        width: 32, height: 32, borderRadius: '50%',
                        background: '#1a3a2a', color: '#fff',
                        fontSize: 13, fontWeight: 700,
                        border: 'none', cursor: 'pointer',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}
                      title="顯示注釋"
                    >注</button>
                  )}
                </div>
              )}
            </div>


            {/* 完成目標嘅勝利彈框改為全局 modal（見 main 之後），紙本模式都用同一個 */}
            {articleCompleted && (
              <div className="mt-6 p-6 rounded-2xl text-center" style={{ background: 'linear-gradient(135deg,#f0fdf4,#dcfce7)', border: '1px solid #bbf7d0' }}>
                <p className="text-3xl mb-2">🎉</p>
                <p className="font-semibold text-lg" style={{ color: '#166534' }}>恭喜！文章讀完了</p>
                <button onClick={onReset} className="mt-4 px-6 py-2.5 bg-green-500 text-white rounded-full text-sm font-medium hover:bg-green-600 transition-colors shadow">
                  返回書架
                </button>
              </div>
            )}

            {/* 左右半屏翻句：常駐掣移除，改 hover 顯示淡 chevron（點擊翻頁 + 鍵盤沿用）*/}
            <div
              className="group hidden md:block"
              style={{ position: 'fixed', left: pdfOffset, top: 120, bottom: 0, width: '15%', minWidth: 90, zIndex: 20, cursor: 'pointer' }}
              onClick={(e) => {
                e.stopPropagation()
                if (shouldBlockTapForSelection()) return
                if (!displaySettings.leftHandMode) { goToPrevious(); return }
                const r = e.currentTarget.getBoundingClientRect()
                if (e.clientY - r.top < r.height * 0.25) goToPrevious()
                else goToNext()
              }}
              title={displaySettings.leftHandMode ? '左上：上一句／左下：下一句' : '上一句'}
            >
              {displaySettings.leftHandMode ? (
                <>
                  <ChevronUp className="opacity-0 group-hover:opacity-100 transition-opacity duration-200" style={{ position: 'absolute', left: 36, top: 24, width: 26, height: 26, color: '#d3c9ae' }} />
                  <ChevronDown className="opacity-0 group-hover:opacity-100 transition-opacity duration-200" style={{ position: 'absolute', left: 36, bottom: 24, width: 26, height: 26, color: '#d3c9ae' }} />
                </>
              ) : (
                <ChevronLeft className="opacity-0 group-hover:opacity-100 transition-opacity duration-200" style={{ position: 'absolute', left: 36, top: '50%', transform: 'translateY(-50%)', width: 26, height: 26, color: '#d3c9ae' }} />
              )}
            </div>
            {/* 右邊：上半＝上一句，下半＝下一句 */}
            <div
              className="group hidden md:block"
              style={{ position: 'fixed', right: 0, top: 120, height: 'calc(50vh - 120px)', width: '15%', minWidth: 90, zIndex: 20, cursor: 'pointer' }}
              onClick={(e) => { e.stopPropagation(); if (shouldBlockTapForSelection()) return; goToPrevious() }}
              title="上一句"
            >
              <ChevronUp className="opacity-0 group-hover:opacity-100 transition-opacity duration-200" style={{ position: 'absolute', right: 36, bottom: 24, width: 26, height: 26, color: '#d3c9ae' }} />
            </div>
            <div
              className="group hidden md:block"
              style={{ position: 'fixed', right: 0, top: '50vh', bottom: 0, width: '15%', minWidth: 90, zIndex: 20, cursor: 'pointer' }}
              onClick={(e) => { e.stopPropagation(); if (shouldBlockTapForSelection()) return; goToNext() }}
              title="下一句"
            >
              <ChevronDown className="opacity-0 group-hover:opacity-100 transition-opacity duration-200" style={{ position: 'absolute', right: 36, top: 24, width: 26, height: 26, color: '#d3c9ae' }} />
            </div>

            {/* 手機觸摸提示 */}
            <div className={`mt-6 md:hidden ${isLandscapePhone ? "!hidden" : "flex"} items-center justify-between px-2 select-none pointer-events-none`}>
              <span className="text-xs flex items-center gap-1" style={{ color: paperTheme.muted }}>
                {displaySettings.leftHandMode
                  ? <><ChevronUp className="w-3 h-3" /> 左上：上一句 · 左下：下一句</>
                  : <><ChevronLeft className="w-3 h-3" /> 左邊／右上：上一句</>}
              </span>
              <span className="text-xs flex items-center gap-1" style={{ color: paperTheme.muted }}>
                右下：下一句 <ChevronRight className="w-3 h-3" />
              </span>
            </div>
          </div>

        ) : (
          /* ── 預設模式（原有樣式）── */
          <div className={isEink || isLandscapePhone ? 'w-full' : 'max-w-4xl w-full'}>
            <div
              className={isEink ? 'flex items-center justify-center' : isLandscapePhone
                ? 'rounded-2xl shadow-xl px-8 py-5 flex items-center justify-center transition-all border border-white/40'
                : 'rounded-2xl shadow-2xl p-8 md:p-16 min-h-[320px] flex items-center justify-center transition-all border border-white/40'}
              style={isEink ? {
                borderRadius: 0,
                boxShadow: 'none',
                padding: '24px 20px',
                border: 'none',
                minHeight: isLandscapePhone ? `${winH - 12}px` : 'calc(100vh - 110px)',
                background: '#fff',
                width: '100%',
              }  : { ...(isLandscapePhone ? { minHeight: winH - 24 } : {}), ...(wpActive && wp.backing ? { background: 'rgba(255,255,255,0.78)', backdropFilter: 'blur(8px)' } : {}) }}
            >
              {(() => {
                const animStyle = displaySettings.animationStyle ?? 'rise'
                const speedMs = animSpeedMs
                const colMaxWidth = isEink ? undefined : ({
                  narrow: `${displaySettings.fontSize * 15}px`,
                  medium: `${displaySettings.fontSize * 22}px`,
                  wide: '100%',
                }[displaySettings.columnWidth ?? 'medium'])
                // 外刊左英右中雙欄：需要更闊的頁面與左對齊
                const extTwoCol = bookId === EXTERNAL_BOOK_ID && !isEink
                  && effectiveSentence.includes('\n\n')
                  && !effectiveSentence.startsWith('📰') && !effectiveSentence.startsWith('💡')
                return isImageSentence(sentences[currentIndex]) ? (
                <img
                  src={imageSrc(sentences[currentIndex])}
                  referrerPolicy="no-referrer"
                  alt="圖片"
                  className="max-w-full max-h-[60vh] object-contain rounded-lg"
                  style={{
                    opacity: isEink ? 1 : (fadeVisible ? 1 : 0),
                    transition: isEink ? 'none' : (fadeVisible ? 'opacity 0.22s ease-in' : 'opacity 0.14s ease-out'),
                  }}
                />
              ) : (
                <div className="relative w-full flex items-center justify-center">
                  {renderExitGhost(isEink, {
                    fontFamily: textFontFamily, fontSize: `${displaySettings.fontSize}px`,
                    color: displaySettings.textColor, whiteSpace: 'pre-wrap', textWrap: extTwoCol ? undefined : 'balance', textAlign: extTwoCol ? 'left' : 'center',
                    letterSpacing: `${displaySettings.letterSpacing ?? 0.05}em`, lineHeight: displaySettings.lineHeight ?? 1.8,
                    maxWidth: extTwoCol ? 'min(1080px, 92vw)' : colMaxWidth, width: extTwoCol ? '100%' : undefined,
                  })}
                  <p
                    key={isEink ? undefined : (animStyle === 'rise' ? animKey : undefined)}
                    className={`leading-relaxed text-center${sentenceInClass(isEink) ? ' ' + sentenceInClass(isEink) : ''}`}
                    {...einkPressHandlers}
                    onMouseUp={!isEink ? selectionDictLookup : undefined}
                    style={{
                      '--sentence-anim-speed': `${speedMs}ms`,
                      fontFamily: textFontFamily,
                      fontSize: `${displaySettings.fontSize}px`,
                      color: isEink ? einkTheme.text : displaySettings.textColor,
                      whiteSpace: 'pre-wrap',
                      textWrap: extTwoCol ? undefined : 'balance',
                      fontWeight: isEink ? 700 : undefined,
                      letterSpacing: isEink ? '0.02em' : `${displaySettings.letterSpacing ?? 0.05}em`,
                      lineHeight: isEink ? 1.5 : (displaySettings.lineHeight ?? 1.8),
                      maxWidth: extTwoCol ? 'min(1080px, 92vw)' : colMaxWidth,
                      textAlign: extTwoCol ? 'left' : undefined,
                      // fade 模式沿用 opacity transition；rise 模式由 CSS animation 接管，opacity 常態 1
                      opacity: isEink ? 1 : (animStyle === 'rise' ? 1 : (fadeVisible ? 1 : 0)),
                      transition: isEink ? 'none' : (animStyle === 'rise' ? 'none' : (fadeVisible ? 'opacity 0.18s cubic-bezier(0.23, 1, 0.32, 1)' : 'opacity 0.12s ease-out')),
                      userSelect: isEink ? 'none' : undefined,
                      WebkitUserSelect: isEink ? 'none' : undefined,
                      WebkitTouchCallout: isEink ? 'none' : undefined,
                    } as React.CSSProperties}
                  >
                    {renderSentenceContent()}
                  </p>
                  {/* 注釋按鈕：當下一句是注圖時顯示 */}
                  {annotationBlock && (
                    <button
                      onClick={(e) => { e.stopPropagation(); setShowAnnotation(true) }}
                      className="absolute bottom-0 right-0 flex items-center justify-center rounded-full select-none"
                      style={isEink ? {
                        width: 48, height: 48,
                        background: '#000', color: '#fff',
                        fontSize: 18, fontWeight: 700,
                        border: 'none',
                      } : {
                        width: 36, height: 36,
                        background: '#1a3a2a', color: '#fff',
                        fontSize: 14, fontWeight: 700,
                        boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
                      }}
                      title="顯示注釋"
                    >
                      注
                    </button>
                  )}
                </div>
              )
              })()}
            </div>


            {/* 電腦：顯示按鈕；eink 模式下隱藏（用實體按鍵）；手機/平板：隱藏按鈕，改用觸摸分區 */}
            {!isEink && (
              <div className={`cc-nav mt-8 hidden ${isLandscapePhone ? "" : "md:flex"} items-center justify-between`}>
                <button
                  onClick={goToPrevious}
                  disabled={currentIndex === 0}
                  className="cc-prev flex items-center space-x-2 px-6 py-3 disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{ background: '#fff', borderRadius: 8, boxShadow: '0 10px 15px -3px rgba(0,0,0,.1)' }}
                >
                  <ChevronLeft className="w-5 h-5" />
                  <span>上一句</span>
                </button>

                <button
                  onClick={goToNext}
                  disabled={currentIndex === sentences.length - 1}
                  className="cc-next flex items-center space-x-2 px-6 py-3 disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{ background: '#4f46e5', color: '#fff', borderRadius: 8, boxShadow: '0 10px 15px -3px rgba(0,0,0,.1)' }}
                >
                  <span>下一句</span>
                  <ChevronRight className="w-5 h-5" />
                </button>
              </div>
            )}

            {/* 手機/平板：觸摸提示；eink 模式下更明顯 */}
            <div className={`mt-6 md:hidden ${isLandscapePhone ? "!hidden" : "flex"} items-center justify-between px-2 select-none pointer-events-none`}>
              <span
                className="flex items-center gap-1"
                style={{ fontSize: isEink ? 15 : 12, color: isEink ? '#333' : '#d1d5db', fontWeight: isEink ? 600 : 400 }}
              >
                {displaySettings.leftHandMode
                  ? <><ChevronUp className={isEink ? 'w-5 h-5' : 'w-3 h-3'} /> 左上：上一句 · 左下：下一句</>
                  : <><ChevronLeft className={isEink ? 'w-5 h-5' : 'w-3 h-3'} /> 左邊／右上：上一句</>}
              </span>
              <span
                className="flex items-center gap-1"
                style={{ fontSize: isEink ? 15 : 12, color: isEink ? '#333' : '#d1d5db', fontWeight: isEink ? 600 : 400 }}
              >
                右下：下一句 <ChevronRight className={isEink ? 'w-5 h-5' : 'w-3 h-3'} />
              </span>
            </div>

            {/* 完成目標嘅勝利彈框改為全局 modal（見 main 之後），呢度唔再 inline 顯示 */}
            {articleCompleted && (
              <div className="mt-6 p-6 bg-gradient-to-br from-green-50 to-emerald-50 border border-green-200 rounded-2xl text-center shadow-sm">
                <p className="text-3xl mb-2">🎉</p>
                <p className="text-green-800 font-semibold text-lg">恭喜！文章讀完了</p>
                <p className="text-green-600 text-sm mt-1 mb-4">已記錄為已閱讀</p>
                <button
                  onClick={onReset}
                  className="px-6 py-2.5 bg-green-500 text-white rounded-full text-sm font-medium hover:bg-green-600 transition-colors shadow"
                >
                  返回書架
                </button>
              </div>
            )}
          </div>
        )}
      </main>
      {!isEink && !einkDict && selPill && (
        <div
          data-sel-pill="1"
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation() }}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'fixed',
            left: '50%',
            bottom: isLandscapePhone ? 16 : 96,
            transform: 'translateX(-50%)',
            zIndex: 45,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '6px 8px 6px 14px',
            borderRadius: 9999,
            background: '#1a3a2a',
            color: '#fff',
            boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
            maxWidth: 'calc(100vw - 32px)',
          }}
        >
          <button
            type="button"
            onClick={() => openLookupForText(selPill.text, selPill.anchorOffset)}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#fff',
              fontSize: 14,
              fontWeight: 600,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              maxWidth: 'calc(100vw - 110px)',
              padding: '2px 4px',
            }}
          >
            ✨ 查「{selPill.text.length > 10 ? selPill.text.slice(0, 10) + '…' : selPill.text}」AI 解釋 · 圖片
          </button>
          <button
            type="button"
            aria-label="取消選取"
            onClick={() => {
              selActiveRef.current = false
              suppressTapUntilRef.current = Date.now() + 400
              setSelPill(null)
              try { window.getSelection()?.removeAllRanges() } catch {}
            }}
            style={{
              width: 26,
              height: 26,
              borderRadius: 9999,
              border: 'none',
              background: 'rgba(255,255,255,0.16)',
              color: '#fff',
              fontSize: 13,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            ✕
          </button>
        </div>
      )}


      {/* ── 紙本模式：底部 hover 狀態膠囊（Lv/XP + 今日挑戰）── */}
      {isPaper && !isEink && (() => {
        const li = levelForXP(displayXP)
        const pct = Math.round(li.progress * 100)
        const ch = dailyChallenge
        return (
          <div className="paper-foot hidden md:block" style={{ position: 'fixed', left: 140, right: 140, bottom: 0, height: 110, zIndex: 40 }}>
            <div className="paper-foot-cap" style={{
              position: 'absolute', bottom: 22, left: '50%', transform: 'translateX(-50%) translateY(6px)',
              opacity: 0, pointerEvents: 'none', transition: 'opacity .25s ease, transform .25s ease',
              display: 'flex', alignItems: 'center', gap: 14,
              background: 'rgba(255,255,255,0.92)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)',
              border: '1px solid rgba(0,0,0,0.06)', borderRadius: 999, boxShadow: '0 10px 30px rgba(0,0,0,0.10)',
              padding: '9px 18px', fontSize: 12, color: '#6b7280', whiteSpace: 'nowrap',
            }}>
              <span style={{ fontWeight: 700, color: '#4f46e5' }}>Lv.{li.level}</span>
              <div style={{ width: 56, height: 4, borderRadius: 2, background: '#e0e7ff', overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: '100%', background: '#6366f1' }} />
              </div>
              <span style={{ color: '#9ca3af' }}>{li.xpInLevel} / {li.xpNeeded} XP</span>
              <span style={{ width: 3, height: 3, borderRadius: 999, background: '#d1d5db', flexShrink: 0 }} />
              {ch?.completed
                ? <span style={{ fontWeight: 600, color: '#16a34a' }}>✓ 今日挑戰 +{ch.bonusXP} XP</span>
                : ch
                  ? <span style={{ color: '#9ca3af' }}>今日挑戰 {ch.progress}/{ch.target} 句</span>
                  : null}
            </div>
          </div>
        )
      })()}

      {/* ── 等級 / XP 徽章：左下角固定（紙本模式改用底部膠囊）── */}
      {!isEink && !isPaper && (() => {
        const li = levelForXP(displayXP)
        const pct = Math.round(li.progress * 100)
        return (
          <div
            className="fixed bottom-4 left-4 select-none pointer-events-none z-40"
            style={{
              background: 'rgba(245, 243, 255, 0.92)',
              border: '1.5px solid #e0d9ff',
              borderRadius: 12,
              padding: '8px 12px',
              backdropFilter: 'blur(8px)',
              boxShadow: '0 2px 12px rgba(99,102,241,0.12)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 800, color: '#6366f1', lineHeight: 1 }}>Lv.{li.level}</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <div style={{ width: 64, height: 5, borderRadius: 3, background: '#e0d9ff', overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: '#6366f1', borderRadius: 3, transition: 'width 0.5s ease' }} />
                </div>
                <span style={{ fontSize: 10, color: '#8b5cf6', fontWeight: 600, lineHeight: 1 }}>
                  {li.xpInLevel} / {li.xpNeeded} XP
                </span>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── 注釋彈窗：全局 fixed，paper / default / eink 三種模式通用 ── */}
      {showAnnotation && annotationBlock && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          style={{ background: 'rgba(0,0,0,0.5)' }}
          onClick={() => setShowAnnotation(false)}
        >
          <div
            className="w-full max-w-2xl"
            style={isEink ? {
              background: '#fff',
              border: '2px solid #000',
              borderBottom: 'none',
              padding: '24px 20px 32px',
              maxHeight: '60vh',
              overflowY: 'auto',
            } : {
              background: '#fff',
              borderRadius: '16px 16px 0 0',
              padding: '20px 20px 32px',
              maxHeight: '55vh',
              overflowY: 'auto',
              boxShadow: '0 -4px 24px rgba(0,0,0,0.15)',
            }}
            onClick={e => e.stopPropagation()}
          >
            {/* 標題欄 */}
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <span
                  className="flex items-center justify-center rounded-full text-white text-sm font-bold"
                  style={{ width: 28, height: 28, background: isEink ? '#000' : '#1a3a2a', flexShrink: 0 }}
                >注</span>
                <span style={{ fontSize: 14, fontWeight: 600, color: isEink ? '#000' : '#374151' }}>注釋</span>
              </div>
              <button
                onClick={() => setShowAnnotation(false)}
                style={isEink ? {
                  border: '1.5px solid #000', borderRadius: 4,
                  padding: '4px 12px', fontSize: 13, fontWeight: 700, background: '#fff',
                } : {
                  border: 'none', background: '#f3f4f6', borderRadius: 8,
                  padding: '4px 12px', fontSize: 13, cursor: 'pointer',
                }}
              >關閉</button>
            </div>
            {/* 注釋內容 */}
            <div className="space-y-3">
              {/* 完整句（前後拼合） */}
              <p style={{
                fontSize: isEink ? 22 : 16,
                color: isEink ? '#000' : '#374151',
                lineHeight: 1.8,
                fontFamily: textFontFamily,
                margin: 0,
              }}>{annotationBlock.fullSentence}</p>
              {/* 腳注文字（epub alt text）或備用注圖 */}
              {annotationBlock.annotationImage?.startsWith('data:image/annotation;') ? (
                <div style={{
                  marginTop: 10,
                  padding: '10px 14px',
                  background: isEink ? '#f0f0f0' : '#f0fdf4',
                  borderRadius: 8,
                  borderLeft: `3px solid ${isEink ? '#000' : '#22c55e'}`,
                  fontSize: isEink ? 18 : 14,
                  color: isEink ? '#000' : '#166534',
                  lineHeight: 1.7,
                  fontFamily: textFontFamily,
                }}>
                  <span style={{ fontSize: isEink ? 14 : 11, opacity: 0.6, display: 'block', marginBottom: 4 }}>📝 譯者注</span>
                  {decodeURIComponent(annotationBlock.annotationImage.replace('data:image/annotation;charset=utf-8,', ''))}
                </div>
              ) : annotationBlock.annotationImage ? (
                <div style={{ marginTop: 10, textAlign: 'center' }}>
                  <img
                    src={annotationBlock.annotationImage}
                    alt="插圖"
                    style={{ maxWidth: '100%', maxHeight: '45vh', objectFit: 'contain', borderRadius: 6 }}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* 🏆 勝利彈框：擊敗怪物後置中顯示（普通版有動畫 + 彩帶；墨水屏版黑框靜態） */}
      {/* 必須喺框內作出選擇：背景冇 onClick，唔揀唔會關 */}
      {goalCompleted && victory && (goalStage === 'victory' || goalStage === 'victory-exit') && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${!isEink && goalStage === 'victory-exit' ? 'victory-backdrop-out' : ''}`}
          style={{ background: 'rgba(17,24,39,0.5)' }}
        >
          <div className={`relative w-full max-w-sm ${!isEink && goalStage === 'victory-exit' ? 'victory-recede' : ''}`}>
            {/* 預告卡緣：有重温筆記排隊時，輕輕露出一角紙邊喺後面 */}
            {!isEink && goalReviewNote && (
              <div
                aria-hidden="true"
                className="note-peek-behind absolute inset-x-4 bottom-0 h-10 rounded-b-2xl pointer-events-none"
                style={{
                  background: '#FAF7F2',
                  border: '1px solid #E2D9C8',
                  boxShadow: '0 10px 24px rgba(24, 20, 14, 0.14)',
                }}
              />
            )}
            <div
              className="relative w-full max-h-[88vh] overflow-y-auto text-center"
              style={isEink ? {
                background: '#fff', border: '2px solid #000', padding: '30px 24px',
              } : {
                background: '#fff', borderRadius: 16, padding: '32px 26px',
                boxShadow: '0 25px 50px -12px rgba(0,0,0,0.24)',
                animation: goalStage === 'victory' ? 'gamify-victory-pop 400ms var(--ease-out) both' : undefined,
              }}
              onClick={e => e.stopPropagation()}
            >
            {/* 怪物 emoji + 名稱 */}
            <p style={{ fontSize: isEink ? 40 : 52, lineHeight: 1, margin: 0 }}>{victory.emoji}</p>
            <p style={{ fontSize: isEink ? 20 : 22, fontWeight: 700, color: isEink ? '#000' : '#1f2937', marginTop: 12 }}>
              {victory.name}被擊敗！
            </p>

            {isEink ? (
              /* ── 墨水屏：靜態純文字版 ── */
              <>
                <p style={{ fontSize: 14, fontWeight: 600, color: '#000', marginTop: 8 }}>
                  ⚡ +{victory.earnedXP} XP{victory.multiplier > 1 ? ` ×${victory.multiplier}` : ''}{victory.streak > 1 ? ` ・ 🔥 連續 ${victory.streak} 天` : ''}
                </p>
                <p style={{ fontSize: 13, fontWeight: 600, color: '#000', marginTop: 6 }}>
                  🗡️ 今日擊殺 {victory.todayKills} 隻怪獸
                </p>
                <p style={{ fontSize: 12, color: '#333', marginTop: 4 }}>
                  {(() => {
                    const lv = levelForXP(victory.totalXP)
                    return `Lv.${lv.level} ${lv.title} ・ ${lv.xpInLevel}/${lv.xpNeeded} XP`
                  })()}
                </p>
              </>
            ) : (
              /* ── 普通模式：視覺化版 ── */
              <>
                {/* XP + 連打卡 chips */}
                <div className="mt-3 flex items-center justify-center gap-2 flex-wrap">
                  <span className="px-3 py-1 bg-indigo-50 border border-indigo-100 text-indigo-600 text-sm font-bold rounded-full">
                    ⚡ +{victory.earnedXP} XP
                    {victory.multiplier > 1 && <span className="ml-1 text-xs opacity-70">({victory.xp}×{victory.multiplier})</span>}
                  </span>
                  {victory.streak > 1 && (
                    <span className="px-3 py-1 bg-orange-50 border border-orange-100 text-orange-500 text-sm font-bold rounded-full">🔥 連續 {victory.streak} 天</span>
                  )}
                  <span className="px-3 py-1 bg-rose-50 border border-rose-100 text-rose-500 text-sm font-bold rounded-full">🗡️ 今日 {victory.todayKills} 殺</span>
                </div>

                {/* XP 升級進度條 */}
                {(() => {
                  const lv = levelForXP(victory.totalXP)
                  const pct = Math.round(lv.progress * 100)
                  return (
                    <div style={{ marginTop: 16, padding: '12px 14px', background: '#f5f3ff', borderRadius: 12 }}>
                      <div className="flex items-center justify-between mb-1.5">
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#6366f1' }}>Lv.{lv.level} {lv.title}</span>
                        <span style={{ fontSize: 11, color: '#8b5cf6' }}>{lv.xpInLevel} / {lv.xpNeeded} XP</span>
                      </div>
                      <div style={{ height: 8, background: '#ddd6fe', borderRadius: 99, overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${pct}%`, background: 'linear-gradient(90deg,#6366f1,#8b5cf6)', borderRadius: 99, transition: 'width 600ms cubic-bezier(0.23,1,0.32,1)' }} />
                      </div>
                      <p style={{ fontSize: 11, color: '#7c3aed', marginTop: 4, textAlign: 'right' }}>還差 {lv.xpNeeded - lv.xpInLevel} XP 升級 →</p>
                    </div>
                  )
                })()}

                {/* 動態鼓勵語句 */}
                <p style={{ fontSize: 13, color: '#6b7280', marginTop: 12, lineHeight: 1.5 }}>
                  {(() => {
                    const k = victory.todayKills, s = victory.streak
                    if (k >= 5) return '🏆 今天戰力全開！你是真正的書海勇者！'
                    if (k >= 3) return '⚔️ 三連殺！今天的你勢不可擋！'
                    if (k === 2) return '💪 再下一城！今日已擊敗兩隻怪獸！'
                    if (s >= 7) return '👑 連續一週！你的堅持令人敬佩！'
                    if (s >= 3) return `🔥 已連續 ${s} 天！繼續保持勢頭！`
                    if (s === 1 && k === 1) return '🌱 旅途開始！每一句都是進步！'
                    return '✨ 今天又打了一場好仗，明天繼續！'
                  })()}
                </p>
              </>
            )}

            {/* 🎁 戰利品掉落（稀有印章 / 靈氣寶箱） */}
            {victory.loot && (
              <div
                style={{
                  marginTop: 14, padding: '11px 14px', textAlign: 'left',
                  background: isEink ? '#fff' : '#FDF8EE',
                  border: isEink ? '1.5px solid #000' : '1px solid #EBD9B2',
                  borderRadius: isEink ? 0 : 12,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span style={{ fontSize: 12, fontWeight: 700, color: isEink ? '#000' : '#92400E' }}>
                    🎁 戰利品掉落
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: isEink ? '#000' : '#B45309' }}>
                    ✦ +{victory.loot.auraGained} 靈氣
                  </span>
                </div>
                {victory.loot.droppedSeal && (
                  <div className="mt-2 flex items-center gap-2.5">
                    <span
                      className="font-serif-editorial text-xs font-bold px-2 py-0.5 border-2 shrink-0"
                      style={{
                        color: isEink ? '#000' : victory.loot.droppedSeal.color,
                        borderColor: isEink ? '#000' : victory.loot.droppedSeal.color,
                        borderRadius: victory.loot.droppedSeal.shape === 'round' ? 999 : victory.loot.droppedSeal.shape === 'oval' ? 10 : 4,
                      }}
                    >
                      {victory.loot.droppedSeal.text}
                    </span>
                    <span style={{ fontSize: 12, color: isEink ? '#000' : '#4A4238', lineHeight: 1.45 }}>
                      獲得稀有藏書印章<strong>「{victory.loot.droppedSeal.name}」</strong>！可喺精神書房裝備。
                    </span>
                  </div>
                )}
                {victory.loot.bonusChest && (
                  <p style={{ fontSize: 12, color: isEink ? '#000' : '#7C4A15', margin: '5px 0 0' }}>
                    ✨ 發現隱藏靈氣寶箱，額外獲得 <strong>+{victory.loot.bonusChest} 靈氣</strong>！
                  </p>
                )}
              </div>
            )}


            {/* 🎯 達標小結：今日仲差幾句＋預計幾時讀完本書 */}
            <div
              style={{
                marginTop: 14, padding: '12px 14px', textAlign: 'left',
                background: isEink ? '#fff' : '#f8fafc',
                border: isEink ? '1.5px solid #000' : '1px solid #e2e8f0',
                borderRadius: isEink ? 0 : 12,
                color: isEink ? '#000' : '#334155',
                fontSize: 13, lineHeight: 1.65,
              }}
            >
              <p style={{ margin: 0, fontWeight: 700 }}>
                🎯 今日目標 {goalSummary.today} / {goalSummary.daily} 句
                {goalSummary.remainingToday > 0 ? ` · 仲有 ${goalSummary.remainingToday} 句` : ' · 已達標 ✅'}
              </p>
              {goalSummary.remainingBook > 0 ? (
                <>
                  <p style={{ margin: '4px 0 0' }}>
                    📖 全書仲有 {goalSummary.remainingBook} 句 · 預計 {goalSummary.etaLabel}（約 {goalSummary.daysNeeded} 日）
                  </p>
                  <p style={{ margin: '2px 0 0', fontSize: 11, color: isEink ? '#333' : '#64748b' }}>
                    以{goalSummary.paceLabel} {goalSummary.pace} 句計
                  </p>
                </>
              ) : (
                <p style={{ margin: '4px 0 0' }}>🎉 已經讀到最後一句</p>
              )}
            </div>

            <div className="flex items-center justify-center gap-3 flex-wrap" style={{ marginTop: 20 }}>
              {canRematch && (
                <button
                  onClick={() => advanceFromVictory('rematch')}
                  className={isEink ? undefined : 'px-5 py-2.5 bg-indigo-600 text-white rounded-full text-sm font-semibold hover:bg-indigo-700 transition-colors shadow'}
                  style={isEink ? { border: '2px solid #000', background: '#000', color: '#fff', padding: '8px 18px', fontSize: 14, fontWeight: 700, borderRadius: 4 } : undefined}
                >⚔️ 再戰一場</button>
              )}
              <button
                onClick={() => advanceFromVictory('home')}
                className={isEink ? undefined : 'px-5 py-2.5 bg-white text-gray-600 border border-gray-200 rounded-full text-sm font-medium hover:bg-gray-50 transition-colors'}
                style={isEink ? { border: '2px solid #000', background: '#fff', color: '#000', padding: '8px 18px', fontSize: 14, fontWeight: 700, borderRadius: 4 } : undefined}
              >返回書架</button>
            </div>
            {goalReviewNote && (
              <p style={{ margin: '12px 0 0', fontSize: 11, color: isEink ? '#333' : '#8A7F72' }}>
                📝 隨後彈出 1 條筆記逐句重温
              </p>
            )}
            </div>
          </div>
        </div>
      )}

      {/* 📝 達標後第二階段：半屏逐句重温筆記抽屜（窄屏由底升上約 55vh；寬屏由右側滑入約 48vw） */}
      {(goalStage === 'review' || goalStage === 'review-exit') && goalReviewNote && (() => {
        const totalSents = Math.max(goalReviewSentences.length, 1)
        const safeIdx = Math.min(goalReviewIdx, totalSents - 1)
        const currentSent = goalReviewSentences[safeIdx] ?? goalReviewNote.text
        const isLastSent = safeIdx >= totalSents - 1
        const progressPct = ((safeIdx + 1) / totalSents) * 100
        const isExiting = goalStage === 'review-exit'
        const noteDate = goalReviewNote.createdAt ? new Date(goalReviewNote.createdAt).toLocaleDateString('en-CA') : ''

        return (
          <div
            className={`fixed inset-0 z-50 ${!isEink ? (isExiting ? 'review-backdrop-out' : 'review-backdrop-in') : ''}`}
            style={isEink ? {
              background: 'rgba(255,255,255,0.6)',
            } : {
              background: 'rgba(20, 18, 15, 0.36)',
              backdropFilter: 'blur(3px)',
              WebkitBackdropFilter: 'blur(3px)',
            }}
            onClick={closeGoalReview}
          >
            <aside
              role="dialog"
              aria-modal="true"
              aria-label="重温筆記"
              className={`review-drawer-panel flex flex-col overflow-hidden ${isEink ? 'review-drawer-eink' : isExiting ? 'review-drawer-out' : 'review-drawer-in'}`}
              style={{
                background: isEink ? '#fff' : '#FAF7F2',
                borderColor: isEink ? '#000' : '#E6DFD2',
              }}
              onClick={e => e.stopPropagation()}
            >
              {/* 頂部細進度條 */}
              <div style={{ height: isEink ? 2 : 3, background: isEink ? '#e5e5e5' : 'rgba(15, 118, 110, 0.1)', flexShrink: 0 }}>
                <div
                  style={{
                    height: '100%',
                    width: `${progressPct}%`,
                    background: isEink ? '#000' : '#0f766e',
                    transition: isEink ? undefined : 'width 320ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                />
              </div>

              {/* 頂欄（窄屏支援向下輕掃關閉） */}
              <div
                className={`px-6 pt-3 pb-2 shrink-0 ${!isEink ? 'review-stagger-1' : ''}`}
                onTouchStart={e => { reviewSwipeStartYRef.current = e.touches[0]?.clientY ?? null }}
                onTouchEnd={e => {
                  const startY = reviewSwipeStartYRef.current
                  reviewSwipeStartYRef.current = null
                  const endY = e.changedTouches[0]?.clientY
                  if (startY !== null && endY !== undefined && endY - startY > 68) closeGoalReview()
                }}
              >
                {!isEink && (
                  <div className="md:hidden flex justify-center mb-2.5">
                    <span style={{ width: 38, height: 4, borderRadius: 999, background: '#D8CFC0' }} />
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span style={{ fontSize: 12, fontWeight: 700, color: isEink ? '#000' : '#0f766e', letterSpacing: '0.02em' }}>
                      📝 重温筆記
                    </span>
                    {totalSents > 1 && (
                      <span className="tabular-nums" style={{ fontSize: 11, fontWeight: 600, color: isEink ? '#333' : '#8A7F72' }}>
                        {safeIdx + 1} / {totalSents}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {hasMultipleNotes && goalReviewStatus === 'idle' && (
                      <button
                        onClick={() => drawGoalReviewNote(goalReviewNote.id)}
                        style={isEink ? {
                          fontSize: 11, fontWeight: 700, color: '#000',
                          border: '1px solid #000', background: '#fff', padding: '2px 8px',
                        } : {
                          fontSize: 12, fontWeight: 600, color: '#6E6458',
                          background: 'transparent', border: 'none', padding: '4px 6px', cursor: 'pointer',
                        }}
                      >
                        ↺ 換一條
                      </button>
                    )}
                    <button
                      onClick={closeGoalReview}
                      aria-label="略過重温"
                      style={isEink ? {
                        fontSize: 12, fontWeight: 700, color: '#000',
                        border: '1px solid #000', background: '#fff', padding: '2px 7px',
                      } : {
                        color: '#8A7F72', background: 'transparent', border: 'none',
                        padding: 4, cursor: 'pointer', display: 'flex', alignItems: 'center',
                      }}
                    >
                      <X size={17} />
                    </button>
                  </div>
                </div>
                <p
                  key={goalReviewNote.id}
                  className="truncate"
                  style={{ fontSize: 12, color: isEink ? '#333' : '#8A7F72', margin: '4px 0 0' }}
                >
                  {goalReviewNote.source || '我的筆記'}{noteDate ? ` · ${noteDate}` : ''}
                </p>
              </div>

              {/* 中央逐句閱讀區：點左 35% 上一句、右 65% 下一句 */}
              <div
                onClick={handleGoalReviewStageTap}
                className={`flex-1 flex flex-col items-center justify-center px-7 sm:px-12 py-4 overflow-y-auto select-text ${!isEink ? 'review-stagger-2' : ''}`}
                style={{ cursor: totalSents > 1 ? 'pointer' : 'default' }}
              >
                <p
                  key={`${goalReviewNote.id}-${safeIdx}`}
                  className={!isEink ? (goalReviewDir === 'next' ? 'review-sent-in-next' : 'review-sent-in-prev') : undefined}
                  style={{
                    margin: 0,
                    maxWidth: '30ch',
                    textAlign: 'center',
                    fontFamily: textFontFamily,
                    fontSize: isEink ? 'clamp(1.15rem, 2.5vw, 1.5rem)' : 'clamp(1.2rem, 2.6vw, 1.65rem)',
                    lineHeight: 1.85,
                    color: isEink ? '#000' : '#2A241E',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    textWrap: 'balance',
                  }}
                >
                  {currentSent}
                </p>
                {isLastSent && goalReviewNote.meta && (
                  <p
                    style={{
                      margin: '16px 0 0',
                      maxWidth: '38ch',
                      textAlign: 'center',
                      fontSize: 12,
                      lineHeight: 1.6,
                      color: isEink ? '#333' : '#8A7F72',
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {goalReviewNote.meta}
                  </p>
                )}
                {safeIdx === 0 && totalSents > 1 && (
                  <p style={{ margin: '18px 0 0', fontSize: 11, color: isEink ? '#444' : '#A69B8C' }}>
                    輕觸右側或按空白鍵下一句
                  </p>
                )}
              </div>

              {/* 底欄控制：未到最後一句翻句；到最後一句確認温習狀態並自動收起 */}
              <div
                className={`px-6 pb-6 pt-3 shrink-0 flex items-center justify-between gap-3 ${!isEink ? 'review-stagger-3' : ''}`}
                style={{ paddingBottom: 'max(22px, env(safe-area-inset-bottom))' }}
              >
                {!isLastSent ? (
                  <>
                    <button
                      onClick={goalReviewPrev}
                      disabled={safeIdx === 0}
                      style={isEink ? {
                        padding: '8px 16px', fontSize: 13, fontWeight: 700,
                        border: '1.5px solid #000', background: '#fff', color: '#000',
                        opacity: safeIdx === 0 ? 0.3 : 1,
                      } : {
                        padding: '9px 16px', fontSize: 13, fontWeight: 600,
                        border: '1px solid #DED6C8', background: 'transparent', color: '#5A5147',
                        borderRadius: 999, cursor: safeIdx === 0 ? 'default' : 'pointer',
                        opacity: safeIdx === 0 ? 0.35 : 1,
                        transition: 'opacity 160ms ease',
                      }}
                    >
                      ← 上一句
                    </button>
                    <button
                      onClick={goalReviewNext}
                      style={isEink ? {
                        padding: '8px 22px', fontSize: 13, fontWeight: 700,
                        border: '2px solid #000', background: '#000', color: '#fff',
                      } : {
                        padding: '10px 24px', fontSize: 13, fontWeight: 600,
                        border: 'none', background: '#2A241E', color: '#FAF7F2',
                        borderRadius: 999, cursor: 'pointer',
                        boxShadow: '0 4px 14px rgba(42, 36, 30, 0.18)',
                      }}
                    >
                      下一句 →
                    </button>
                  </>
                ) : goalReviewStatus === 'idle' ? (
                  <>
                    {totalSents > 1 ? (
                      <button
                        onClick={goalReviewPrev}
                        aria-label="上一句"
                        style={isEink ? {
                          padding: '8px 12px', fontSize: 13, fontWeight: 700,
                          border: '1.5px solid #000', background: '#fff', color: '#000',
                        } : {
                          padding: '9px 14px', fontSize: 13, fontWeight: 600,
                          border: '1px solid #DED6C8', background: 'transparent', color: '#5A5147',
                          borderRadius: 999, cursor: 'pointer',
                        }}
                      >
                        ←
                      </button>
                    ) : <span />}
                    <div className="flex items-center gap-2.5">
                      <button
                        onClick={handleGoalReviewAgain}
                        title="今日計進度，但呢張卡下次抽卡會再出現"
                        style={isEink ? {
                          padding: '8px 16px', fontSize: 13, fontWeight: 700,
                          background: '#fff', color: '#000', border: '1.5px solid #000',
                        } : {
                          padding: '10px 18px', fontSize: 13, fontWeight: 600,
                          background: '#fff', color: '#4A4238', border: '1px solid #D8D0C3',
                          borderRadius: 999, cursor: 'pointer',
                        }}
                      >
                        ↻ 再重温
                      </button>
                      <button
                        onClick={handleGoalReviewKnown}
                        style={isEink ? {
                          padding: '8px 20px', fontSize: 13, fontWeight: 700,
                          background: '#000', color: '#fff', border: '2px solid #000',
                        } : {
                          padding: '10px 22px', fontSize: 13, fontWeight: 600,
                          background: '#0f766e', color: '#fff', border: 'none',
                          borderRadius: 999, cursor: 'pointer',
                          boxShadow: '0 4px 14px rgba(15, 118, 110, 0.28)',
                        }}
                      >
                        ✓ 温習咗
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="w-full text-center" style={{ fontSize: 13, fontWeight: 600, color: isEink ? '#000' : '#0f766e', padding: '8px 0' }}>
                    {goalReviewStatus === 'known' ? '✓ 已標記温習咗' : '↻ 已記低，下次再重温'}
                  </div>
                )}
              </div>
            </aside>
          </div>
        )
      })()}

      {/* 🔍 查詞彈窗：墨水屏長按 / 普通模式選字 */}
      {einkDict && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          style={{ background: 'rgba(0,0,0,0.5)', animation: isEink ? undefined : 'overlay-fade 220ms ease both' }}
          onClick={() => {
            // 吸收 touchend 後嘅合成 click，避免彈窗一開即關
            if (Date.now() - dictOpenedAt.current < 600) return
            closeEinkDict()
          }}
        >
          <div
            className="w-full max-w-2xl"
            style={isEink ? {
              background: '#fff',
              border: '2px solid #000',
              borderBottom: 'none',
              padding: '20px 20px 32px',
              maxHeight: '76vh',
              overflowY: 'auto',
            } : {
              background: '#fff',
              borderRadius: '18px 18px 0 0',
              padding: '20px 20px max(28px, env(safe-area-inset-bottom))',
              maxHeight: '76vh',
              overflowY: 'auto',
              boxShadow: '0 -8px 32px rgba(0,0,0,0.16)',
              animation: 'sheet-up 300ms cubic-bezier(0.23,1,0.32,1) both',
            }}
            onClick={e => e.stopPropagation()}
          >
            {/* 標題列 */}
            {(() => {
              const activeWord = dictPicker
                ? dictPicker.sentence.slice(dictPicker.tokens[dictPicker.start].start, dictPicker.tokens[dictPicker.end].end).trim()
                : (dictOriginalWord.current || einkDict.word)
              return (
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="flex items-center justify-center rounded-full text-white text-sm font-bold"
                      style={{ width: 28, height: 28, background: isEink ? '#000' : '#1a3a2a', flexShrink: 0 }}
                    >詞</span>
                    <span className="truncate" style={{ fontSize: 20, fontWeight: 700, color: isEink ? '#000' : '#1a3a2a' }}>{activeWord}</span>
                    {dictImages.status === 'loading' && (
                      <span style={{ fontSize: 11, color: isEink ? '#333' : '#9ca3af', flexShrink: 0 }}>搵圖中⋯</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {dictImages.googleAvailable && dictImages.status === 'empty' && dictImages.source !== 'google' && (
                      <button
                        type="button"
                        onClick={() => fetchDictImages(activeWord, { google: true })}
                        style={isEink ? {
                          border: '1.5px solid #000', borderRadius: 4, padding: '4px 9px', fontSize: 12, fontWeight: 700, color: '#fff', background: '#000', cursor: 'pointer',
                        } : {
                          background: '#0f766e', border: 'none', borderRadius: 8, padding: '4px 10px', fontSize: 12, fontWeight: 600, color: '#fff', cursor: 'pointer',
                        }}
                      >✨ 補 Google 圖</button>
                    )}
                    <a
                      href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(activeWord)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={isEink ? {
                        border: '1.5px solid #000', borderRadius: 4, padding: '4px 9px', fontSize: 12, fontWeight: 700, color: '#000', background: '#fff', textDecoration: 'none',
                      } : {
                        background: '#FAF6EE', border: '1px solid #EAE0CD', borderRadius: 8, padding: '4px 10px', fontSize: 12, fontWeight: 600, color: '#7C4A15', textDecoration: 'none',
                      }}
                    >{dictImages.googleAvailable && dictImages.status === 'empty' && dictImages.source !== 'google' ? '↗' : '🖼️ 搜圖 ↗'}</a>
                    <button
                      onClick={closeEinkDict}
                      style={isEink ? {
                        border: '1.5px solid #000', borderRadius: 4, padding: '4px 12px', fontSize: 13, fontWeight: 700, background: '#fff',
                      } : {
                        border: 'none', background: '#f3f4f6', borderRadius: 8, padding: '4px 12px', fontSize: 13, cursor: 'pointer',
                      }}
                    >關閉</button>
                  </div>
                </div>
              )
            })()}

            {/* ── 🎯 逐字／逐詞點選微調條（點起點→點終點，或用左右加減掣逐格修剪）── */}
            {dictPicker && dictPicker.tokens.length > 0 && (() => {
              const canExpandLeft = findAdjacentSelectable(dictPicker.tokens, dictPicker.start, -1) >= 0
              const canShrinkLeft = (() => {
                const next = findAdjacentSelectable(dictPicker.tokens, dictPicker.start, 1)
                return next >= 0 && next <= dictPicker.end
              })()
              const canShrinkRight = findAdjacentSelectable(dictPicker.tokens, dictPicker.end, -1) >= dictPicker.start
              const canExpandRight = findAdjacentSelectable(dictPicker.tokens, dictPicker.end, 1) >= 0
              const stepBtnStyle = (enabled: boolean): React.CSSProperties => isEink ? {
                width: 26, height: 24, fontSize: 13, fontWeight: 700,
                border: '1px solid #000', background: '#fff', color: '#000',
                opacity: enabled ? 1 : 0.28, padding: 0,
              } : {
                width: 26, height: 24, fontSize: 13, fontWeight: 700,
                border: '1px solid #DDD5C7', background: '#fff', color: '#2C261F',
                borderRadius: 6, opacity: enabled ? 1 : 0.32,
                cursor: enabled ? 'pointer' : 'default', padding: 0,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }
              return (
                <div
                  style={{
                    marginBottom: 14,
                    padding: '10px 11px',
                    background: isEink ? '#fff' : '#FAF8F4',
                    border: isEink ? '1.5px solid #000' : '1px solid #EAE3D6',
                    borderRadius: isEink ? 0 : 12,
                  }}
                >
                  <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                    <span style={{ fontSize: 11, fontWeight: 600, color: isEink ? '#000' : (dictPicker.phase === 'picking-end' ? '#0f766e' : '#7D7366') }}>
                      {dictPicker.phase === 'picking-end' ? '👆 再點終點字（再點同字即查單字）' : '🎯 點選字眼微調範圍'}
                    </span>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1">
                        <span style={{ fontSize: 11, color: isEink ? '#000' : '#8A7F72' }}>左</span>
                        <button type="button" disabled={!canExpandLeft} onClick={() => adjustPickerEdge('left', 1)} aria-label="向左擴展一字" style={stepBtnStyle(canExpandLeft)}>+</button>
                        <button type="button" disabled={!canShrinkLeft} onClick={() => adjustPickerEdge('left', -1)} aria-label="向左縮減一字" style={stepBtnStyle(canShrinkLeft)}>−</button>
                      </div>
                      <div className="flex items-center gap-1">
                        <span style={{ fontSize: 11, color: isEink ? '#000' : '#8A7F72' }}>右</span>
                        <button type="button" disabled={!canShrinkRight} onClick={() => adjustPickerEdge('right', -1)} aria-label="向右縮減一字" style={stepBtnStyle(canShrinkRight)}>−</button>
                        <button type="button" disabled={!canExpandRight} onClick={() => adjustPickerEdge('right', 1)} aria-label="向右擴展一字" style={stepBtnStyle(canExpandRight)}>+</button>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 max-h-28 overflow-y-auto py-0.5">
                    {dictPicker.tokens.map((tok, i) => {
                      if (!tok.selectable) {
                        const inSpan = i > dictPicker.start && i < dictPicker.end
                        return (
                          <span
                            key={`${tok.start}-${i}`}
                            style={{
                              fontSize: 14,
                              color: isEink ? '#000' : (inSpan ? '#1a3a2a' : '#A09587'),
                              padding: '0 1px',
                              userSelect: 'none',
                            }}
                          >
                            {tok.text}
                          </span>
                        )
                      }
                      const selected = i >= dictPicker.start && i <= dictPicker.end
                      const isPendingAnchor = dictPicker.phase === 'picking-end' && i === dictPicker.start
                      return (
                        <button
                          key={`${tok.start}-${i}`}
                          type="button"
                          onClick={() => handlePickerTokenTap(i)}
                          style={isEink ? {
                            minWidth: 30, height: 32, padding: '0 6px',
                            fontSize: 15, fontWeight: selected ? 700 : 500,
                            fontFamily: textFontFamily,
                            background: selected ? '#000' : '#fff',
                            color: selected ? '#fff' : '#000',
                            border: selected ? '2px solid #000' : '1px solid #888',
                          } : {
                            minWidth: 32, height: 34, padding: '0 7px',
                            fontSize: 15, fontWeight: selected ? 700 : 500,
                            fontFamily: textFontFamily,
                            background: selected ? '#1a3a2a' : '#fff',
                            color: selected ? '#fff' : '#2C261F',
                            border: selected ? '1px solid #1a3a2a' : '1px solid #E5DED1',
                            borderRadius: 8,
                            cursor: 'pointer',
                            boxShadow: isPendingAnchor ? '0 0 0 2.5px rgba(15, 118, 110, 0.35)' : undefined,
                            transition: 'background-color 140ms ease, color 140ms ease, border-color 140ms ease',
                          }}
                        >
                          {tok.text}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })()}

            {/* ── 🖼️ 參考圖片（維基優先，缺圖時自動／按需由 Google Images 補底）── */}
            {dictImages.images.length > 0 && (dictImages.status === 'ok' || dictImages.status === 'loading') && (
            <div style={{ marginBottom: 14, paddingBottom: 12, borderBottom: isEink ? '1.5px dashed #000' : '1px solid #eee', opacity: dictImages.status === 'loading' ? 0.6 : 1, transition: isEink ? undefined : 'opacity 160ms ease', animation: isEink ? undefined : 'fade-up 200ms ease-out both' }}>
              <div className="flex items-center justify-between gap-2 mb-2">
                <p style={{ fontSize: 12, fontWeight: 700, color: isEink ? '#000' : '#92400E', margin: 0 }}>
                  🖼️ 參考圖片 · {dictImages.source === 'google' ? 'Google Images' : (dictImages.title || 'Wikipedia')}
                </p>
                {dictImages.googleAvailable && dictImages.source !== 'google' && dictImages.status === 'ok' && (
                  <button
                    type="button"
                    onClick={() => fetchDictImages(dictPicker ? dictPicker.sentence.slice(dictPicker.tokens[dictPicker.start].start, dictPicker.tokens[dictPicker.end].end).trim() : (dictOriginalWord.current || einkDict.word), { google: true })}
                    style={isEink ? {
                      fontSize: 11, fontWeight: 700, color: '#000', border: '1px solid #000', background: '#fff', padding: '1px 6px', cursor: 'pointer',
                    } : {
                      fontSize: 11, fontWeight: 600, color: '#0f766e', background: 'transparent', border: 'none', padding: '1px 2px', cursor: 'pointer',
                    }}
                  >
                    換 Google 圖
                  </button>
                )}
              </div>

              {dictImages.images.length === 1 && (() => {
                const img = dictImages.images[0]
                return (
                  <div className="flex gap-3 items-start">
                    <button
                      type="button"
                      onClick={() => setLightboxIdx(0)}
                      className="shrink-0 p-0 border-0 bg-transparent overflow-hidden"
                      style={{
                        borderRadius: isEink ? 0 : 12,
                        border: isEink ? '1.5px solid #000' : '1px solid #e7e2d8',
                        cursor: 'zoom-in',
                      }}
                      title="點擊放大查看"
                    >
                      <img
                        src={img.thumbUrl}
                        alt={img.title}
                        referrerPolicy="no-referrer"
                        className={`block w-36 h-28 sm:w-44 sm:h-32 object-cover ${isEink ? 'grayscale contrast-125' : ''}`}
                        onError={() => setDictImages(prev => ({ ...prev, images: [], status: 'empty' }))}
                      />
                    </button>
                    <div className="min-w-0 flex-1">
                      {dictImages.extract && (
                        <p style={{ fontSize: 12.5, lineHeight: 1.65, color: isEink ? '#000' : '#4b5563', margin: 0 }} className="line-clamp-4">
                          {dictImages.extract}
                        </p>
                      )}
                      {dictImages.pageUrl && (
                        <a
                          href={dictImages.pageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ display: 'inline-block', marginTop: 6, fontSize: 11, color: isEink ? '#000' : '#0f766e', textDecoration: isEink ? 'underline' : 'none', fontWeight: 600 }}
                        >
                          Wikipedia 詞條 ↗
                        </a>
                      )}
                    </div>
                  </div>
                )
              })()}

              {dictImages.images.length > 1 && (
                <>
                  <div className="flex gap-2.5 overflow-x-auto pb-1 snap-x">
                    {dictImages.images.map((img, idx) => (
                      <button
                        key={img.thumbUrl}
                        type="button"
                        onClick={() => setLightboxIdx(idx)}
                        className="shrink-0 snap-start p-0 overflow-hidden bg-stone-100"
                        style={{
                          borderRadius: isEink ? 0 : 12,
                          border: isEink ? '1.5px solid #000' : '1px solid #e7e2d8',
                          cursor: 'zoom-in',
                        }}
                        title={`${img.title}（點擊放大）`}
                      >
                        <img
                          src={img.thumbUrl}
                          alt={img.title}
                          referrerPolicy="no-referrer"
                          className={`block h-32 sm:h-36 w-auto min-w-[136px] max-w-[230px] object-cover ${isEink ? 'grayscale contrast-125' : ''}`}
                          onError={() => {
                            setDictImages(prev => {
                              const next = prev.images.filter(x => x.thumbUrl !== img.thumbUrl)
                              return { ...prev, images: next, status: next.length > 0 ? 'ok' : 'empty' }
                            })
                          }}
                        />
                      </button>
                    ))}
                  </div>
                  {dictImages.extract && (
                    <p style={{ fontSize: 12, lineHeight: 1.6, color: isEink ? '#000' : '#6b7280', margin: '8px 0 0' }} className="line-clamp-2">
                      {dictImages.extract}
                      {dictImages.pageUrl && (
                        <>
                          {' '}
                          <a
                            href={dictImages.pageUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: isEink ? '#000' : '#0f766e', fontWeight: 600, textDecoration: isEink ? 'underline' : 'none' }}
                          >
                            Wikipedia ↗
                          </a>
                        </>
                      )}
                    </p>
                  )}
                </>
              )}

            </div>
            )}

            {/* ── 👥 人物關係（DeepSeek + 關係圖快取，認得人物時自動顯示）── */}
            <div style={{ marginBottom: 14 }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: isEink ? '#000' : '#0d9488', margin: '0 0 6px' }}>👥 人物關係</p>
              {charRel.status === 'loading' && (
                <p style={{ fontSize: 14, color: isEink ? '#000' : '#6b7280', margin: 0 }}>AI 分析人物關係中⋯ 🔗</p>
              )}
              {charRel.status === 'ok' && (
                <div style={{ whiteSpace: 'pre-wrap', fontSize: isEink ? 15 : 14, lineHeight: 1.8, color: isEink ? '#000' : '#374151', fontFamily: textFontFamily }}>
                  {charRel.text}
                </div>
              )}
              {(charRel.status === 'idle' || charRel.status === 'error') && (
                <div>
                  {charRel.status === 'error' && (
                    <p style={{ fontSize: 13, color: isEink ? '#000' : '#dc2626', margin: '0 0 8px' }}>⚠️ {charRel.text}</p>
                  )}
                  <button
                    onClick={() => explainCharacter(dictOriginalWord.current || einkDict.word)}
                    style={isEink ? {
                      border: '1.5px solid #000', borderRadius: 4, padding: '6px 12px', fontSize: 13, fontWeight: 700, background: '#fff', cursor: 'pointer',
                    } : {
                      border: 'none', borderRadius: 8, padding: '6px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer',
                      color: '#fff', background: 'linear-gradient(135deg,#14b8a6,#0d9488)',
                    }}
                  >{charRel.status === 'error' ? '重試' : '👥 查呢個係邊個人物 / 關係'}</button>
                </div>
              )}
            </div>

            {/* ── ✨ AI 上下文釋義 ── */}
            <div style={{ marginBottom: 4, paddingTop: 12, borderTop: isEink ? '1.5px dashed #000' : '1px solid #eee' }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: isEink ? '#000' : '#6366f1', margin: '0 0 6px' }}>✨ AI 釋義（結合上下文）</p>
              {aiDef.status === 'loading' && (
                <p style={{ fontSize: 14, color: isEink ? '#000' : '#6b7280', margin: 0 }}>AI 思考中⋯ 🤔</p>
              )}
              {aiDef.status === 'ok' && (
                <div style={{ whiteSpace: 'pre-wrap', fontSize: isEink ? 15 : 14, lineHeight: 1.8, color: isEink ? '#000' : '#374151', fontFamily: textFontFamily }}>
                  {aiDef.text}
                </div>
              )}
              {(aiDef.status === 'idle' || aiDef.status === 'error') && (
                <div>
                  {aiDef.status === 'error' && (
                    <p style={{ fontSize: 13, color: isEink ? '#000' : '#dc2626', margin: '0 0 8px' }}>⚠️ {aiDef.text}</p>
                  )}
                  <button
                    onClick={() => aiDefine(dictOriginalWord.current || einkDict.word)}
                    style={isEink ? {
                      border: '1.5px solid #000', borderRadius: 4, padding: '6px 12px', fontSize: 13, fontWeight: 700, background: '#fff', cursor: 'pointer',
                    } : {
                      border: 'none', borderRadius: 8, padding: '6px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer',
                      color: '#fff', background: 'linear-gradient(135deg,#6366f1,#8b5cf6)',
                    }}
                  >{aiDef.status === 'error' ? '重試' : '✨ AI 解釋'}</button>
                </div>
              )}
            </div>

            {/* ── 📖 字典（次要，置於 AI 之下）── */}
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: isEink ? '1.5px dashed #000' : '1px solid #eee' }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: isEink ? '#000' : '#1a3a2a', margin: '0 0 6px' }}>
                📖 字典{einkDict.status === 'ok' && einkDict.word !== dictOriginalWord.current ? `（「${einkDict.word}」）` : ''}
              </p>
              {einkDict.status === 'loading' && (
                <p style={{ fontSize: 15, color: isEink ? '#000' : '#374151', margin: 0 }}>查詢中⋯</p>
              )}
              {einkDict.status === 'ok' && einkDict.definition && (
                <div style={{ whiteSpace: 'pre-wrap', fontSize: isEink ? 15 : 14, lineHeight: 1.8, color: isEink ? '#000' : '#374151', fontFamily: textFontFamily }}>
                  {einkDict.definition}
                </div>
              )}
              {einkDict.status === 'notfound' && (
                <p style={{ fontSize: 14, color: isEink ? '#000' : '#9ca3af', margin: 0 }}>字典中找不到「{einkDict.word}」</p>
              )}
              {einkDict.status === 'error' && (
                <p style={{ fontSize: 14, color: isEink ? '#000' : '#9ca3af', margin: 0 }}>網絡錯誤，請稍後再試</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 書內搜索的上下文預覽彈窗 */}
      {contextPreviewIndex !== null && (
        <ContextModal
          sentences={sentences}
          bookTitle={bookTitle}
          matchIndex={contextPreviewIndex}
          keyword={searchQuery}
          onClose={() => setContextPreviewIndex(null)}
          onJump={handleJumpFromContext}
        />
      )}

      {/* 右側跨書搜索側欄（墨水屏模式下隱藏） */}
      {!isEink && (
        <SearchSidebar
          isOpen={showSidebar}
          onToggle={() => setShowSidebar(v => !v)}
          tone={isPaper ? 'paper' : undefined}
          currentBookId={bookId}
          onOpenBook={(book, idx) => {
            if (onOpenBook) onOpenBook(book, idx)
          }}
        />
      )}

      {/* 圖片點擊放大燈箱 */}
      {lightboxIdx !== null && dictImages.images[lightboxIdx] && (() => {
        const active = dictImages.images[lightboxIdx]
        const total = dictImages.images.length
        return (
          <div
            className="fixed inset-0 z-[80] flex flex-col items-center justify-center p-4"
            style={isEink ? {
              background: '#fff',
            } : {
              background: 'rgba(15, 14, 12, 0.86)',
              backdropFilter: 'blur(4px)',
              WebkitBackdropFilter: 'blur(4px)',
              animation: 'overlay-fade 180ms ease both',
            }}
            onClick={() => setLightboxIdx(null)}
          >
            <button
              type="button"
              onClick={() => setLightboxIdx(null)}
              aria-label="關閉預覽"
              className="fixed top-4 right-4 flex items-center justify-center"
              style={isEink ? {
                width: 38, height: 38, border: '2px solid #000', background: '#fff', color: '#000',
              } : {
                width: 38, height: 38, borderRadius: 999, border: 'none',
                background: 'rgba(255,255,255,0.14)', color: '#fff', cursor: 'pointer',
              }}
            >
              <X size={18} />
            </button>
            <div
              className="relative flex items-center justify-center max-w-full"
              style={isEink ? undefined : { animation: 'panel-in 220ms cubic-bezier(0.22, 1, 0.36, 1) both' }}
              onClick={e => e.stopPropagation()}
            >
              {total > 1 && (
                <button
                  type="button"
                  onClick={() => setLightboxIdx((lightboxIdx - 1 + total) % total)}
                  aria-label="上一張"
                  className="mr-2 sm:mr-4 flex items-center justify-center shrink-0"
                  style={isEink ? {
                    width: 36, height: 36, border: '2px solid #000', background: '#fff', color: '#000',
                  } : {
                    width: 38, height: 38, borderRadius: 999, border: 'none',
                    background: 'rgba(255,255,255,0.16)', color: '#fff', cursor: 'pointer',
                  }}
                >
                  <ChevronLeft size={20} />
                </button>
              )}
              <img
                src={active.fullUrl}
                alt={active.title}
                referrerPolicy="no-referrer"
                className={`max-w-[78vw] sm:max-w-[82vw] max-h-[74vh] object-contain ${isEink ? 'grayscale contrast-125 border-2 border-black' : 'rounded-xl shadow-2xl'}`}
                onError={e => {
                  const el = e.currentTarget
                  if (el.src !== active.thumbUrl) el.src = active.thumbUrl
                }}
              />
              {total > 1 && (
                <button
                  type="button"
                  onClick={() => setLightboxIdx((lightboxIdx + 1) % total)}
                  aria-label="下一張"
                  className="ml-2 sm:ml-4 flex items-center justify-center shrink-0"
                  style={isEink ? {
                    width: 36, height: 36, border: '2px solid #000', background: '#fff', color: '#000',
                  } : {
                    width: 38, height: 38, borderRadius: 999, border: 'none',
                    background: 'rgba(255,255,255,0.16)', color: '#fff', cursor: 'pointer',
                  }}
                >
                  <ChevronRight size={20} />
                </button>
              )}
            </div>
            <div
              className="mt-3 flex items-center gap-3 max-w-xl text-center flex-wrap justify-center"
              style={{ fontSize: 12.5, color: isEink ? '#000' : 'rgba(255,255,255,0.85)' }}
              onClick={e => e.stopPropagation()}
            >
              <span>{active.title}{total > 1 ? ` (${lightboxIdx + 1}/${total})` : ''}</span>
              <a
                href={active.pageUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: isEink ? '#000' : '#99f6e4', textDecoration: 'underline', fontSize: 12 }}
              >
                查看來源 ↗
              </a>
            </div>
          </div>
        )
      })()}

      {/* 選字圖片彈窗（查詞底部彈窗開啟時暫時隱藏，避免懸浮掣重疊） */}
      {!einkDict && !isEink && <ImagePopup />}

      {/* 呼吸休息動畫（每看完 4 個循環）*/}
      {showBreathing && !(hasBookAudio && followAudio) && <BreathingOverlay eink={einkMode} onClose={() => setShowBreathing(false)} />}

      {/* 外刊詞解卡（選中有解釋的字時，向外延伸）*/}
      {glossaryCard && (
        <GlossaryCard word={glossaryCard.word} note={glossaryCard.note} onClose={() => setGlossaryCard(null)} />
      )}

      {/* 人物關係圖（閱讀時可開啟）*/}
      {showGraph && (
        <CharacterGraph
          sentences={sentences}
          bookTitle={bookTitle}
          bookId={bookId}
          deepseekKey={typeof window !== 'undefined' ? (localStorage.getItem('deepseek-api-key') || undefined) : undefined}
          onClose={() => setShowGraph(false)}
        />
      )}
    </div>
  )
}
