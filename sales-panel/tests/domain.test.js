import assert from 'node:assert/strict';
import test from 'node:test';
import { adjustment, csv, filtered, parseMoney, previousRange, range, salesSeries, sum, time, today } from '../src/domain.js';

const bottle = { product_id: 'water', product_name: 'Agua', quantity: 1, unit_cents: 300 };
const sale = { kind: 'sale', day: '2026-12-02', amount_cents: 300, orders: 1, jugs: 1,
  channel: 'whatsapp', payment: 'yape', district: 'Lima', occurred_at: '2026-12-03T04:59:00Z',
  items: [bottle], created_by: 'A' };
const summary = { kind: 'summary', day: '2026-12-02', amount_cents: 200, orders: 2, jugs: 2,
  channel: 'whatsapp', payment: null, items: [], created_by: 'B' };
const filters = { from: '2026-12-02', to: '2026-12-02', sort: 'date' };

test('Fechas de Lima antes y después de la medianoche', () => {
  assert.equal(today(new Date('2026-12-03T04:59Z')), '2026-12-02');
  assert.equal(today(new Date('2026-12-03T05:00Z')), '2026-12-03');
  assert.equal(time(sale.occurred_at), '23:59');
});

test('Día, semana del lunes, meses y años cruzan el límite del calendario', () => {
  assert.deepEqual(range('today', '2027-01-01'), ['2027-01-01', '2027-01-01']);
  assert.deepEqual(range('yesterday', '2027-01-01'), ['2026-12-31', '2026-12-31']);
  assert.deepEqual(range('week', '2027-01-01'), ['2026-12-28', '2027-01-03']);
  assert.deepEqual(range('previousWeek', '2027-01-01'), ['2026-12-21', '2026-12-27']);
  assert.deepEqual(range('month', '2028-02-01'), ['2028-02-01', '2028-02-29']);
  assert.deepEqual(range('previousMonth', '2027-01-01'), ['2026-12-01', '2026-12-31']);
  assert.deepEqual(range('previousYear', '2027-01-01'), ['2026-01-01', '2026-12-31']);
  assert.deepEqual(previousRange('2027-01-02', '2027-01-03'), ['2026-12-31', '2027-01-01']);
});

test('Centavos exactos y valores monetarios rechazados', () => {
  assert.equal(parseMoney('0,10') + parseMoney('0.20'), 30);
  assert.equal(parseMoney('12'), 1200);
  for (const invalid of ['', '-1', '2.001', '2e1', '2,100.00']) assert.equal(parseMoney(invalid), null);
});

test('El total declarado conserva el total al llegar otra venta incluida', () => {
  assert.deepEqual(adjustment('target', { orders: 2, jugs: 4, cents: 15000 },
    { orders: 4, jugs: 6, cents: 30000 }), { totals: { orders: 4, jugs: 6, cents: 30000 }, discrepancy: false });
  assert.equal(adjustment('target', { orders: 5, jugs: 4, cents: 31000 },
    { orders: 4, jugs: 6, cents: 30000 }).discrepancy, true);
  assert.equal(adjustment('additional', { orders: 2, jugs: 4, cents: 10000 },
    { orders: 2, jugs: 3, cents: 20000 }).totals.cents, 30000);
});

test('El filtro por hora, pago y producto excluye resúmenes sin desglose', () => {
  assert.deepEqual(filtered([sale, summary], { ...filters, start: '23:50', end: '23:59', payment: 'yape',
    product: 'water', district: 'LIMA', staff: 'A' }), [sale]);
  assert.deepEqual(filtered([sale, summary], { ...filters, channel: 'web' }), []);
  assert.deepEqual(filtered([sale, summary], { ...filters, end: '22:59' }), []);
  assert.deepEqual(salesSeries([sale, summary], 'hour'), [['23:00', 300]]);
  assert.deepEqual(salesSeries([sale, summary], 'day'), [['2026-12-02', 500]]);
});

test('CSV y totales aceptan la misma selección y neutralizan fórmulas', () => {
  const selected = filtered([sale, { ...summary, voided_at: '2026-12-02' }], filters);
  assert.deepEqual(sum(selected), { cents: 300, orders: 1, jugs: 1 });
  const result = csv([{ ...selected[0], customer: '=3*3', notes: 'A, "B"' }], { A: 'Prueba' });
  assert.match(result, /"3\.00"/);
  assert.match(result, /"'=3\*3"/);
  assert.match(result, /"A, ""B"""/);
  assert.equal(result.split('\r\n').length, 2);
  assert.deepEqual(sum([]), { cents: 0, orders: 0, jugs: 0 });
});
