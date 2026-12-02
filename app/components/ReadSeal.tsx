'use client'

// 紅色「已讀」印章：讀完文章／書之後，印喺封面正中
export default function ReadSeal({ size = 84, label = '已讀' }: { size?: number; label?: string }) {
  return (
    <span
      aria-label={label}
      className="read-seal"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.34),
        borderWidth: Math.max(3, Math.round(size * 0.05)),
        borderRadius: Math.round(size * 0.14),
      }}
    >
      {label}
    </span>
  )
}
