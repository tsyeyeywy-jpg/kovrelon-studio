import { normDate } from './extract.js';
import { getCurrentDatetime } from '../services/runtimeContext.js';

export function timeSensitive(q: string) {
  return /(?:сегодня|сейчас|последн|актуальн|текущ|новост|today|current|latest|news|right now|погод)/i.test(q);
}
export function outdated(q: string, source: { modified?: string; published?: string }, now = new Date()) {
  const raw = source.modified && Number.isFinite(Date.parse(source.modified)) ? source.modified : source.published;
  const stamp = Date.parse(raw || '');
  if (!Number.isFinite(stamp)) return false;
  const age = now.getTime() - stamp;
  if (age < -86400000) return true;
  if (/сегодня|today|погод|right now/i.test(q)) return normDate(raw) !== getCurrentDatetime(now).date;
  const days = /новост|news/i.test(q) ? 7 : timeSensitive(q) ? 90 : 365 * 3;
  return age > days * 86400000;
}
export function numbers(text: string) {
  return text.match(/(?<![\p{L}\d])\d+(?:[.,]\d+)*(?![\p{L}\d])/gu)?.map((n) => n.replace(',', '.')) ?? [];
}
