const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

let LANG = 'en';
export const setFormatLang = (lang) => { LANG = lang; };

export const etb = (n) => `${LANG === 'am' ? 'ብር' : 'ETB'} ${money.format(Number(n) || 0)}`;
export const amount = (n) => money.format(Number(n) || 0);
export const int = (n) => whole.format(Number(n) || 0);
export const short = (n) => compact.format(Number(n) || 0);
export const pct = (n) => `${(Number(n) || 0).toFixed(1)}%`;

export const ratio = (part, total) => (Number(total) > 0 ? (Number(part) / Number(total)) * 100 : 0);

/* ------------------------------------------------------------ Ethiopian calendar */
const ET_MONTHS = ['መስከረም', 'ጥቅምት', 'ኅዳር', 'ታኅሣሥ', 'ጥር', 'የካቲት', 'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ነሐሴ', 'ጳጉሜን'];
const AM_GREG_MONTHS = ['ጃን', 'ፌብ', 'ማርች', 'ኤፕሪ', 'ሜይ', 'ጁን', 'ጁላይ', 'ኦገስ', 'ሴፕቴ', 'ኦክቶ', 'ኖቬም', 'ዲሴም'];

function gregorianToJdn(y, m, d) {
  const a = Math.floor((14 - m) / 12);
  const yy = y + 4800 - a;
  const mm = m + 12 * a - 3;
  return d + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
}

/** Gregorian → Ethiopian (Amete Mihret) date: { year, month (1-13), day }. */
export function toEthiopian(y, m, d) {
  const jdn = gregorianToJdn(y, m, d);
  const offset = 1723856;
  const r = (((jdn - offset) % 1461) + 1461) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const year = 4 * Math.floor((jdn - offset) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460);
  return { year, month: Math.floor(n / 30) + 1, day: (n % 30) + 1 };
}

export const dateLabel = (iso) => {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (LANG === 'am') {
    const e = toEthiopian(y, m, d);
    return `${e.day} ${ET_MONTHS[e.month - 1]} ${e.year}`;
  }
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

export const monthLabel = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  if (LANG === 'am') return `${AM_GREG_MONTHS[m - 1]} ${String(y).slice(2)}`;
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
};

/** Utilisation tone: healthy → watch → critical. */
export const tone = (p) => (p >= 90 ? 'danger' : p >= 70 ? 'warning' : 'success');
