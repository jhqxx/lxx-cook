/**
 * 「今天」统一按 Asia/Shanghai 计算（契约 1. 通用约定）。
 * 中国无夏令时，固定 +08:00，格式化时直接拼接偏移，避免依赖服务器本地时区。
 */

const SHANGHAI_TIME_ZONE = 'Asia/Shanghai';
const SHANGHAI_OFFSET = '+08:00';

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: SHANGHAI_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: SHANGHAI_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function partsToRecord(parts: Intl.DateTimeFormatPart[]): Record<string, string> {
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

/** 返回 Asia/Shanghai 的今天，格式 YYYY-MM-DD。 */
export function todayInShanghai(now: Date = new Date()): string {
  return dateFormatter.format(now);
}

/** RFC3339 时间戳，固定 +08:00 偏移，与契约示例一致。 */
export function formatShanghaiDateTime(now: Date = new Date()): string {
  const parts = partsToRecord(dateTimeFormatter.formatToParts(now));
  const year = parts.year ?? '0000';
  const month = parts.month ?? '00';
  const day = parts.day ?? '00';
  const hour = parts.hour ?? '00';
  const minute = parts.minute ?? '00';
  const second = parts.second ?? '00';
  return `${year}-${month}-${day}T${hour}:${minute}:${second}${SHANGHAI_OFFSET}`;
}

/** 严格校验 YYYY-MM-DD，并拒绝 2026-02-30 这类不存在的日期。 */
export function isDateOnly(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** 两个 YYYY-MM-DD 之间的整天数（to - from），可跨月跨年。 */
export function daysBetween(from: string, to: string): number {
  return Math.round((dateOnlyToUtcMs(to) - dateOnlyToUtcMs(from)) / 86_400_000);
}

function dateOnlyToUtcMs(value: string): number {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  return Date.UTC(year, month - 1, day);
}

/** RFC3339 日期时间（带 Z 或 ±HH:MM 偏移）。用于 expectedUpdatedAt 的格式校验。 */
export function isRfc3339DateTime(value: string): boolean {
  const match =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  return match !== null && !Number.isNaN(Date.parse(value));
}

/** 按时间点比较两个 RFC3339 字符串，允许同一时刻的不同偏移写法。 */
export function sameInstant(left: string, right: string): boolean {
  return Date.parse(left) === Date.parse(right);
}
