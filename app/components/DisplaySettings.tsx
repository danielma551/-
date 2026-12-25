// 【顯示設定面板】
// 這個文件負責：頁面上的「顯示」設定彈出框。
// 可以調整的東西：
//   - 字體大小（拉桿調大調小）
//   - 背景和文字顏色（8 種預設主題 + 自己選色）
//   - 進度條顏色
//   - 震動強度（拉到 0 就關閉，拉大震動越明顯，拉了即時生效）
// 所有設定都會自動記住，下次打開還是一樣。

'use client'

import { useState, useEffect } from 'react'
import { Settings, X, Check } from 'lucide-react'

export type VibrationPattern = 'off' | 'crisp' | 'gentle' | 'standard' | 'strong' | 'double'

export const VIBRATION_PRESETS: Record<VibrationPattern, { label: string; pattern: number[] | 0; desc: string }> = {
  off:      { label: '關閉',  pattern: 0,             desc: '無震動' },
  crisp:    { label: '清脆',  pattern: [12],          desc: '12ms，類似按鍵感' },
  gentle:   { label: '輕柔',  pattern: [28],          desc: '28ms 輕拍' },
  standard: { label: '標準',  pattern: [60],          desc: '60ms 一般震動' },
  strong:   { label: '強烈',  pattern: [120],         desc: '120ms 重震' },
  double:   { label: '雙擊',  pattern: [12, 30, 12],  desc: '兩下短震，有節奏感' },
}

export interface DisplaySettings {
  fontSize: number
  backgroundColor: string
  textColor: string
  progressColor: string
  vibrationIntensity: number
  vibrationPattern: VibrationPattern
  lineHeight: number
  letterSpacing: number
  animationStyle: 'fade' | 'rise'
  animationSpeed: 'slow' | 'normal' | 'fast'
  columnWidth: 'narrow' | 'medium' | 'wide'
  leftHandMode: boolean
  cycleMin: number
  cycleMax: number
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

interface DisplaySettingsProps {
  settings: DisplaySettings
  onSave: (settings: DisplaySettings) => void
}

const PRESET_BACKGROUNDS = [
  { name: '白色', color: '#ffffff', textColor: '#1f2937' },
  { name: '米黃', color: '#fef3c7', textColor: '#1f2937' },
  { name: '淺綠', color: '#d1fae5', textColor: '#1f2937' },
  { name: '淺藍', color: '#dbeafe', textColor: '#1f2937' },
  { name: '淺灰', color: '#f3f4f6', textColor: '#1f2937' },
  { name: '深灰', color: '#374151', textColor: '#f9fafb' },
  { name: '黑色', color: '#1f2937', textColor: '#f9fafb' },
  { name: '護眼綠', color: '#c7edcc', textColor: '#1f2937' },
]

const CYCLE_PRESETS = [
  { label: '預設 13–30', min: 13, max: 30 },
  { label: '短 8–15', min: 8, max: 15 },
  { label: '固定 15', min: 15, max: 15 },
  { label: '固定 20', min: 20, max: 20 },
  { label: '長 25–50', min: 25, max: 50 },
]

const clampCycle = (n: number, fallback: number) =>
  Number.isFinite(n) ? Math.max(1, Math.min(500, Math.round(n))) : fallback

export default function DisplaySettings({ settings, onSave }: DisplaySettingsProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [editingSettings, setEditingSettings] = useState(settings)
  const [cycleMode, setCycleMode] = useState<'range' | 'fixed'>(
    (settings.cycleMin ?? 13) === (settings.cycleMax ?? 30) ? 'fixed' : 'range'
  )
  const [cycleMinText, setCycleMinText] = useState(String(settings.cycleMin ?? 13))
  const [cycleMaxText, setCycleMaxText] = useState(String(settings.cycleMax ?? 30))
  const [vibrateResult, setVibrateResult] = useState<'idle' | 'ok' | 'unsupported'>('idle')

  useEffect(() => {
    const min = clampCycle(settings.cycleMin ?? 13, 13)
    const max = Math.max(min, clampCycle(settings.cycleMax ?? 30, 30))
    setEditingSettings(settings)
    setCycleMode(min === max ? 'fixed' : 'range')
    setCycleMinText(String(min))
    setCycleMaxText(String(max))
  }, [settings])

  const resolveCycleRange = () => {
    const rawMin = clampCycle(parseInt(cycleMinText, 10), editingSettings.cycleMin ?? 13)
    const rawMax = cycleMode === 'fixed' ? rawMin : clampCycle(parseInt(cycleMaxText, 10), editingSettings.cycleMax ?? 30)
    return { cycleMin: Math.min(rawMin, rawMax), cycleMax: Math.max(rawMin, rawMax) }
  }

  const handleSave = () => {
    const { cycleMin, cycleMax } = resolveCycleRange()
    onSave({ ...editingSettings, cycleMin, cycleMax })
    setIsOpen(false)
  }

  const handleReset = () => {
    setEditingSettings(DEFAULT_DISPLAY_SETTINGS)
    setCycleMode('range')
    setCycleMinText(String(DEFAULT_DISPLAY_SETTINGS.cycleMin))
    setCycleMaxText(String(DEFAULT_DISPLAY_SETTINGS.cycleMax))
  }

  const handlePresetClick = (preset: typeof PRESET_BACKGROUNDS[0]) => {
    setEditingSettings(prev => ({
      ...prev,
      backgroundColor: preset.color,
      textColor: preset.textColor
    }))
  }

  return (
    <div className="relative">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center space-x-2 px-4 py-2 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
      >
        <Settings className="w-5 h-5 text-gray-600" />
        <span className="text-sm text-gray-700">顯示</span>
      </button>

      {isOpen && (
        <>
          <div 
            className="fixed inset-0 bg-black bg-opacity-50 z-40 flex items-center justify-center p-4"
            onClick={() => setIsOpen(false)}
          >
            <div
              className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto"
              style={{ animation: 'panel-in 200ms cubic-bezier(0.23, 1, 0.32, 1) both' }}
              data-modal-panel=""
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 border-b border-gray-200 sticky top-0 bg-white">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-3">
                    <div className="w-10 h-10 bg-indigo-100 rounded-full flex items-center justify-center">
                      <Settings className="w-5 h-5 text-indigo-600" />
                    </div>
                    <h3 className="text-xl font-bold text-gray-800">顯示設定</h3>
                  </div>
                  <button
                    onClick={() => setIsOpen(false)}
                    className="text-gray-400 hover:text-gray-600"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-6">
                {/* Font Size */}
                <div className="space-y-3">
                  <label className="block text-sm font-medium text-gray-700">
                    字體大小
                  </label>
                  <div className="flex items-center space-x-4">
                    <input
                      type="range"
                      min="16"
                      max="180"
                      step="2"
                      value={editingSettings.fontSize}
                      onChange={(e) => setEditingSettings(prev => ({
                        ...prev,
                        fontSize: parseInt(e.target.value)
                      }))}
                      className="flex-1 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-indigo-600"
                    />
                    <span className="text-lg font-semibold text-gray-800 w-16 text-right">
                      {editingSettings.fontSize}px
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>小</span>
                    <span>大</span>
                  </div>
                </div>

                {/* Line Height */}
                <div className="space-y-3">
                  <label className="block text-sm font-medium text-gray-700">行距</label>
                  <div className="flex items-center space-x-4">
                    <input
                      type="range"
                      min="1.2"
                      max="2.5"
                      step="0.05"
                      value={editingSettings.lineHeight ?? 1.8}
                      onChange={(e) => setEditingSettings(prev => ({
                        ...prev,
                        lineHeight: parseFloat(e.target.value)
                      }))}
                      className="flex-1 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-indigo-600"
                    />
                    <span className="text-sm font-semibold text-gray-800 w-10 text-right">
                      {(editingSettings.lineHeight ?? 1.8).toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>緊湊</span>
                    <span>寬鬆</span>
                  </div>
                </div>

                {/* Letter Spacing */}
                <div className="space-y-3">
                  <label className="block text-sm font-medium text-gray-700">字距</label>
                  <div className="flex items-center space-x-4">
                    <input
                      type="range"
                      min="0"
                      max="0.3"
                      step="0.01"
                      value={editingSettings.letterSpacing ?? 0.05}
                      onChange={(e) => setEditingSettings(prev => ({
                        ...prev,
                        letterSpacing: parseFloat(e.target.value)
                      }))}
                      className="flex-1 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-indigo-600"
                    />
                    <span className="text-sm font-semibold text-gray-800 w-10 text-right">
                      {(editingSettings.letterSpacing ?? 0.05).toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>無間距</span>
                    <span>舒展</span>
                  </div>
                </div>

                {/* Preview */}
                <div className="space-y-2">
                  <label className="block text-sm font-medium text-gray-700">預覽</label>
                  <div
                    className="p-6 rounded-lg border-2 border-gray-200 min-h-[120px] flex items-center justify-center"
                    style={{
                      backgroundColor: editingSettings.backgroundColor,
                      color: editingSettings.textColor
                    }}
                  >
                    <p style={{
                      fontSize: `${editingSettings.fontSize}px`,
                      lineHeight: editingSettings.lineHeight ?? 1.8,
                      letterSpacing: `${editingSettings.letterSpacing ?? 0.05}em`,
                      textAlign: 'center',
                    }}>
                      這是預覽文字<br />閱讀美感調整
                    </p>
                  </div>
                </div>

                {/* Background Color Presets */}
                <div className="space-y-3">
                  <label className="block text-sm font-medium text-gray-700">
                    背景顏色
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {PRESET_BACKGROUNDS.map((preset) => (
                      <button
                        key={preset.name}
                        onClick={() => handlePresetClick(preset)}
                        className={`p-3 rounded-lg border-2 transition-all ${
                          editingSettings.backgroundColor === preset.color
                            ? 'border-indigo-500 ring-2 ring-indigo-200'
                            : 'border-gray-200 hover:border-gray-300'
                        }`}
                        style={{ backgroundColor: preset.color }}
                      >
                        <div className="text-xs font-medium" style={{ color: preset.textColor }}>
                          {preset.name}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Custom Colors */}
                <div className="space-y-3">
                  <label className="block text-sm font-medium text-gray-700">
                    自定義顏色
                  </label>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs text-gray-600 mb-2">背景色</label>
                      <input
                        type="color"
                        value={editingSettings.backgroundColor}
                        onChange={(e) => setEditingSettings(prev => ({
                          ...prev,
                          backgroundColor: e.target.value
                        }))}
                        className="w-full h-10 rounded border border-gray-300 cursor-pointer"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-600 mb-2">文字色</label>
                      <input
                        type="color"
                        value={editingSettings.textColor}
                        onChange={(e) => setEditingSettings(prev => ({
                          ...prev,
                          textColor: e.target.value
                        }))}
                        className="w-full h-10 rounded border border-gray-300 cursor-pointer"
                      />
                    </div>
                  </div>
                </div>

                {/* 閱讀循環句數 */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="block text-sm font-medium text-gray-700">閱讀循環句數</label>
                    <span className="text-xs font-semibold text-indigo-600 tabular-nums">
                      {(() => {
                        const { cycleMin, cycleMax } = resolveCycleRange()
                        return cycleMin === cycleMax
                          ? `固定 ${cycleMin} 句 / 循環`
                          : `隨機 ${cycleMin}–${cycleMax} 句 / 循環`
                      })()}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { key: 'range', label: '隨機範圍', desc: '每個循環隨機變化' },
                      { key: 'fixed', label: '固定句數', desc: '每個循環一樣長' },
                    ] as const).map(opt => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          setCycleMode(opt.key)
                          const curMin = clampCycle(parseInt(cycleMinText, 10), editingSettings.cycleMin ?? 13)
                          if (opt.key === 'fixed') {
                            setCycleMinText(String(curMin))
                            setCycleMaxText(String(curMin))
                            setEditingSettings(prev => ({ ...prev, cycleMin: curMin, cycleMax: curMin }))
                          } else {
                            const curMax = clampCycle(parseInt(cycleMaxText, 10), editingSettings.cycleMax ?? 30)
                            const nextMax = curMax <= curMin ? Math.min(500, curMin + 10) : curMax
                            setCycleMinText(String(curMin))
                            setCycleMaxText(String(nextMax))
                            setEditingSettings(prev => ({ ...prev, cycleMin: curMin, cycleMax: nextMax }))
                          }
                        }}
                        className={`flex flex-col items-center py-2 px-2 rounded-xl border-2 transition-all ${
                          cycleMode === opt.key
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                            : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                        }`}
                      >
                        <span className="text-sm font-semibold">{opt.label}</span>
                        <span className="text-xs text-gray-400 mt-0.5">{opt.desc}</span>
                      </button>
                    ))}
                  </div>

                  {cycleMode === 'fixed' ? (
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-gray-600 whitespace-nowrap">每循環句數</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={500}
                        value={cycleMinText}
                        onChange={(e) => {
                          const raw = e.target.value
                          setCycleMinText(raw)
                          setCycleMaxText(raw)
                          const v = parseInt(raw, 10)
                          if (!Number.isNaN(v)) {
                            const c = clampCycle(v, 13)
                            setEditingSettings(prev => ({ ...prev, cycleMin: c, cycleMax: c }))
                          }
                        }}
                        onBlur={() => {
                          const c = clampCycle(parseInt(cycleMinText, 10), 13)
                          setCycleMinText(String(c))
                          setCycleMaxText(String(c))
                          setEditingSettings(prev => ({ ...prev, cycleMin: c, cycleMax: c }))
                        }}
                        className="w-24 px-3 py-1.5 text-sm font-semibold text-center border border-gray-300 rounded-lg focus:outline-none focus:border-indigo-500 tabular-nums"
                      />
                      <span className="text-xs text-gray-500">句（1–500）</span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-gray-600 mb-1">最少句數</label>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={500}
                          value={cycleMinText}
                          onChange={(e) => {
                            const raw = e.target.value
                            setCycleMinText(raw)
                            const v = parseInt(raw, 10)
                            if (!Number.isNaN(v)) {
                              setEditingSettings(prev => ({ ...prev, cycleMin: clampCycle(v, 13) }))
                            }
                          }}
                          onBlur={() => {
                            const c = clampCycle(parseInt(cycleMinText, 10), 13)
                            setCycleMinText(String(c))
                            setEditingSettings(prev => ({ ...prev, cycleMin: c }))
                          }}
                          className="w-full px-3 py-1.5 text-sm font-semibold text-center border border-gray-300 rounded-lg focus:outline-none focus:border-indigo-500 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-gray-600 mb-1">最多句數</label>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={500}
                          value={cycleMaxText}
                          onChange={(e) => {
                            const raw = e.target.value
                            setCycleMaxText(raw)
                            const v = parseInt(raw, 10)
                            if (!Number.isNaN(v)) {
                              setEditingSettings(prev => ({ ...prev, cycleMax: clampCycle(v, 30) }))
                            }
                          }}
                          onBlur={() => {
                            const c = clampCycle(parseInt(cycleMaxText, 10), 30)
                            setCycleMaxText(String(c))
                            setEditingSettings(prev => ({ ...prev, cycleMax: c }))
                          }}
                          className="w-full px-3 py-1.5 text-sm font-semibold text-center border border-gray-300 rounded-lg focus:outline-none focus:border-indigo-500 tabular-nums"
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {CYCLE_PRESETS.map(p => {
                      const active = resolveCycleRange().cycleMin === p.min && resolveCycleRange().cycleMax === p.max
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => {
                            setCycleMode(p.min === p.max ? 'fixed' : 'range')
                            setCycleMinText(String(p.min))
                            setCycleMaxText(String(p.max))
                            setEditingSettings(prev => ({ ...prev, cycleMin: p.min, cycleMax: p.max }))
                          }}
                          className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                            active
                              ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                              : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                          }`}
                        >
                          {p.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Progress Bar Color */}
                <div className="space-y-3">
                  <label className="block text-sm font-medium text-gray-700">
                    進度條顏色
                  </label>
                  <div className="flex items-center space-x-3">
                    <input
                      type="color"
                      value={editingSettings.progressColor}
                      onChange={(e) => setEditingSettings(prev => ({
                        ...prev,
                        progressColor: e.target.value
                      }))}
                      className="w-16 h-10 rounded border border-gray-300 cursor-pointer"
                    />
                    <span className="text-sm text-gray-600">{editingSettings.progressColor}</span>
                  </div>
                </div>

                {/* Animation Style */}
                <div className="space-y-3">
                  <label className="block text-sm font-medium text-gray-700">句子過場動畫</label>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { key: 'fade', label: '淡入淡出', desc: '柔和漸變' },
                      { key: 'rise', label: '向上浮現', desc: '翻頁儀式感' },
                    ] as const).map(opt => (
                      <button
                        key={opt.key}
                        onClick={() => setEditingSettings(prev => ({ ...prev, animationStyle: opt.key }))}
                        className={`flex flex-col items-center py-2.5 px-2 rounded-xl border-2 transition-all ${
                          (editingSettings.animationStyle ?? 'rise') === opt.key
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                            : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                        }`}
                      >
                        <span className="text-sm font-semibold">{opt.label}</span>
                        <span className="text-xs text-gray-400 mt-0.5">{opt.desc}</span>
                      </button>
                    ))}
                  </div>

                  {/* Animation Speed */}
                  <div className="grid grid-cols-3 gap-2 mt-2">
                    {([
                      { key: 'slow', label: '慢', ms: '500ms' },
                      { key: 'normal', label: '標準', ms: '280ms' },
                      { key: 'fast', label: '快', ms: '150ms' },
                    ] as const).map(opt => (
                      <button
                        key={opt.key}
                        onClick={() => setEditingSettings(prev => ({ ...prev, animationSpeed: opt.key }))}
                        className={`flex flex-col items-center py-2 px-1 rounded-xl border-2 transition-all ${
                          (editingSettings.animationSpeed ?? 'normal') === opt.key
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                            : 'border-gray-200 bg-white text-gray-500 hover:border-gray-300'
                        }`}
                      >
                        <span className="text-sm font-semibold">{opt.label}</span>
                        <span className="text-xs text-gray-400">{opt.ms}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Column Width */}
                <div className="space-y-3">
                  <label className="block text-sm font-medium text-gray-700">閱讀欄寬</label>
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      { key: 'narrow', label: '窄欄', desc: '書本感' },
                      { key: 'medium', label: '中欄', desc: '舒適' },
                      { key: 'wide',   label: '全寬', desc: '螢幕優先' },
                    ] as const).map(opt => (
                      <button
                        key={opt.key}
                        onClick={() => setEditingSettings(prev => ({ ...prev, columnWidth: opt.key }))}
                        className={`flex flex-col items-center py-2.5 px-1 rounded-xl border-2 transition-all ${
                          (editingSettings.columnWidth ?? 'medium') === opt.key
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                            : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                        }`}
                      >
                        <span className="text-sm font-semibold">{opt.label}</span>
                        <span className="text-xs text-gray-400 mt-0.5">{opt.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 翻頁手勢 */}
                <div className="space-y-3">
                  <label className="block text-sm font-medium text-gray-700">翻頁手勢</label>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { key: false, label: '右手', desc: '左＝上一句' },
                      { key: true,  label: '左手', desc: '左＝下一句' },
                    ] as const).map(opt => (
                      <button
                        key={String(opt.key)}
                        onClick={() => setEditingSettings(prev => ({ ...prev, leftHandMode: opt.key }))}
                        className={`flex flex-col items-center py-2.5 px-2 rounded-xl border-2 transition-all ${
                          (editingSettings.leftHandMode === true) === opt.key
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                            : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                        }`}
                      >
                        <span className="text-sm font-semibold">{opt.label}</span>
                        <span className="text-xs text-gray-400 mt-0.5">{opt.desc}</span>
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-gray-500 leading-relaxed">左手模式：左下大範圍＝下一句，左上約 1/4＝上一句；右邊手勢不變。</p>
                </div>

                {/* Vibration Pattern */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="block text-sm font-medium text-gray-700">震動模式（Android）</label>
                    {typeof navigator !== 'undefined' && !('vibrate' in navigator) && (
                      <span className="text-xs text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full">iOS 不支援</span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(Object.entries(VIBRATION_PRESETS) as [VibrationPattern, typeof VIBRATION_PRESETS[VibrationPattern]][]).map(([key, preset]) => {
                      const isSelected = (editingSettings.vibrationPattern ?? 'standard') === key
                      return (
                        <button
                          key={key}
                          onClick={() => {
                            const newSettings = { ...editingSettings, vibrationPattern: key, vibrationIntensity: preset.pattern === 0 ? 0 : (preset.pattern as number[])[0] }
                            setEditingSettings(newSettings)
                            onSave(newSettings)
                            // 選擇後立刻試震
                            if (typeof navigator !== 'undefined' && 'vibrate' in navigator && preset.pattern !== 0) {
                              const ok = navigator.vibrate(preset.pattern as number[])
                              setVibrateResult(ok ? 'ok' : 'unsupported')
                              setTimeout(() => setVibrateResult('idle'), 1500)
                            }
                          }}
                          className={`flex flex-col items-center py-2 px-1 rounded-xl border-2 transition-all text-center ${
                            isSelected
                              ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                              : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                          }`}
                          title={preset.desc}
                        >
                          <span className="text-sm font-semibold">{preset.label}</span>
                          <span className="text-xs text-gray-400 mt-0.5">{preset.desc.split('，')[0]}</span>
                        </button>
                      )
                    })}
                  </div>
                  {vibrateResult !== 'idle' && (
                    <p className={`text-xs text-center ${vibrateResult === 'ok' ? 'text-green-600' : 'text-red-500'}`}>
                      {vibrateResult === 'ok' ? '✓ 震動中' : '✗ 此裝置不支援震動'}
                    </p>
                  )}
                </div>

                {/* Actions */}
                <div className="flex space-x-3 pt-4 border-t border-gray-200">
                  <button
                    onClick={handleReset}
                    className="flex-1 px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors"
                  >
                    重置為默認
                  </button>
                  <button
                    onClick={handleSave}
                    className="flex-1 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors flex items-center justify-center space-x-2"
                  >
                    <Check className="w-4 h-4" />
                    <span>保存</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
