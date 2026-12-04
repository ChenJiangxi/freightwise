// Number, text and time formatting shared by every page.

const numberFormat = new Intl.NumberFormat('zh-CN');
const beijingFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** 12345 → "12,345" */
export const fmt = value => numberFormat.format(value);

/** Yuan or boxes → 万, two decimals. */
export const wan = value =>
  (value / 10000).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Whether the global Control-Tower setting requests exact yuan instead of 万元. */
export const isYuanCurrency = () => document.documentElement?.dataset?.currency === 'yuan';

/** Dynamic currency number (no symbol/unit) honoring global currencyUnit setting. */
export const moneyNum = yuan =>
  isYuanCurrency()
    ? Math.round(Number(yuan || 0)).toLocaleString('zh-CN')
    : wan(Number(yuan || 0));

/** Dynamic currency unit label honoring global currencyUnit setting. */
export const moneyUnit = (suffix = '') => (isYuanCurrency() ? `元${suffix}` : `万元${suffix}`);

/** Dynamic signed currency number honoring global currencyUnit setting. */
export const signedMoneySetting = yuan => {
  const n = Number(yuan || 0);
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  return sign + moneyNum(Math.abs(n));
};

/** Full formatted currency phrase ("¥3,068.11 万" or "¥30,681,100 元"). */
export const moneyPhrase = (yuan, { signed = false, compact = false } = {}) => {
  const n = Number(yuan || 0);
  const sign = signed ? (n > 0 ? '+' : n < 0 ? '−' : '') : n < 0 ? '−' : '';
  const abs = Math.abs(n);
  if (isYuanCurrency()) {
    return `${sign}¥${Math.round(abs).toLocaleString('zh-CN')}${compact ? '' : ' 元'}`;
  }
  return `${sign}¥${wan(abs)}${compact ? '万' : ' 万'}`;
};

/** Share of x in y as a percentage string. */
export const pct = (x, y, digits = 1) => (y ? (x / y) * 100 : 0).toFixed(digits) + '%';

/** Large values in 万, small ones as plain numbers. */
export const amount = value => (value >= 10000 ? wan(value) + ' 万' : fmt(value));

export const signedMoney = value => (value > 0 ? '+' : value < 0 ? '−' : '') + wan(Math.abs(value));

export const signedRate = (value, digits = 3) => Number.isFinite(value)
  ? (value > 0 ? '+' : value < 0 ? '−' : '') + (Math.abs(value) * 100).toFixed(digits) + '%'
  : '待补';

/** Percentages that must never be understated (upper bounds). */
export const ceilPercent = value => (Math.ceil(value * 10000) / 100).toFixed(2) + '%';

export const pad2 = n => String(n).padStart(2, '0');

export const hourLabel = hour => pad2(hour) + ':00';

/** ISO timestamp → "2026/11/26 18:46 UTC+8". */
export const beijingTime = iso => (iso ? beijingFormat.format(new Date(iso)) + ' UTC+8' : '尚未记录');

/** "HH:MM" → minutes after midnight. */
export const toMinutes = text => {
  const [hour, minute] = text.split(':').map(Number);
  return hour * 60 + minute;
};

/** Minutes after midnight → "HH:MM" (wraps past midnight). */
export const clock = minutes => {
  const value = ((minutes % 1440) + 1440) % 1440;
  return pad2(Math.floor(value / 60)) + ':' + pad2(value % 60);
};

export const esc = text =>
  String(text).replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
