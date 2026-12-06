// 【Spirit World 精神書房 & 藏書印章 & 打怪掉寶】
// 把閱讀賺返嚟嘅 XP / 擊殺轉化為「靈氣」，用於解鎖個人書房擺設與稀有藏書印章；
// 打贏怪物時仲會觸發不可預測嘅掉寶（稀有印章 / 靈感回響 / 靈氣寶箱）。

import { gamifyStorage } from './gamify'
import { reviewStorage, completionStorage } from './storage'

const STORAGE_KEY = 'msw-spirit-world'

export interface SealDef {
  id: string
  text: string
  name: string
  desc: string
  cost: number
  color: string
  shape: 'square' | 'round' | 'oval'
}

export interface StudyItemDef {
  id: string
  name: string
  emoji: string
  desc: string
  cost: number
}

export const SEALS: SealDef[] = [
  { id: 'default',   text: '閱畢',   name: '朱紅方印', desc: '初始藏書印章',           cost: 0,   color: '#B44C3A', shape: 'square' },
  { id: 'qingfeng',  text: '清風',   name: '清風印',   desc: '開卷如沐清風',           cost: 30,  color: '#2F6F5E', shape: 'round'  },
  { id: 'kaijuan',   text: '開卷',   name: '開卷印',   desc: '手不釋卷，日日有得',     cost: 40,  color: '#B44C3A', shape: 'square' },
  { id: 'jingguan',  text: '靜觀',   name: '靜觀印',   desc: '萬物靜觀皆自得',         cost: 50,  color: '#3B527A', shape: 'oval'   },
  { id: 'moxiang',   text: '墨香',   name: '墨香印',   desc: '紙短情長，墨韻猶存',     cost: 65,  color: '#8C4A27', shape: 'square' },
  { id: 'xingye',    text: '星夜',   name: '星夜讀',   desc: '夜深燈暖，獨與古人語',   cost: 80,  color: '#4B3E72', shape: 'round'  },
  { id: 'powanjuan', text: '破萬卷', name: '破萬卷',   desc: '讀書破萬卷，下筆如有神', cost: 100, color: '#A33327', shape: 'square' },
  { id: 'spirit',    text: '靈境',   name: '精神世界', desc: 'Spirit World 典藏印',    cost: 120, color: '#9A6B26', shape: 'oval'   },
]

export const STUDY_ITEMS: StudyItemDef[] = [
  { id: 'lamp',         name: '黃銅檯燈',   emoji: '🪔', desc: '書桌一盞暖光，照亮紙頁',     cost: 35 },
  { id: 'plant',        name: '窗台龜背竹', emoji: '🪴', desc: '一抹綠意，陪你靜心閱讀',     cost: 45 },
  { id: 'tea',          name: '手沖熱茶',   emoji: '🍵', desc: '嫋嫋茶香，慢讀最啱',         cost: 55 },
  { id: 'books',        name: '精裝書塔',   emoji: '📚', desc: '疊起嘅每一本都係走過嘅路',   cost: 65 },
  { id: 'cat',          name: '陪讀橘貓',   emoji: '🐈', desc: '蜷喺桌角呼嚕陪你睇書',       cost: 80 },
  { id: 'window_night', name: '星夜窗景',   emoji: '🌙', desc: '切換窗外為靜謐星空月色',     cost: 90 },
]

export interface SpiritWorldState {
  bonusAura: number        // 打怪掉寶 / 完書額外獲得嘅靈氣
  spentAura: number        // 已花費嘅靈氣
  unlockedItems: string[]  // 已解鎖嘅書房擺設 ID
  hiddenItems: string[]    // 已解鎖但暫時收起嘅擺設 ID
  unlockedSeals: string[]  // 已解鎖嘅藏書印章 ID
  activeSeal: string       // 當前裝備嘅藏書印章 ID
}

const DEFAULT_STATE: SpiritWorldState = {
  bonusAura: 0,
  spentAura: 0,
  unlockedItems: [],
  hiddenItems: [],
  unlockedSeals: ['default'],
  activeSeal: 'default',
}

export interface MonsterLootResult {
  auraGained: number
  droppedSeal?: SealDef
  echoQuote?: { text: string; source: string }
  bonusChest?: number
}

function notifyChange() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('msw-local-change'))
    window.dispatchEvent(new Event('msw-spirit-change'))
  }
}

export const spiritWorldStorage = {
  get(): SpiritWorldState {
    if (typeof window === 'undefined') return DEFAULT_STATE
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return { ...DEFAULT_STATE }
      const parsed = JSON.parse(raw) as Partial<SpiritWorldState>
      const unlockedSeals = Array.from(new Set(['default', ...(parsed.unlockedSeals || [])]))
      return {
        bonusAura: Number(parsed.bonusAura || 0),
        spentAura: Number(parsed.spentAura || 0),
        unlockedItems: Array.from(new Set(parsed.unlockedItems || [])),
        hiddenItems: Array.from(new Set(parsed.hiddenItems || [])),
        unlockedSeals,
        activeSeal: parsed.activeSeal && unlockedSeals.includes(parsed.activeSeal) ? parsed.activeSeal : 'default',
      }
    } catch {
      return { ...DEFAULT_STATE }
    }
  },

  save(state: SpiritWorldState): void {
    if (typeof window === 'undefined') return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
      notifyChange()
    } catch (e) {
      console.error('[spiritWorldStorage] save failed:', e)
    }
  },

  // 計算可用靈氣：歷史 XP ÷ 5 + 完書數 × 25 + 掉寶 bonusAura − spentAura
  getAura(): number {
    const st = spiritWorldStorage.get()
    const xpAura = Math.floor((gamifyStorage.get().xp || 0) / 5)
    const bookAura = completionStorage.getAll().length * 25
    return Math.max(0, xpAura + bookAura + st.bonusAura - st.spentAura)
  },

  getActiveSeal(): SealDef {
    const st = spiritWorldStorage.get()
    return SEALS.find(s => s.id === st.activeSeal) || SEALS[0]
  },

  unlockItem(itemId: string): boolean {
    const item = STUDY_ITEMS.find(i => i.id === itemId)
    if (!item) return false
    const st = spiritWorldStorage.get()
    if (st.unlockedItems.includes(itemId)) return true
    if (spiritWorldStorage.getAura() < item.cost) return false
    st.spentAura += item.cost
    st.unlockedItems.push(itemId)
    st.hiddenItems = st.hiddenItems.filter(id => id !== itemId)
    spiritWorldStorage.save(st)
    return true
  },

  toggleItemVisibility(itemId: string): void {
    const st = spiritWorldStorage.get()
    if (!st.unlockedItems.includes(itemId)) return
    if (st.hiddenItems.includes(itemId)) {
      st.hiddenItems = st.hiddenItems.filter(id => id !== itemId)
    } else {
      st.hiddenItems.push(itemId)
    }
    spiritWorldStorage.save(st)
  },

  unlockSeal(sealId: string): boolean {
    const seal = SEALS.find(s => s.id === sealId)
    if (!seal) return false
    const st = spiritWorldStorage.get()
    if (st.unlockedSeals.includes(sealId)) {
      st.activeSeal = sealId
      spiritWorldStorage.save(st)
      return true
    }
    if (spiritWorldStorage.getAura() < seal.cost) return false
    st.spentAura += seal.cost
    st.unlockedSeals.push(sealId)
    st.activeSeal = sealId
    spiritWorldStorage.save(st)
    return true
  },

  equipSeal(sealId: string): void {
    const st = spiritWorldStorage.get()
    if (!st.unlockedSeals.includes(sealId)) return
    st.activeSeal = sealId
    spiritWorldStorage.save(st)
  },

  // 🎁 打贏怪物掉寶：固定送靈氣 + 機率掉落未解鎖藏書印章 / 靈感回響（從自己筆記抽金句）/ 靈氣寶箱
  rollMonsterLoot(monsterId: string): MonsterLootResult {
    const baseByMonster: Record<string, number> = { slime: 8, goblin: 14, dragon: 22, demon: 35 }
    const baseAura = baseByMonster[monsterId] ?? 12
    const st = spiritWorldStorage.get()
    st.bonusAura += baseAura

    const lockedSeals = SEALS.filter(s => !st.unlockedSeals.includes(s.id))
    const roll = Math.random()

    // 45% 機率掉落一枚未解鎖藏書印章（若有）
    if (lockedSeals.length > 0 && roll < 0.45) {
      const dropped = lockedSeals[Math.floor(Math.random() * lockedSeals.length)]
      st.unlockedSeals.push(dropped.id)
      spiritWorldStorage.save(st)
      return { auraGained: baseAura, droppedSeal: dropped }
    }

    // 否則：若有筆記，65% 抽出「靈感回響」；其餘掉落「靈氣寶箱」
    const notes = reviewStorage.getAll()
    if (notes.length > 0 && roll < 0.82) {
      const picked = notes[Math.floor(Math.random() * notes.length)]
      spiritWorldStorage.save(st)
      return {
        auraGained: baseAura,
        echoQuote: {
          text: picked.text.length > 90 ? picked.text.slice(0, 90) + '…' : picked.text,
          source: picked.source || '我的筆記',
        },
      }
    }

    // 額外靈氣寶箱
    const bonusChest = 15 + Math.floor(Math.random() * 16) // +15 ~ +30
    st.bonusAura += bonusChest
    spiritWorldStorage.save(st)
    return { auraGained: baseAura + bonusChest, bonusChest }
  },

  // 雲端同步合併（解鎖項目取聯集，靈氣取較大值）
  merge(remote: Partial<SpiritWorldState> | null | undefined): boolean {
    if (!remote || typeof remote !== 'object') return false
    const local = spiritWorldStorage.get()
    let changed = false

    const nextBonus = Math.max(local.bonusAura, Number(remote.bonusAura || 0))
    const nextSpent = Math.max(local.spentAura, Number(remote.spentAura || 0))
    const nextItems = Array.from(new Set([...local.unlockedItems, ...(remote.unlockedItems || [])]))
    const nextSeals = Array.from(new Set(['default', ...local.unlockedSeals, ...(remote.unlockedSeals || [])]))

    if (
      nextBonus !== local.bonusAura ||
      nextSpent !== local.spentAura ||
      nextItems.length !== local.unlockedItems.length ||
      nextSeals.length !== local.unlockedSeals.length
    ) {
      changed = true
      spiritWorldStorage.save({
        ...local,
        bonusAura: nextBonus,
        spentAura: nextSpent,
        unlockedItems: nextItems,
        unlockedSeals: nextSeals,
      })
    }
    return changed
  },
}
