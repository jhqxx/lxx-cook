const TIME_ZONE = 'Asia/Shanghai'

const numberFormatter = new Intl.NumberFormat('zh-CN', {
  maximumFractionDigits: 1,
})

export function formatNumber(value: number): string {
  return Number.isFinite(value) ? numberFormatter.format(value) : '—'
}

export function formatQuantity(value: number, unit: string): string {
  const amount = formatNumber(value)
  return unit ? `${amount} ${unit}` : amount
}

export function formatServings(value: number): string {
  return `${formatNumber(value)} 份`
}

export function formatDuration(value: number | null): string {
  return value === null ? '时长未标注' : `${value} 分钟`
}

/** 返回 Asia/Shanghai 的 YYYY-MM-DD，作为「今天」的设备侧兜底。 */
export function todayInShanghai(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)

  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  )

  return `${values.year}-${values.month}-${values.day}`
}

function parseDate(date: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const parsed = new Date(`${date}T00:00:00+08:00`)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function formatDate(date: string): string {
  const parsed = parseDate(date)
  if (!parsed) return date || '—'

  const monthDay = new Intl.DateTimeFormat('zh-CN', {
    timeZone: TIME_ZONE,
    month: 'long',
    day: 'numeric',
  }).format(parsed)

  const weekday = new Intl.DateTimeFormat('zh-CN', {
    timeZone: TIME_ZONE,
    weekday: 'short',
  }).format(parsed)

  return `${monthDay}（${weekday}）`
}

export function formatFullDate(date: string): string {
  const parsed = parseDate(date)
  if (!parsed) return date || '—'

  const yearMonthDay = new Intl.DateTimeFormat('zh-CN', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(parsed)

  const weekday = new Intl.DateTimeFormat('zh-CN', {
    timeZone: TIME_ZONE,
    weekday: 'short',
  }).format(parsed)

  return `${yearMonthDay}（${weekday}）`
}

export function formatDateTime(value: string): string {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value

  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(parsed)

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? ''

  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`
}

export function formatDaysUntilExpiry(days: number | null): string {
  if (days === null) return '不跟踪保质期'
  if (days < 0) return `已过期 ${Math.abs(days)} 天`
  if (days === 0) return '今天到期'
  return `${days} 天后到期`
}
