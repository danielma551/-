'use client'

// 【Spirit World 精神書房】
// 用閱讀同打怪賺返嚟嘅「靈氣」，一點一點佈置屬於自己嘅靜謐書房、收藏並裝備稀有藏書印章。

import { useEffect, useState } from 'react'
import {
  SEALS,
  STUDY_ITEMS,
  SpiritWorldState,
  spiritWorldStorage,
} from '../utils/spiritWorld'

interface Props {
  refreshKey?: number
}

export default function SpiritStudy({ refreshKey = 0 }: Props) {
  const [state, setState] = useState<SpiritWorldState>(() => spiritWorldStorage.get())
  const [aura, setAura] = useState<number>(() => spiritWorldStorage.getAura())
  const [tab, setTab] = useState<'items' | 'seals'>('items')
  const [toast, setToast] = useState('')

  const reload = () => {
    setState(spiritWorldStorage.get())
    setAura(spiritWorldStorage.getAura())
  }

  useEffect(() => {
    reload()
    const onChange = () => reload()
    window.addEventListener('msw-spirit-change', onChange)
    return () => window.removeEventListener('msw-spirit-change', onChange)
  }, [refreshKey])

  const flash = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(''), 2200)
  }

  const isVisible = (id: string) =>
    state.unlockedItems.includes(id) && !state.hiddenItems.includes(id)

  const nightMode = isVisible('window_night')

  const handleItemClick = (id: string, name: string, cost: number) => {
    if (state.unlockedItems.includes(id)) {
      spiritWorldStorage.toggleItemVisibility(id)
      reload()
      return
    }
    if (spiritWorldStorage.unlockItem(id)) {
      reload()
      flash(`✨ 已解鎖「${name}」，擺入書房！`)
    } else {
      flash(`仲差 ${cost - aura} 靈氣，去讀書打怪賺靈氣啦`)
    }
  }

  const handleSealClick = (id: string, name: string, cost: number) => {
    if (state.unlockedSeals.includes(id)) {
      spiritWorldStorage.equipSeal(id)
      reload()
      flash(`印章已切換為「${name}」`)
      return
    }
    if (spiritWorldStorage.unlockSeal(id)) {
      reload()
      flash(`🎉 解鎖並裝備「${name}」！`)
    } else {
      flash(`仲差 ${cost - aura} 靈氣，打怪亦有機會免費掉落`)
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-gray-100 p-5 sm:p-6 shadow-sm">
      {/* 標題列 + 靈氣餘額 */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <div className="w-1.5 h-5 rounded-full" style={{ background: '#9A6B26' }} />
          <h2 className="text-base font-bold" style={{ color: '#2E2A26' }}>精神書房</h2>
          <span className="text-[11px] tracking-widest uppercase" style={{ color: '#A39886' }}>
            Spirit Study
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold tabular-nums"
            style={{ background: '#FEF3C7', color: '#92400E', border: '1px solid rgba(180,83,9,0.2)' }}
            title="透過閱讀 XP、完書與打怪掉寶累積，用於解鎖書房擺設與藏書印章"
          >
            <span>✦</span>
            <span>{aura} 靈氣</span>
          </span>
        </div>
      </div>

      {/* 互動插畫書房場景（SVG，隨解鎖物件實時演變） */}
      <div
        className="relative w-full rounded-2xl overflow-hidden mb-4 border"
        style={{
          borderColor: nightMode ? 'rgba(99,102,241,0.25)' : '#EAE0CE',
          background: nightMode
            ? 'linear-gradient(180deg, #1E2235 0%, #262A40 64%, #352B23 64%, #2B221B 100%)'
            : 'linear-gradient(180deg, #FBF6EC 0%, #F4EBDA 64%, #E3D1B4 64%, #D4BC96 100%)',
          transition: 'background 450ms ease',
        }}
      >
        <svg viewBox="0 0 640 210" className="w-full h-auto block" role="img" aria-label="你的精神書房">
          {/* 窗框與窗外景致 */}
          <g transform="translate(210, 18)">
            <rect
              x="0" y="0" width="220" height="106" rx="10"
              fill={nightMode ? '#14192D' : '#DCEEFB'}
              stroke={nightMode ? '#4A5173' : '#C8B494'}
              strokeWidth="5"
            />
            {nightMode ? (
              <>
                {/* 星空與弦月 */}
                <circle cx="174" cy="28" r="13" fill="#FDE68A" />
                <circle cx="180" cy="24" r="11" fill="#14192D" />
                <circle cx="38" cy="24" r="1.8" fill="#FEF3C7" opacity="0.9" />
                <circle cx="78" cy="40" r="1.4" fill="#FEF3C7" opacity="0.7" />
                <circle cx="122" cy="20" r="2" fill="#FDE68A" opacity="0.85" />
                <circle cx="145" cy="54" r="1.3" fill="#E0E7FF" opacity="0.75" />
                <circle cx="52" cy="68" r="1.2" fill="#E0E7FF" opacity="0.6" />
                {/* 遠山剪影 */}
                <path d="M2,104 L2,82 Q55,58 112,80 T218,74 L218,104 Z" fill="#1E2642" />
              </>
            ) : (
              <>
                {/* 暖陽與軟雲 */}
                <circle cx="175" cy="30" r="14" fill="#FCD34D" opacity="0.9" />
                <ellipse cx="64" cy="34" rx="22" ry="9" fill="#FFFFFF" opacity="0.85" />
                <ellipse cx="82" cy="36" rx="16" ry="7" fill="#FFFFFF" opacity="0.85" />
                <ellipse cx="142" cy="50" rx="18" ry="7" fill="#FFFFFF" opacity="0.65" />
                {/* 遠山暖綠 */}
                <path d="M2,104 L2,84 Q60,64 118,82 T218,76 L218,104 Z" fill="#B5CFAF" opacity="0.85" />
              </>
            )}
            {/* 窗格中線 */}
            <line x1="110" y1="0" x2="110" y2="106" stroke={nightMode ? '#4A5173' : '#C8B494'} strokeWidth="4" />
            <line x1="0" y1="58" x2="220" y2="58" stroke={nightMode ? '#4A5173' : '#C8B494'} strokeWidth="3" />
          </g>

          {/* 書桌面線條 */}
          <rect x="0" y="132" width="640" height="8" fill={nightMode ? '#4A3B2F' : '#C9AE84'} />

          {/* 預設：攤開嘅一本書（主角） */}
          <g transform="translate(262, 134)">
            <path d="M8,32 Q34,26 58,34 Q82,26 108,32 L114,52 Q82,45 58,53 Q34,45 2,52 Z" fill="#FDFBF7" stroke="#8C7A63" strokeWidth="1.8" />
            <line x1="58" y1="34" x2="58" y2="53" stroke="#B8A88E" strokeWidth="1.5" />
            <line x1="18" y1="39" x2="48" y2="41" stroke="#D5C8B0" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="16" y1="45" x2="46" y2="47" stroke="#D5C8B0" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="68" y1="41" x2="98" y2="39" stroke="#D5C8B0" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="70" y1="47" x2="96" y2="45" stroke="#D5C8B0" strokeWidth="1.5" strokeLinecap="round" />
          </g>

          {/* 🪔 黃銅檯燈 */}
          {isVisible('lamp') && (
            <g transform="translate(96, 66)">
              {/* 暖光暈 */}
              <polygon points="18,46 66,46 96,118 -10,118" fill={nightMode ? 'rgba(253,224,71,0.18)' : 'rgba(251,191,36,0.16)'} />
              <path d="M22,102 L42,102 L48,112 L16,112 Z" fill="#B4833E" />
              <path d="M32,102 L32,48 Q32,28 48,28" fill="none" stroke="#C5964C" strokeWidth="4" strokeLinecap="round" />
              <path d="M24,44 Q42,18 60,44 Z" fill="#D9A74A" stroke="#8F6323" strokeWidth="1.8" />
              <circle cx="42" cy="46" r="5" fill="#FEF08A" />
            </g>
          )}

          {/* 🪴 窗台龜背竹 */}
          {isVisible('plant') && (
            <g transform="translate(462, 62)">
              <path d="M24,62 Q8,38 22,22 Q36,36 32,62 Z" fill="#4D8B63" />
              <path d="M36,62 Q54,32 68,44 Q58,60 40,66 Z" fill="#3B7451" />
              <path d="M30,62 Q34,26 48,18 Q54,38 38,62 Z" fill="#5DA375" />
              <path d="M18,62 L52,62 L46,90 L24,90 Z" fill="#C97A5B" stroke="#9C563C" strokeWidth="1.6" />
              <rect x="15" y="58" width="40" height="7" rx="3" fill="#D68A6B" />
            </g>
          )}

          {/* 📚 精裝書塔 */}
          {isVisible('books') && (
            <g transform="translate(172, 130)">
              <rect x="0" y="34" width="66" height="14" rx="3" fill="#B44C3A" stroke="#7A2F22" strokeWidth="1.4" />
              <rect x="6" y="21" width="58" height="13" rx="3" fill="#3F6E5C" stroke="#25473B" strokeWidth="1.4" />
              <rect x="10" y="9" width="50" height="12" rx="3" fill="#D49A42" stroke="#8F6323" strokeWidth="1.4" />
              <line x1="12" y1="41" x2="54" y2="41" stroke="#F8E7D2" strokeWidth="1.5" opacity="0.65" />
            </g>
          )}

          {/* 🍵 手沖熱茶 */}
          {isVisible('tea') && (
            <g transform="translate(402, 136)">
              <path d="M12,8 Q16,2 12,-4" fill="none" stroke={nightMode ? '#CBD5E1' : '#A89C88'} strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
              <path d="M22,6 Q26,0 22,-6" fill="none" stroke={nightMode ? '#CBD5E1' : '#A89C88'} strokeWidth="1.6" strokeLinecap="round" opacity="0.55" />
              <rect x="6" y="14" width="24" height="22" rx="5" fill="#FDFBF7" stroke="#8C7A63" strokeWidth="1.6" />
              <path d="M30,18 Q38,18 38,25 Q38,31 30,31" fill="none" stroke="#8C7A63" strokeWidth="1.8" />
              <rect x="9" y="17" width="18" height="4" rx="2" fill="#B47A44" opacity="0.8" />
            </g>
          )}

          {/* 🐈 陪讀橘貓 */}
          {isVisible('cat') && (
            <g transform="translate(490, 144)">
              {/* 蜷睡身體 */}
              <ellipse cx="42" cy="24" rx="28" ry="16" fill="#E89B54" stroke="#9C5D27" strokeWidth="1.6" />
              {/* 貓頭與耳朵 */}
              <circle cx="24" cy="18" r="13" fill="#F0AA67" stroke="#9C5D27" strokeWidth="1.6" />
              <polygon points="14,10 17,1 23,8" fill="#E89B54" stroke="#9C5D27" strokeWidth="1.4" />
              <polygon points="26,8 32,1 34,11" fill="#E89B54" stroke="#9C5D27" strokeWidth="1.4" />
              {/* 瞇瞇眼 */}
              <path d="M18,19 Q21,21 24,19" fill="none" stroke="#5C3414" strokeWidth="1.5" strokeLinecap="round" />
              <path d="M27,19 Q30,21 33,19" fill="none" stroke="#5C3414" strokeWidth="1.5" strokeLinecap="round" />
              {/* 尾巴 */}
              <path d="M68,26 Q78,18 72,10" fill="none" stroke="#E89B54" strokeWidth="5" strokeLinecap="round" />
            </g>
          )}
        </svg>

        {/* 左下角書房小統計 */}
        <div
          className="absolute bottom-2.5 left-3 px-2.5 py-1 rounded-full text-[11px] font-medium backdrop-blur-sm"
          style={{
            background: nightMode ? 'rgba(20,25,45,0.72)' : 'rgba(253,251,247,0.82)',
            color: nightMode ? '#E2E8F0' : '#5C5449',
          }}
        >
          擺設 {state.unlockedItems.length}/{STUDY_ITEMS.length} · 印章 {state.unlockedSeals.length}/{SEALS.length}
        </div>
      </div>

      {/* 切換分頁：書房擺設 / 藏書印章 */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="inline-flex gap-1 p-1 rounded-full" style={{ background: '#F6EFE4' }}>
          <button
            type="button"
            onClick={() => setTab('items')}
            className="px-3 py-1 rounded-full text-xs font-semibold transition-colors"
            style={tab === 'items'
              ? { background: '#2E2A26', color: '#FFFDF8' }
              : { color: '#7A6E63' }}
          >
            書房擺設
          </button>
          <button
            type="button"
            onClick={() => setTab('seals')}
            className="px-3 py-1 rounded-full text-xs font-semibold transition-colors"
            style={tab === 'seals'
              ? { background: '#2E2A26', color: '#FFFDF8' }
              : { color: '#7A6E63' }}
          >
            藏書印章
          </button>
        </div>
        {toast && <span className="text-xs font-medium" style={{ color: '#B44C3A' }}>{toast}</span>}
      </div>

      {tab === 'items' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {STUDY_ITEMS.map(item => {
            const unlocked = state.unlockedItems.includes(item.id)
            const shown = isVisible(item.id)
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleItemClick(item.id, item.name, item.cost)}
                className="text-left p-3 rounded-xl border transition-all flex items-start gap-2.5"
                style={unlocked
                  ? {
                      background: shown ? '#FDF9F2' : '#FFFFFF',
                      borderColor: shown ? '#D8B98A' : '#E8E0CF',
                    }
                  : {
                      background: '#FAF8F4',
                      borderColor: '#ECE5D8',
                    }}
              >
                <span className="text-xl leading-none mt-0.5" style={{ opacity: unlocked ? 1 : 0.65 }}>{item.emoji}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold truncate" style={{ color: '#2E2A26' }}>{item.name}</span>
                    {unlocked ? (
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold shrink-0"
                        style={shown
                          ? { background: '#DCFCE7', color: '#166534' }
                          : { background: '#F3F4F6', color: '#6B7280' }}
                      >
                        {shown ? '擺放中' : '已收起'}
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold tabular-nums shrink-0" style={{ color: '#B45309' }}>
                        ✦ {item.cost}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] mt-0.5 line-clamp-1" style={{ color: '#8A7F6E' }}>{item.desc}</p>
                </div>
              </button>
            )
          })}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {SEALS.map(seal => {
            const unlocked = state.unlockedSeals.includes(seal.id)
            const equipped = state.activeSeal === seal.id
            return (
              <button
                key={seal.id}
                type="button"
                onClick={() => handleSealClick(seal.id, seal.name, seal.cost)}
                className="p-3 rounded-xl border text-center transition-all flex flex-col items-center gap-1.5"
                style={equipped
                  ? { background: '#FDF7F5', borderColor: seal.color }
                  : { background: unlocked ? '#FFFFFF' : '#FAF8F4', borderColor: '#EAE2D2' }}
              >
                <span
                  className="inline-flex items-center justify-center font-serif-editorial text-xs font-bold tracking-widest px-2 py-0.5 border-2"
                  style={{
                    color: unlocked ? seal.color : '#A89C88',
                    borderColor: unlocked ? seal.color : '#D5CCB9',
                    borderRadius: seal.shape === 'round' ? '999px' : seal.shape === 'oval' ? '12px' : '4px',
                  }}
                >
                  {seal.text}
                </span>
                <span className="text-xs font-bold" style={{ color: '#2E2A26' }}>{seal.name}</span>
                {equipped ? (
                  <span className="text-[10px] font-semibold" style={{ color: seal.color }}>✓ 使用中</span>
                ) : unlocked ? (
                  <span className="text-[10px]" style={{ color: '#7A6E63' }}>撳一下裝備</span>
                ) : (
                  <span className="text-[10px] font-bold tabular-nums" style={{ color: '#B45309' }}>✦ {seal.cost} 解鎖</span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
