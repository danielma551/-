'use client'

import { useEffect, useState, Fragment } from 'react'
import Link from 'next/link'
import { ArrowLeft, Download, ExternalLink, BookOpen } from 'lucide-react'
import { loadDailyManifest, loadDailyArticle, DailyReadingMeta, DailyReadingArticle, readingDate, readingDateAhead } from '../utils/dailyReading'

function Inline({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) =>
    part.startsWith('**') ? <strong key={index} className="font-semibold text-stone-900">{part.slice(2, -2)}</strong> :
    part.startsWith('`') ? <span key={index} className="font-medium text-teal-800">{part.slice(1, -1)}</span> : <Fragment key={index}>{part}</Fragment>)}</>
}
function Paragraphs({ text }: { text: string }) {
  return <div className="space-y-4">{text.split(/\n\s*\n/).map((paragraph, index) =>
    <p key={index} className="whitespace-pre-wrap break-words"><Inline text={paragraph} /></p>)}</div>
}
export default function DailyReadingPage() {
  const [entries, setEntries] = useState<DailyReadingMeta[]>([])
  const [date, setDate] = useState('')
  const [article, setArticle] = useState<DailyReadingArticle | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    loadDailyManifest(controller.signal).then(manifest => {
      const available = manifest.articles.filter(item => item.date <= readingDateAhead(1))
      setEntries(available)
      const requested = new URLSearchParams(window.location.search).get('date')
      setDate(available.find(item => item.date === requested)?.date || available[0]?.date || '')
      if (!available.length) setLoading(false)
    }).catch(reason => {
      if (controller.signal.aborted) return
      setError(reason instanceof Error ? reason.message : '讀取失敗')
      setLoading(false)
    })
    return () => controller.abort()
  }, [retry])
  useEffect(() => {
    const meta = entries.find(item => item.date === date)
    if (!meta) return
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setArticle(null)
    loadDailyArticle(meta, controller.signal).then(value => {
      setArticle(value)
      setLoading(false)
    }).catch(reason => {
      if (controller.signal.aborted) return
      setError(reason instanceof Error ? reason.message : '讀取失敗')
      setLoading(false)
    })
    return () => controller.abort()
  }, [date, entries])
  const selectDate = (value: string) => {
    setDate(value)
    window.history.replaceState(null, '', `/daily-reading?date=${value}`)
  }
  return <main className="min-h-screen bg-stone-50 text-stone-800">
    <div className="mx-auto max-w-6xl px-5 py-8 sm:px-10 sm:py-12">
      <header className="mb-9 border-b border-stone-200 pb-8">
        <Link href="/" className="mb-6 inline-flex items-center gap-2 text-sm text-stone-600 hover:text-teal-800"><ArrowLeft size={16} />返回書架</Link>
        <p className="mb-2 text-xs font-semibold tracking-widest text-teal-800">SPIRIT WORLD · DAILY READING</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">每日外刊・一齊慢慢讀</h1>
        <p className="mt-3 max-w-2xl text-sm leading-7 text-stone-600">保留英文原句，像老師坐喺旁邊，一句一句講清楚意思、用字同句式。唔使一次過記晒，讀明一點就係一點。</p>
      </header>
      <div className="grid gap-8 lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside>
          <h2 className="mb-3 text-sm font-semibold">陪讀日曆</h2>
          <nav aria-label="按日期選擇陪讀文章" className="flex gap-2 overflow-x-auto lg:flex-col">
            {entries.map(entry => <button key={entry.id} onClick={() => selectDate(entry.date)} aria-current={date === entry.date ? 'page' : undefined}
              className={`min-w-[190px] rounded-xl border p-4 text-left transition-colors ${date === entry.date ? 'border-teal-700 bg-teal-50 text-teal-900' : 'border-stone-200 bg-white hover:border-teal-500'}`}>
              <span className="block text-xs font-semibold">{entry.date}</span>
              <span className="mt-2 block text-sm leading-6">{entry.titleZh}</span>
              <span className="mt-2 block text-xs text-stone-600">{entry.source} · {entry.sentenceCount} 句{entry.verification === 'unverified' ? ' · 來源待核實' : ''}</span>
            </button>)}
          </nav>
        </aside>
        <div className="min-w-0" aria-live="polite" aria-busy={loading}>
          {loading && <p className="rounded-2xl border border-stone-200 bg-white p-8">正在打開陪讀文章……</p>}
          {error && <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-6"><p>{error}</p><button onClick={() => setRetry(value => value + 1)} className="mt-4 rounded-lg border border-amber-700 px-4 py-2">重新載入</button></div>}
          {!loading && !error && !entries.length && <p className="rounded-2xl bg-white p-8">暫時未有陪讀文章，更新後會喺呢度出現。</p>}
          {article && <article className="space-y-6">
            <div className="rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
              <p className="text-xs text-stone-500">陪讀日期 {article.date} · {article.sentenceCount} 句</p>
              <h2 className="mt-3 font-serif text-2xl leading-snug sm:text-3xl">{article.title}</h2>
              <p className="mt-3 text-sm leading-6 text-stone-600">{article.source} · 原文日期 {article.publishedDate}<br />{article.authors.join('、')}</p>
              <p className={`mt-5 rounded-xl border p-4 text-sm leading-7 ${article.verification === 'unverified' ? 'border-amber-200 bg-amber-50 text-amber-950' : 'border-stone-200 bg-stone-50 text-stone-700'}`}>{article.notice}</p>
              <div className="mt-5 flex flex-wrap gap-3 text-sm">
                <a href={article.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-stone-300 px-3 py-2 hover:bg-stone-50"><ExternalLink size={15} />原文頁</a>
                <a href={article.markdownPath} download className="inline-flex items-center gap-2 rounded-lg border border-stone-300 px-3 py-2 hover:bg-stone-50"><Download size={15} />下載 Markdown</a>
                <Link href={`/?daily=${article.date}`} className="inline-flex items-center gap-2 rounded-lg bg-teal-800 px-3 py-2 text-white hover:bg-teal-900"><BookOpen size={15} />逐句閱讀器</Link>
              </div>
            </div>
            {article.extras.filter(item => item.position === 'before').map((item, index) => <section key={`before-${index}`} className="rounded-2xl border border-stone-200 bg-white p-6 sm:p-8"><h3 className="mb-4 text-lg font-semibold">{item.heading}</h3><div className="text-base leading-8 text-stone-700"><Paragraphs text={item.text} /></div></section>)}
            {article.sections.map((section, index) => <section key={index} id={`sentence-${index + 1}`} className="rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
              <h3 className="mb-5 text-sm font-semibold text-teal-800">{section.heading}</h3>
              <blockquote lang="en" className="mb-6 border-l-2 border-teal-600 pl-5 font-serif text-xl leading-9 text-stone-900">{section.en}</blockquote>
              <div className="text-base leading-8 text-stone-700"><Paragraphs text={section.explanation} /></div>
            </section>)}
            {article.extras.filter(item => item.position === 'after').map((item, index) => <section key={`after-${index}`} className="rounded-2xl border border-stone-200 bg-white p-6 sm:p-8"><h3 className="mb-4 text-lg font-semibold">{item.heading}</h3><div className="text-base leading-8 text-stone-700"><Paragraphs text={item.text} /></div></section>)}
          </article>}
        </div>
      </div>
    </div>
  </main>
}
