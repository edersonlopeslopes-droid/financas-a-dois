// Datas, meses e dias úteis. Datas são strings ISO "AAAA-MM-DD" e meses "AAAA-MM",
// sempre tratadas em UTC para evitar problemas de fuso horário.

export const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho',
  'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const DIAS_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

export const pad = (n) => String(n).padStart(2, '0');
export const ym = (y, m) => `${y}-${pad(m)}`;
export const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

export function parseYM(s) {
  const [y, m] = s.split('-').map(Number);
  return { y, m };
}

export function addMonths(s, n) {
  const { y, m } = parseYM(s);
  const t = y * 12 + (m - 1) + n;
  return ym(Math.floor(t / 12), (t % 12) + 1);
}

/** Quantos meses de a até b (b - a). */
export function monthDiff(a, b) {
  const A = parseYM(a);
  const B = parseYM(b);
  return (B.y * 12 + B.m) - (A.y * 12 + A.m);
}

export const monthOf = (isoDate) => isoDate.slice(0, 7);

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Dia do mês ajustado ao último dia quando o mês é mais curto (ex.: dia 31 em fevereiro). */
export function dayInMonth(month, day) {
  const { y, m } = parseYM(month);
  return iso(y, m, Math.min(Math.max(1, day), daysInMonth(y, m)));
}

function toDate(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fromDate(dt) {
  return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(isoDate, n) {
  const dt = toDate(isoDate);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fromDate(dt);
}

export const weekday = (isoDate) => toDate(isoDate).getUTCDay();

export function todayISO() {
  const d = new Date();
  return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export const currentMonth = () => todayISO().slice(0, 7);

export function fmtDate(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export function fmtDayMonth(isoDate) {
  if (!isoDate) return '';
  const [, m, d] = isoDate.split('-');
  return `${d}/${m}`;
}

/** "DD/MM/AAAA" -> "AAAA-MM-DD" (ou null se inválida). */
export function parseBRDate(s) {
  const m = String(s || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const d = +m[1]; const mo = +m[2]; const y = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  return iso(y, mo, d);
}

export function monthLabel(s) {
  const { y, m } = parseYM(s);
  return `${MESES[m - 1]} de ${y}`;
}

export function monthShort(s) {
  const { y, m } = parseYM(s);
  return `${MESES_CURTOS[m - 1]}/${y}`;
}

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function easter(y) {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, month, day);
}

export const FERIADOS_NACIONAIS_FIXOS = [
  ['01-01', 'Confraternização Universal'],
  ['04-21', 'Tiradentes'],
  ['05-01', 'Dia do Trabalho'],
  ['09-07', 'Independência do Brasil'],
  ['10-12', 'Nossa Senhora Aparecida'],
  ['11-02', 'Finados'],
  ['11-15', 'Proclamação da República'],
  ['11-20', 'Dia Nacional de Zumbi e da Consciência Negra'],
  ['12-25', 'Natal'],
];

/**
 * Feriados que afetam o calendário em um ano.
 * settings: { carnaval, corpus_christi } ; custom: [{ date, name, yearly }]
 * Retorna Map(isoDate -> nome).
 */
export function holidaysForYear(y, settings = {}, custom = []) {
  const map = new Map();
  for (const [md, name] of FERIADOS_NACIONAIS_FIXOS) map.set(`${y}-${md}`, name);
  const pascoa = easter(y);
  map.set(addDays(pascoa, -2), 'Sexta-feira Santa');
  if (settings.carnaval) {
    map.set(addDays(pascoa, -48), 'Carnaval (segunda-feira)');
    map.set(addDays(pascoa, -47), 'Carnaval (terça-feira)');
  }
  if (settings.corpus_christi) map.set(addDays(pascoa, 60), 'Corpus Christi');
  for (const h of custom) {
    if (!h?.date) continue;
    if (h.yearly) map.set(`${y}-${h.date.slice(5)}`, h.name || 'Feriado');
    else if (h.date.startsWith(`${y}-`)) map.set(h.date, h.name || 'Feriado');
  }
  return map;
}

/** Cria um contexto de calendário com cache de feriados por ano. */
export function makeCalendar(settings = {}, custom = []) {
  const cache = new Map();
  const holidays = (y) => {
    if (!cache.has(y)) cache.set(y, holidaysForYear(y, settings, custom));
    return cache.get(y);
  };
  const saturday = settings.saturday_business !== false;
  const isBusinessDay = (isoDate) => {
    const wd = weekday(isoDate);
    if (wd === 0) return false;
    if (wd === 6 && !saturday) return false;
    return !holidays(+isoDate.slice(0, 4)).has(isoDate);
  };
  const nthBusinessDay = (month, n = 5) => {
    const { y, m } = parseYM(month);
    let count = 0;
    for (let d = 1; d <= daysInMonth(y, m); d++) {
      const date = iso(y, m, d);
      if (isBusinessDay(date) && ++count === n) return date;
    }
    return iso(y, m, daysInMonth(y, m));
  };
  return { holidays, isBusinessDay, nthBusinessDay, saturday };
}
