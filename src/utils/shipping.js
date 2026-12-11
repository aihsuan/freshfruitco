// 宅配運費、電話檢查、可選出貨日期（前台即時顯示用；送出時資料庫會再算一次）
import { isoDate } from '../data/demoDb'

const norm = (s) => (s || '').replace(/台/g, '臺')

// 免運地區：{ 縣市: [區, ...] }；「台」「臺」視為相同
export function inFreeZone(zones, city, district) {
  if (!city || !district) return false
  return Object.entries(zones || {}).some(([c, list]) => norm(c) === norm(city) && (list || []).includes(district))
}

// 這筆訂單要宅配寄出：宅配格式，或社區取貨／辦公室寄給其他收件人
export const needsShip = (o) => !!(o?.buyer_name || o?.has_recipient)
// 社區取貨／辦公室寄給其他收件人：訂購人仍是戶別（或辦公室訂購人），運費算在他的訂單
export const shipsToOther = (o) => !!o?.has_recipient && !o?.buyer_name
// 希望送達時段
export const SHIP_SLOTS = [
  { id: 'am', label: '上午' },
  { id: 'pm', label: '下午' },
]
export const slotLabel = (id) => SHIP_SLOTS.find((s) => s.id === id)?.label || ''

// 運費（要宅配的訂單才算）：免運地區 0，其他收社區設定的宅配費；地址還沒選完時回傳 null
export function shippingFee(community, city, district) {
  if (!city || !district) return null
  return inFreeZone(community.free_zones, city, district) ? 0 : Number(community.shipping_fee || 0)
}

// 電話：手機或市話；去掉空白、-、括號，+886 轉成 0，0 開頭共 9～10 碼（# 後的分機不檢查）
export function cleanPhone(p) {
  return String(p || '')
    .split('#')[0]
    .replace(/[\s\-()]/g, '')
    .replace(/^\+?886/, '0')
}
export const validPhone = (p) => /^0\d{8,9}$/.test(cleanPhone(p))

// 不限日期模式：明天起（open_date_from 天後）到 open_date_to 天內
export function openDateRange(community) {
  const from = new Date()
  from.setDate(from.getDate() + Number(community?.open_date_from ?? 1))
  const to = new Date()
  to.setDate(to.getDate() + Number(community?.open_date_to ?? 10))
  return { min: isoDate(from), max: isoDate(to) }
}

// 免運地區的文字說明，例如「臺中市：大里區、霧峰區…」
export function freeZoneText(zones) {
  return Object.entries(zones || {})
    .filter(([, list]) => list?.length)
    .map(([c, list]) => `${c}${list.join('、')}`)
    .join('；')
}
