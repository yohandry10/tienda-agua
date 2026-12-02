export const channels = {
  whatsapp: 'WhatsApp', phone: 'Llamada', web: 'Web', store: 'Presencial', other: 'Otro',
};

export const payments = {
  unspecified: 'Sin especificar', cash: 'Efectivo', yape: 'Yape', plin: 'Plin',
  transfer: 'Transferencia', other: 'Otro',
};

const tz = 'America/Lima';
const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const peruvianDate = new Intl.DateTimeFormat('es-PE', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const compactDate = new Intl.DateTimeFormat('es-PE', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const numeric = new Intl.NumberFormat('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const money = cents => 'S/ ' + numeric.format(Number(cents || 0) / 100);
export const time = instant => clock.format(new Date(instant));
export const today = (instant = new Date()) => {
  const { year, month, day } = Object.fromEntries(calendar.formatToParts(instant).map(({ type, value }) => [type, value]));
  return year + '-' + month + '-' + day;
};
const utc = day => new Date(day + 'T00:00:00Z');
const iso = value => value.toISOString().slice(0, 10);
export const dateLabel = (day, short = false) => (short ? compactDate : peruvianDate).format(utc(day));

function shift(day, delta) {
  const date = utc(day);
  date.setUTCDate(date.getUTCDate() + delta);
  return iso(date);
}

export const periods = {
  today: 'Hoy', yesterday: 'Ayer', week: 'Esta semana', previousWeek: 'Semana anterior',
  month: 'Este mes', previousMonth: 'Mes anterior', year: 'Este año', previousYear: 'Año anterior',
  date: 'Fecha específica', custom: 'Rango de fechas',
};

export function range(period, day = today()) {
  const date = utc(day);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const week = shift(day, -((date.getUTCDay() + 6) % 7));
  const monthStart = offset => iso(new Date(Date.UTC(year, month + offset, 1)));
  const yearStart = value => iso(new Date(Date.UTC(value, 0, 1)));
  switch (period) {
    case 'today': return [day, day];
    case 'yesterday': return [shift(day, -1), shift(day, -1)];
    case 'week': return [week, shift(week, 6)];
    case 'previousWeek': return [shift(week, -7), shift(week, -1)];
    case 'month': return [monthStart(0), shift(monthStart(1), -1)];
    case 'previousMonth': return [monthStart(-1), shift(monthStart(0), -1)];
    case 'year': return [yearStart(year), shift(yearStart(year + 1), -1)];
    case 'previousYear': return [yearStart(year - 1), shift(yearStart(year), -1)];
    default: return [day, day];
  }
}

export function previousRange(from, to) {
  const length = (utc(to) - utc(from)) / 86400000 + 1;
  return [shift(from, -length), shift(from, -1)];
}

export function parseMoney(raw) {
  if (!/^\d{1,11}([.,]\d{1,2})?$/.test(String(raw).trim())) return null;
  const [whole, fraction = ''] = String(raw).trim().replace(',', '.').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function sum(rows) {
  return rows.reduce((total, row) => ({
    cents: total.cents + Number(row.amount_cents),
    orders: total.orders + Number(row.orders),
    jugs: total.jugs + Number(row.jugs),
  }), { cents: 0, orders: 0, jugs: 0 });
}

export function filtered(rows, f) {
  const district = f.district?.trim().toLocaleLowerCase('es-PE');
  return rows.filter(row => {
    if (row.day < f.from || row.day > f.to || (!f.voided && row.voided_at) || (f.channel && f.channel !== row.channel)) return false;
    if (f.staff && row.created_by !== f.staff) return false;
    if ((f.start || f.end || f.product || f.payment || district) && row.kind !== 'sale') return false;
    if (f.product && !row.items.some(item => item.product_id === f.product)) return false;
    if (f.payment && row.payment !== f.payment) return false;
    if (district && !row.district?.toLocaleLowerCase('es-PE').includes(district)) return false;
    const hour = row.occurred_at && time(row.occurred_at);
    return !(f.start && hour < f.start || f.end && hour > f.end);
  }).sort((a, b) => {
    if (f.sort === 'amount') return b.amount_cents - a.amount_cents || b.day.localeCompare(a.day);
    if (f.sort === 'hour') return (a.occurred_at ? time(a.occurred_at) : '99:99')
      .localeCompare(b.occurred_at ? time(b.occurred_at) : '99:99') || b.day.localeCompare(a.day);
    return b.day.localeCompare(a.day) || (b.occurred_at ?? '').localeCompare(a.occurred_at ?? '');
  });
}

export function adjustment(mode, individual, entered) {
  const totals = {};
  let discrepancy = false;
  for (const key of ['orders', 'jugs', 'cents']) {
    if (mode === 'target') {
      discrepancy ||= entered[key] < individual[key];
      totals[key] = Math.max(individual[key], entered[key]);
    } else {
      totals[key] = individual[key] + entered[key];
    }
  }
  return { totals, discrepancy };
}

function csvCell(value) {
  const text = String(value ?? '');
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function csv(rows, names = {}) {
  const header = ['Fecha', 'Hora Lima', 'Registro', 'Canal', 'Pago', 'Pedidos', 'Bidones', 'Importe PEN', 'Estado',
    'Productos', 'Cliente', 'Distrito', 'Registrado por', 'Nota'];
  const lines = rows.map(row => [
    row.day, row.occurred_at ? time(row.occurred_at) : '', row.kind === 'sale' ? 'Venta' : 'Resumen',
    channels[row.channel], payments[row.payment], row.orders, row.jugs, (Number(row.amount_cents) / 100).toFixed(2),
    row.voided_at ? 'Anulada' : 'Vigente', row.items.map(item => item.quantity + ' × ' + item.product_name).join(', '),
    row.customer, row.district, names[row.created_by], row.notes,
  ]);
  return '\uFEFF' + [header, ...lines].map(line => line.map(csvCell).join(',')).join('\r\n');
}

export function salesSeries(rows, grouping) {
  const buckets = new Map();
  for (const row of rows) {
    if (row.voided_at || (grouping === 'hour' && !row.occurred_at)) continue;
    let label = row.day;
    if (grouping === 'hour') label = time(row.occurred_at).slice(0, 2) + ':00';
    if (grouping === 'month') label = row.day.slice(0, 7);
    buckets.set(label, (buckets.get(label) ?? 0) + Number(row.amount_cents));
  }
  return [...buckets].sort(([a], [b]) => a.localeCompare(b));
}
