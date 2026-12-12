// 【參考圖片搜尋 API】
// 接收選取的詞語，整合中文 Wikipedia（自動轉 zh-hk 標題與摘要）、跨語言英文 Wikipedia 及 Wikimedia Commons，
// 過濾掉圖示／旗幟／消歧義等雜圖，回傳最多 4 張去重後的參考圖片（同時保留舊版 imageUrl 欄位向下相容）。

interface RefImage {
  thumbUrl: string
  fullUrl: string
  title: string
  source: 'zh-wiki' | 'en-wiki' | 'commons'
  pageUrl: string
}

interface WikiPageHit {
  index?: number
  title: string
  extract: string | null
  pageUrl: string
  lang: 'zh' | 'en'
  enTitle: string | null
  isDisambig: boolean
  image: RefImage | null
}

const USER_AGENT = 'SpiritWorldReader/1.0 (https://myspiritworld.vercel.app/)'
const MAX_IMAGES = 4

const BLOCKED_EXT_RE = /\.(svg|pdf|djvu|tif|tiff|ogg|ogv|webm|gif|mid|flac|wav|mp3)(\.(png|jpe?g|webp))?$/i
const BLOCKED_NAME_RE = /(disambig|ambox|commons-logo|wikipedia-logo|wiktionary|wikisource|wikiquote|wikibooks|wiki_letter|question_book|edit-clear|nuvola_|crystal_clear|flag_of_|coat_of_arms|blank_map|locator_map|location_map|red_pog|blue_pog|symbol_|_icon|icon_|stub|padlock|loudspeaker|speaker_icon|folder_hexagonal|text_document|merge-arrows|split-arrows|increase2|decrease2|steady2)/i
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp'])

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
    // Wikimedia thumb URL: /thumb/a/ab/Foo.jpg/720px-Foo.jpg → 取原檔名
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
  const key = normalizeFileKey(title || url)
  if (BLOCKED_EXT_RE.test(key) || BLOCKED_EXT_RE.test(url.split('?')[0])) return false
  if (BLOCKED_NAME_RE.test(key)) return false
  if (mime && !ALLOWED_MIME.has(mime.toLowerCase())) return false
  if (typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0) {
    if (width < 180 || height < 120) return false
    const ratio = width / height
    if (ratio < 0.35 || ratio > 3.2) return false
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
function parseWikiPage(raw: any, lang: 'zh' | 'en'): WikiPageHit | null {
  if (!raw || raw.missing || !raw.title) return null
  const title = String(raw.title)
  const pageUrl = typeof raw.fullurl === 'string'
    ? raw.fullurl
    : `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title)}`
  const thumb = raw.thumbnail as { source?: string; width?: number; height?: number } | undefined
  const orig = raw.original as { source?: string; width?: number; height?: number } | undefined
  const isDisambig = raw.pageprops?.disambiguation !== undefined

  let image: RefImage | null = null
  if (
    thumb?.source &&
    isUsableImage({
      url: orig?.source || thumb.source,
      width: orig?.width ?? thumb.width,
      height: orig?.height ?? thumb.height,
    })
  ) {
    // 避免手機一次載入過巨嘅博物館原圖（>2200px 直接用 720px 高清縮圖）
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
    extract: trimExtract(raw.extract),
    pageUrl,
    lang,
    enTitle,
    isDisambig,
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
  const pages = (data?.query as any)?.pages
  if (!Array.isArray(pages) || pages.length === 0) return null
  return parseWikiPage(pages[0], lang)
}

async function searchWikiPages(lang: 'zh' | 'en', query: string, limit = 5): Promise<WikiPageHit[]> {
  const extraProps = lang === 'zh' ? '|langlinks' : ''
  const extraParams = lang === 'zh' ? '&lllang=en&variant=zh-hk' : ''
  const url =
    `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2` +
    `&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${limit}` +
    `&prop=pageimages|extracts|pageprops|info${extraProps}` +
    `&piprop=thumbnail|original&pithumbsize=720&exintro=1&explaintext=1&exchars=160&inprop=url${extraParams}`
  const data = await fetchJson(url)
  const pages = (data?.query as any)?.pages
  if (!Array.isArray(pages)) return []
  return pages
    .map((p: any) => parseWikiPage(p, lang))
    .filter((p: WikiPageHit | null): p is WikiPageHit => p !== null)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
}

async function searchCommonsImages(query: string, limit = 6): Promise<RefImage[]> {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2` +
    `&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${limit}` +
    `&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=720`
  const data = await fetchJson(url)
  const pages = (data?.query as any)?.pages
  if (!Array.isArray(pages)) return []

  const sorted = [...pages].sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0))
  const out: RefImage[] = []
  for (const p of sorted) {
    const info = Array.isArray(p.imageinfo) ? p.imageinfo[0] : null
    if (!info) continue
    const thumbUrl: string | undefined = info.thumburl || info.url
    const origUrl: string | undefined = info.url
    if (
      !isUsableImage({
        url: origUrl || thumbUrl,
        title: p.title,
        mime: info.mime,
        width: info.width,
        height: info.height,
      })
    ) {
      continue
    }
    const cleanTitle = String(p.title || query)
      .replace(/^File:/i, '')
      .replace(/\.[^.]+$/, '')
      .replace(/_/g, ' ')
      .trim()
    const useOrig = origUrl && (!info.width || info.width <= 2200)
    out.push({
      thumbUrl: thumbUrl!,
      fullUrl: useOrig ? origUrl! : thumbUrl!,
      title: cleanTitle || query,
      source: 'commons',
      pageUrl: info.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(String(p.title || ''))}`,
    })
  }
  return out
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function isCJK(text: string): boolean {
  return /[\u3400-\u9fff]/.test(text)
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const query = searchParams.get('q')?.trim() || ''
  if (!query) return Response.json({ error: 'no query' }, { status: 400 })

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

  if (isCJK(query)) {
    const [directZh, zhHits] = await Promise.all([
      fetchWikiDirect('zh', query),
      searchWikiPages('zh', query, 5),
    ])

    const validDirect = directZh && !directZh.isDisambig ? directZh : null
    const bestZhHit = zhHits.find(h => !h.isDisambig && h.image) ?? zhHits.find(h => !h.isDisambig) ?? null
    primary = validDirect ?? bestZhHit ?? directZh

    if (validDirect) {
      pushImage(validDirect.image)
      const commonsQuery = validDirect.enTitle || query
      const [enDirect, commons] = await Promise.all([
        validDirect.enTitle ? fetchWikiDirect('en', validDirect.enTitle) : Promise.resolve(null),
        searchCommonsImages(commonsQuery, 6),
      ])
      pushImage(enDirect?.image)
      for (const c of commons) pushImage(c)
      // 若直查與 Commons 均未補夠，再用中文搜尋裡有圖的條目保底
      if (images.length === 0) {
        for (const h of zhHits) {
          if (!h.isDisambig) pushImage(h.image)
        }
      }
    } else {
      for (const h of zhHits) {
        if (!h.isDisambig) pushImage(h.image)
      }
      const enTitle = bestZhHit?.enTitle
      if (images.length < MAX_IMAGES) {
        const [enDirect, commons] = await Promise.all([
          enTitle ? fetchWikiDirect('en', enTitle) : Promise.resolve(null),
          searchCommonsImages(enTitle || query, 6),
        ])
        pushImage(enDirect?.image)
        for (const c of commons) pushImage(c)
      }
      if (!primary && images.length === 0) {
        const enHits = await searchWikiPages('en', query, 3)
        primary = enHits.find(h => !h.isDisambig) ?? null
        for (const h of enHits) pushImage(h.image)
      }
    }
  } else {
    const [directEn, enHits] = await Promise.all([
      fetchWikiDirect('en', query),
      searchWikiPages('en', query, 5),
    ])

    const validDirect = directEn && !directEn.isDisambig ? directEn : null
    primary = validDirect ?? enHits.find(h => !h.isDisambig && h.image) ?? enHits.find(h => !h.isDisambig) ?? directEn

    if (validDirect) {
      pushImage(validDirect.image)
      const commons = await searchCommonsImages(validDirect.title, 6)
      for (const c of commons) pushImage(c)
      if (images.length === 0) {
        for (const h of enHits) {
          if (!h.isDisambig) pushImage(h.image)
        }
      }
    } else {
      for (const h of enHits) {
        if (!h.isDisambig) pushImage(h.image)
      }
      if (images.length < MAX_IMAGES) {
        const commons = await searchCommonsImages(query, 6)
        for (const c of commons) pushImage(c)
      }
    }
  }

  return Response.json(
    {
      title: primary?.title ?? query,
      extract: primary?.extract ?? null,
      imageUrl: images[0]?.thumbUrl ?? null,
      lang: primary?.lang ?? (isCJK(query) ? 'zh' : 'en'),
      pageUrl: primary?.pageUrl ?? null,
      images,
    },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
      },
    }
  )
}
