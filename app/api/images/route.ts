// 【參考圖片搜尋 API（嚴格標題匹配版）】
// 只接受與詞語高度對應的 Wikipedia 實體條目（拒絕全文內文誤中、消歧義頁、列表頁與章節重定向），
// 並僅在確認是具體詞條後才以 intitle + filetype:bitmap 補充 Wikimedia Commons 實景圖，
// 避免「介紹」這類抽象動詞誤抓中國區號地圖或維基首頁截圖。

import { Converter } from 'opencc-js/t2cn'

const toSimplified = Converter({ from: 't', to: 'cn' })

interface RefImage {
  thumbUrl: string
  fullUrl: string
  title: string
  source: 'zh-wiki' | 'en-wiki' | 'commons' | 'google'
  pageUrl: string
}

type GoogleProvider = 'serpapi' | 'serper'

const GOOGLE_CACHE_TTL_MS = 24 * 60 * 60 * 1000
const GOOGLE_CACHE_MAX = 200
const googleCache = new Map<string, { ts: number; images: RefImage[] }>()

function getGoogleProvider(): { provider: GoogleProvider; key: string } | null {
  const serpApi = process.env.SERPAPI_API_KEY?.trim()
  if (serpApi) return { provider: 'serpapi', key: serpApi }
  const serper = process.env.SERPER_API_KEY?.trim()
  if (serper) return { provider: 'serper', key: serper }
  return null
}

interface WikiPageHit {
  index?: number
  title: string
  extract: string | null
  pageUrl: string
  lang: 'zh' | 'en'
  enTitle: string | null
  isDisambig: boolean
  isSectionRedirect: boolean
  image: RefImage | null
}

const USER_AGENT = 'SpiritWorldReader/1.0 (https://myspiritworld.vercel.app/)'
const MAX_IMAGES = 4

const BLOCKED_EXT_RE = /\.(svg|pdf|djvu|tif|tiff|ogg|ogv|webm|gif|mid|flac|wav|mp3)(\.(png|jpe?g|webp))?$/i
const BLOCKED_NAME_RE = /(disambig|ambox|wiki|screenshot|screen_shot|screen-shot|screencap|截图|homepage|main_page|front_page|首页|webpage|web_page|website|interface|area_code|areacode|telephone|区号|postal_code|zip_code|postcode|wordmark|logo|banner|emblem|seal_of_|crest_of_|insignia|diagram|flowchart|infographic|timeline|qrcode|qr_code|barcode|signature|签名|autograph|book_cover|cover_page|title_page|page_of_|newspaper|frontpage|stroke_order|bihua|-order\.|-bw\.|-red\.|question_book|edit-clear|nuvola_|crystal_clear|flag_of_|coat_of_arms|blank_map|locator_map|location_map|administrative_map|political_map|red_pog|blue_pog|symbol_|_icon|icon_|stub|padlock|loudspeaker|text_document|merge-arrows|split-arrows|increase2|decrease2|steady2)/i
const META_TITLE_RE = /^(list of |index of |outline of |history of |timeline of |category:|template:|wikipedia:|help:|portal:|file:|维基百科:|分类:|模板:|帮助:)/i
const META_ZH_SUFFIX_RE = /(列表|清单|一览|索引|消歧义|导航|年表)$/
const SOFT_DISAMBIG_EXTRACT_RE = /(维基词典|wiktionary|可以指[：:]|may refer to[：:]|是指以下)/i
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp'])
const EN_STOPWORDS = new Set(['of', 'the', 'in', 'on', 'at', 'to', 'and', 'or', 'for', 'a', 'an', 'by', 'with', 'from', 'de', 'la', 'le', 'du'])

function safeSimplify(s: string): string {
  try {
    return toSimplified(s)
  } catch {
    return s
  }
}

function isCJK(text: string): boolean {
  return /[\u3400-\u9fff]/.test(text)
}

function stripQualifiers(title: string): string {
  return title
    .replace(/\s*[（(][^()（）]*[)）]\s*$/g, '')
    .trim()
}

function normKey(s: string): string {
  return safeSimplify(stripQualifiers(s))
    .toLowerCase()
    .replace(/[\s·•・\-—–_'"`’‘“”《》〈〉「」『』【】[\]()（）、,，.。:：;；!！?？]/g, '')
}

function isMetaTitle(title: string): boolean {
  const simp = safeSimplify(title).trim()
  return META_TITLE_RE.test(simp) || META_ZH_SUFFIX_RE.test(stripQualifiers(simp))
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// 嚴格標題相關性驗證：短詞必須精確命中（忽略簡繁與括號消歧義後綴），長詞只容許極少字數擴展
function isTitleRelevant(query: string, candidateTitle: string): boolean {
  if (isMetaTitle(candidateTitle)) return false
  const q = normKey(query)
  const t = normKey(candidateTitle)
  if (!q || !t) return false
  if (q === t) return true

  if (isCJK(query)) {
    if (q.length <= 2) return false
    return t.includes(q) && t.length <= q.length + 4
  }

  const qRaw = stripQualifiers(query).toLowerCase().trim()
  const tRaw = stripQualifiers(candidateTitle).toLowerCase().trim()
  if (q.length <= 4) return false
  const wordRe = new RegExp(`(^|\\b)${escapeRegex(qRaw)}(\\b|$)`, 'i')
  return wordRe.test(tRaw) && q.length / t.length >= 0.6
}

function commonsFilenameRelevant(term: string, fileTitle: string): boolean {
  const cleanFile = safeSimplify(fileTitle.replace(/^File:/i, '').replace(/\.[^.]+$/, '')).toLowerCase()
  const cleanTerm = safeSimplify(stripQualifiers(term)).toLowerCase().trim()
  if (!cleanFile || !cleanTerm) return false
  if (isCJK(cleanTerm)) {
    return normKey(cleanFile).includes(normKey(cleanTerm))
  }
  const words = cleanTerm
    .split(/[^a-z0-9]+/)
    .filter(w => w.length >= 2 && !EN_STOPWORDS.has(w))
  if (words.length === 0) return false
  return words.every(w => cleanFile.includes(w))
}

async function fetchJson(url: string, timeoutMs = 5500): Promise<Record<string, unknown> | null> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json',
      },
      signal: ctrl.signal,
    })
    if (!res.ok) return null
    return (await res.json()) as Record<string, unknown>
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function normalizeFileKey(urlOrTitle: string): string {
  try {
    const clean = urlOrTitle.split('?')[0].split('#')[0]
    const parts = clean.split('/')
    let name = decodeURIComponent(parts[parts.length - 1] || clean)
    const pxMatch = name.match(/^\d+px-(.+)$/)
    if (pxMatch) name = pxMatch[1]
    return name.replace(/^File:/i, '').replace(/ /g, '_').toLowerCase()
  } catch {
    return urlOrTitle.toLowerCase()
  }
}

function isUsableImage(opts: {
  url?: string
  title?: string
  mime?: string
  width?: number
  height?: number
}): boolean {
  const { url, title, mime, width, height } = opts
  if (!url || !/^https?:\/\//i.test(url)) return false
  const key = safeSimplify(normalizeFileKey(title || url))
  if (BLOCKED_EXT_RE.test(key) || BLOCKED_EXT_RE.test(url.split('?')[0])) return false
  if (BLOCKED_NAME_RE.test(key)) return false
  if (mime && !ALLOWED_MIME.has(mime.toLowerCase())) return false
  if (typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0) {
    if (width < 200 || height < 140) return false
    const ratio = width / height
    if (ratio < 0.4 || ratio > 2.8) return false
  }
  return true
}

function trimExtract(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) return null
  return text.length > 140 ? text.slice(0, 140) + '…' : text
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function parseWikiPage(raw: any, lang: 'zh' | 'en', isSectionRedirect = false): WikiPageHit | null {
  if (!raw || raw.missing || !raw.title) return null
  const title = String(raw.title)
  const extract = trimExtract(raw.extract)
  const pageUrl = typeof raw.fullurl === 'string'
    ? raw.fullurl
    : `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title)}`
  const thumb = raw.thumbnail as { source?: string; width?: number; height?: number } | undefined
  const orig = raw.original as { source?: string; width?: number; height?: number } | undefined
  const isDisambig =
    raw.pageprops?.disambiguation !== undefined ||
    raw.pageprops?.['wikibase-item'] === undefined ||
    (extract !== null && SOFT_DISAMBIG_EXTRACT_RE.test(safeSimplify(extract)))

  let image: RefImage | null = null
  if (
    thumb?.source &&
    isUsableImage({
      url: orig?.source || thumb.source,
      width: orig?.width ?? thumb.width,
      height: orig?.height ?? thumb.height,
    })
  ) {
    const useOrig = orig?.source && (!orig.width || orig.width <= 2200) && !BLOCKED_EXT_RE.test(orig.source)
    image = {
      thumbUrl: thumb.source,
      fullUrl: useOrig ? orig.source! : thumb.source,
      title,
      source: lang === 'zh' ? 'zh-wiki' : 'en-wiki',
      pageUrl,
    }
  }

  const enTitle = lang === 'zh' && Array.isArray(raw.langlinks) && raw.langlinks[0]?.title
    ? String(raw.langlinks[0].title)
    : null

  return {
    index: typeof raw.index === 'number' ? raw.index : 0,
    title,
    extract,
    pageUrl,
    lang,
    enTitle,
    isDisambig,
    isSectionRedirect,
    image,
  }
}

async function fetchWikiDirect(lang: 'zh' | 'en', title: string): Promise<WikiPageHit | null> {
  const extraProps = lang === 'zh' ? '|langlinks' : ''
  const extraParams = lang === 'zh' ? '&lllang=en&variant=zh-hk' : ''
  const url =
    `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1` +
    `&titles=${encodeURIComponent(title)}` +
    `&prop=pageimages|extracts|pageprops|info${extraProps}` +
    `&piprop=thumbnail|original&pithumbsize=720&exintro=1&explaintext=1&exchars=160&inprop=url${extraParams}`
  const data = await fetchJson(url)
  const queryObj = data?.query as any
  const pages = queryObj?.pages
  if (!Array.isArray(pages) || pages.length === 0) return null
  const redirects = Array.isArray(queryObj?.redirects) ? queryObj.redirects : []
  const isSectionRedirect = redirects.some((r: any) => Boolean(r?.tofragment))
  return parseWikiPage(pages[0], lang, isSectionRedirect)
}

// 僅搜「標題（intitle:）」，絕唔用內文全文搜尋免抓到風馬牛不相及嘅條目
async function searchWikiByTitle(lang: 'zh' | 'en', query: string, limit = 5): Promise<WikiPageHit[]> {
  const extraProps = lang === 'zh' ? '|langlinks' : ''
  const extraParams = lang === 'zh' ? '&lllang=en&variant=zh-hk' : ''
  const sr = `intitle:${query.replace(/["']/g, '')}`
  const url =
    `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2` +
    `&generator=search&gsrsearch=${encodeURIComponent(sr)}&gsrlimit=${limit}` +
    `&prop=pageimages|extracts|pageprops|info${extraProps}` +
    `&piprop=thumbnail|original&pithumbsize=720&exintro=1&explaintext=1&exchars=160&inprop=url${extraParams}`
  const data = await fetchJson(url)
  const pages = (data?.query as any)?.pages
  if (!Array.isArray(pages)) return []
  return pages
    .map((p: any) => parseWikiPage(p, lang))
    .filter((p: WikiPageHit | null): p is WikiPageHit => p !== null)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .filter(p => !p.isDisambig && isTitleRelevant(query, p.title))
}

// 僅以檔名（intitle）搜尋點陣圖（filetype:bitmap），過濾圖表截圖與描述頁誤中
async function searchCommonsStrict(term: string, limit = 8): Promise<RefImage[]> {
  const cleanTerm = stripQualifiers(term).replace(/["']/g, '').trim()
  if (!cleanTerm) return []
  let sr: string
  if (isCJK(cleanTerm)) {
    sr = `filetype:bitmap intitle:"${cleanTerm}"`
  } else {
    const words = cleanTerm
      .split(/[^A-Za-z0-9]+/)
      .filter(w => w.length >= 2 && !EN_STOPWORDS.has(w.toLowerCase()))
      .slice(0, 4)
    if (words.length === 0) return []
    sr = `filetype:bitmap ${words.map(w => `intitle:"${w}"`).join(' ')}`
  }

  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2` +
    `&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(sr)}&gsrlimit=${limit}` +
    `&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=720`
  const data = await fetchJson(url)
  const pages = (data?.query as any)?.pages
  if (!Array.isArray(pages)) return []

  const sorted = [...pages].sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0))
  const out: RefImage[] = []
  for (const p of sorted) {
    const rawTitle = String(p.title || '')
    if (!commonsFilenameRelevant(cleanTerm, rawTitle)) continue
    const info = Array.isArray(p.imageinfo) ? p.imageinfo[0] : null
    if (!info) continue
    const thumbUrl: string | undefined = info.thumburl || info.url
    const origUrl: string | undefined = info.url
    if (
      !isUsableImage({
        url: origUrl || thumbUrl,
        title: rawTitle,
        mime: info.mime,
        width: info.width,
        height: info.height,
      })
    ) {
      continue
    }
    const cleanTitle = rawTitle
      .replace(/^File:/i, '')
      .replace(/\.[^.]+$/, '')
      .replace(/_/g, ' ')
      .trim()
    const useOrig = origUrl && (!info.width || info.width <= 2200)
    out.push({
      thumbUrl: thumbUrl!,
      fullUrl: useOrig ? origUrl! : thumbUrl!,
      title: cleanTitle || cleanTerm,
      source: 'commons',
      pageUrl: info.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(rawTitle)}`,
    })
  }
  return out
}
async function searchGoogleImages(
  query: string,
  queryCjk: boolean,
  cfg: { provider: GoogleProvider; key: string }
): Promise<RefImage[]> {
  const cacheKey = `${cfg.provider}:${queryCjk ? 'zh' : 'en'}:${normKey(query) || query.toLowerCase()}`
  const cached = googleCache.get(cacheKey)
  if (cached && Date.now() - cached.ts < GOOGLE_CACHE_TTL_MS) {
    return cached.images
  }

  const hl = queryCjk ? 'zh-tw' : 'en'
  const gl = queryCjk ? 'hk' : 'us'
  const rawItems: { thumb?: string; full?: string; title?: string; link?: string }[] = []

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 7000)
  try {
    if (cfg.provider === 'serpapi') {
      const url =
        `https://serpapi.com/search.json?engine=google_images` +
        `&q=${encodeURIComponent(query)}&hl=${hl}&gl=${gl}&safe=active` +
        `&api_key=${encodeURIComponent(cfg.key)}`
      const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
      if (res.ok) {
        const data = (await res.json()) as any
        const list = Array.isArray(data?.images_results) ? data.images_results : []
        for (const item of list.slice(0, 12)) {
          rawItems.push({
            thumb: typeof item?.thumbnail === 'string' ? item.thumbnail : undefined,
            full: typeof item?.original === 'string' ? item.original : undefined,
            title: typeof item?.title === 'string' ? item.title : query,
            link: typeof item?.link === 'string' ? item.link : undefined,
          })
        }
      }
    } else {
      const res = await fetch('https://google.serper.dev/images', {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          'X-API-KEY': cfg.key,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ q: query, num: 10, hl, gl }),
      })
      if (res.ok) {
        const data = (await res.json()) as any
        const list = Array.isArray(data?.images) ? data.images : []
        for (const item of list.slice(0, 12)) {
          rawItems.push({
            thumb: typeof item?.thumbnailUrl === 'string' ? item.thumbnailUrl : undefined,
            full: typeof item?.imageUrl === 'string' ? item.imageUrl : undefined,
            title: typeof item?.title === 'string' ? item.title : query,
            link: typeof item?.link === 'string' ? item.link : undefined,
          })
        }
      }
    }
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }

  const seen = new Set<string>()
  const out: RefImage[] = []
  for (const item of rawItems) {
    if (out.length >= MAX_IMAGES) break
    const thumbUrl = item.thumb && /^https?:\/\//i.test(item.thumb) ? item.thumb : undefined
    const fullCand = item.full && /^https?:\/\//i.test(item.full) && !BLOCKED_EXT_RE.test(item.full.split('?')[0]) ? item.full : undefined
    const resolvedThumb = thumbUrl || fullCand
    if (!resolvedThumb) continue
    const dedupKey = (fullCand || resolvedThumb).split('?')[0].toLowerCase()
    if (seen.has(dedupKey)) continue
    seen.add(dedupKey)
    out.push({
      thumbUrl: resolvedThumb,
      fullUrl: fullCand || resolvedThumb,
      title: item.title?.trim() || query,
      source: 'google',
      pageUrl: item.link && /^https?:\/\//i.test(item.link)
        ? item.link
        : `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(query)}`,
    })
  }

  if (out.length > 0) {
    if (googleCache.size >= GOOGLE_CACHE_MAX) {
      const oldest = googleCache.keys().next().value
      if (oldest) googleCache.delete(oldest)
    }
    googleCache.set(cacheKey, { ts: Date.now(), images: out })
  }
  return out
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const query = searchParams.get('q')?.trim() || ''
  if (!query) return Response.json({ error: 'no query' }, { status: 400 })

  const googleCfg = getGoogleProvider()
  const googleAvailable = Boolean(googleCfg)
  const forceGoogle = searchParams.get('google') === '1'
  const queryCjk = isCJK(query)
  const cacheHeader = googleAvailable
    ? 'public, s-maxage=86400, stale-while-revalidate=604800'
    : 'public, s-maxage=300, stale-while-revalidate=3600'

  // 用戶手動按需點「Google 補圖 / 換 Google 圖」：直接攞頭 4 張
  if (forceGoogle) {
    const gImgs = googleCfg ? await searchGoogleImages(query, queryCjk, googleCfg) : []
    return Response.json(
      {
        title: query,
        extract: null,
        imageUrl: gImgs[0]?.thumbUrl ?? null,
        lang: queryCjk ? 'zh' : 'en',
        pageUrl: null,
        images: gImgs,
        source: gImgs.length > 0 ? 'google' : 'none',
        googleAvailable,
      },
      { headers: { 'Cache-Control': cacheHeader } }
    )
  }

  const seen = new Set<string>()
  const images: RefImage[] = []
  const pushImage = (img: RefImage | null | undefined) => {
    if (!img || images.length >= MAX_IMAGES) return
    const key = normalizeFileKey(img.fullUrl || img.thumbUrl)
    if (seen.has(key)) return
    seen.add(key)
    images.push(img)
  }

  let primary: WikiPageHit | null = null
  const isSpecificQuery = queryCjk ? normKey(query).length >= 3 : normKey(query).length >= 6

  if (queryCjk) {
    const directZh = await fetchWikiDirect('zh', query)
    const validDirect =
      directZh && !directZh.isDisambig && !directZh.isSectionRedirect && !isMetaTitle(directZh.title)
        ? directZh
        : null

    if (validDirect) {
      primary = validDirect
    } else {
      const titleHits = await searchWikiByTitle('zh', query, 5)
      primary = titleHits.find(h => h.image) ?? titleHits[0] ?? null
    }

    if (primary) {
      pushImage(primary.image)
      const enDirect = primary.enTitle ? await fetchWikiDirect('en', primary.enTitle) : null
      if (enDirect && !enDirect.isDisambig && !isMetaTitle(enDirect.title)) {
        pushImage(enDirect.image)
      }
      // 只有維基本身已經有實景主圖，或者係較具體嘅長詞（>=3 漢字），先去 Commons 補圖
      if (images.length < MAX_IMAGES && (images.length > 0 || isSpecificQuery)) {
        const commonsTerm = primary.enTitle || primary.title
        const commons = await searchCommonsStrict(commonsTerm, 8)
        for (const c of commons) pushImage(c)
      }
    }
  } else {
    const directEn = await fetchWikiDirect('en', query)
    const validDirect =
      directEn && !directEn.isDisambig && !directEn.isSectionRedirect && !isMetaTitle(directEn.title)
        ? directEn
        : null

    if (validDirect) {
      primary = validDirect
    } else {
      const titleHits = await searchWikiByTitle('en', query, 5)
      primary = titleHits.find(h => h.image) ?? titleHits[0] ?? null
    }

    if (primary) {
      pushImage(primary.image)
      if (images.length < MAX_IMAGES && (images.length > 0 || isSpecificQuery)) {
        const commons = await searchCommonsStrict(primary.title, 8)
        for (const c of commons) pushImage(c)
      }
    }
  }

  let source: 'wiki' | 'google' | 'none' = images.length > 0 ? 'wiki' : 'none'

  // 策略 1（維基優先＋Google 補底）：只有確認係真實百科詞條但維基／Commons 冇圖時先自動補查，
  // 抽象動詞／虛詞唔會自動扣 quota（用戶仍可在彈窗內手動一撳「Google 補圖」）
  if (images.length === 0 && primary && googleCfg) {
    const gImgs = await searchGoogleImages(primary.title || query, queryCjk, googleCfg)
    for (const g of gImgs) pushImage(g)
    if (images.length > 0) source = 'google'
  }

  return Response.json(
    {
      title: primary?.title ?? query,
      extract: primary?.extract ?? null,
      imageUrl: images[0]?.thumbUrl ?? null,
      lang: primary?.lang ?? (queryCjk ? 'zh' : 'en'),
      pageUrl: primary?.pageUrl ?? null,
      images,
      source,
      googleAvailable,
    },
    {
      headers: {
        'Cache-Control': cacheHeader,
      },
    }
  )
}
