import { csv, filtered, money, parseMoney, previousRange, range, sum, time, today } from './domain.js';
import { localDemo, service } from './service.js';
import { dashboard, login, routes, saleForm, settings, shell, summaryForm, updateSummary, voidForm } from './views.js';

const app = document.querySelector('#app');
const notice = document.querySelector('#notice');
const emptyFilters = () => ({ period: 'today', from: today(), to: today(), channel: '', payment: '', product: '',
  staff: '', district: '', start: '', end: '', sort: 'date', voided: false });
const state = { user: null, route: 'home', email: '', filters: emptyFilters(),
  rows: [], products: [], staff: [], previous: [today(), today()], demo: localDemo, working: false, ready: false };
let reportSequence = 0;
let dailySequence = 0;
let noticeTimer;

const submitButton = form => form.querySelector('button[type=submit]');
const centsInput = cents => cents == null ? '' : (cents / 100).toFixed(2);
const newItem = () => ({ product_id: '', quantity: '1', price: '' });
const blankSale = () => ({ request: crypto.randomUUID(), day: today(), time: time(Date.now()),
  channel: 'whatsapp', payment: 'unspecified', customer: '', district: '', notes: '', items: [newItem()] });
const blankSummary = (day = today(), channel = 'whatsapp') => ({
  request: crypto.randomUUID(), day, channel, mode: 'additional', orders: '', jugs: '', amount: '', notes: '',
});
const draftKey = () => 'vaiyo-draft-' + state.user.id;
const receiptKey = () => 'vaiyo-pending-sale-' + state.user.id;
const fieldValues = form => Object.fromEntries(new FormData(form));

function showNotice(message) {
  window.clearTimeout(noticeTimer);
  notice.textContent = message;
  noticeTimer = window.setTimeout(() => { notice.textContent = ''; }, 4400);
}

function formError(form, message) {
  const field = form.querySelector('.form-message');
  if (field) field.textContent = message;
}

function storeDraft() {
  try {
    if (!state.sale.id && state.sale.items.some(item => item.product_id)) {
      const { request, day, time, channel, payment, items } = state.sale;
      localStorage.setItem(draftKey(), JSON.stringify({ request, day, time, channel, payment, items, expires: Date.now() + 172800000 }));
    } else if (!state.sale.id) {
      localStorage.removeItem(draftKey());
    }
  } catch {
    // The open form still retains its values when storage is disabled.
  }
}

function restoreDraft() {
  try {
    const stored = JSON.parse(localStorage.getItem(draftKey()) ?? 'null');
    if (stored?.expires > Date.now() && stored.items?.length) return { ...blankSale(), ...stored };
    localStorage.removeItem(draftKey());
  } catch {
    // A malformed or unavailable draft leaves the empty form usable.
  }
  return blankSale();
}

function rememberPending({ request, id, version, day }) {
  state.pendingSale = { request, id, version, day };
  try { localStorage.setItem(receiptKey(), JSON.stringify(state.pendingSale)); } catch { /* stays in memory */ }
}

function readPending() {
  try { return JSON.parse(localStorage.getItem(receiptKey()) ?? 'null'); } catch { return null; }
}

function forgetPending(request) {
  if (state.pendingSale?.request !== request) return;
  state.pendingSale = null;
  try {
    localStorage.removeItem(receiptKey());
    if (JSON.parse(localStorage.getItem(draftKey()) ?? 'null')?.request === request) {
      localStorage.removeItem(draftKey());
    }
  } catch { /* successful server receipt remains the source of truth */ }
}

async function recoverSale({ explain = false } = {}) {
  const pending = state.pendingSale;
  if (!pending) return false;
  try {
    const id = await service.receipt(pending.request);
    if (!state.user || state.pendingSale !== pending) return false;
    if (id) {
      forgetPending(pending.request);
      if (state.sale?.request === pending.request) state.sale = null;
      if (pending.day) state.filters = { ...emptyFilters(), period: 'date', from: pending.day, to: pending.day };
      showNotice('Venta guardada. Recuperamos la confirmación.');
      return true;
    }
    if (explain) showNotice('Aún no hay confirmación. Abre la venta y vuelve a intentar con la misma solicitud.');
  } catch {
    if (explain) showNotice('No pudimos comprobar el guardado. Vuelve a intentar cuando tengas conexión.');
    return null;
  }
  return false;
}

function saleFromRow(row) {
  return { ...blankSale(), ...row, version: row.updated_at, time: time(row.occurred_at),
    items: row.items.map(item => ({ ...item, quantity: String(item.quantity), price: centsInput(item.unit_cents) })) };
}

async function openSaleDraft() {
  const pending = state.pendingSale;
  if (!pending) return restoreDraft();
  if (state.sale?.request === pending.request) return state.sale;
  if (pending.id) {
    const row = await service.sale(pending.id);
    if (!row) throw new Error('La venta pendiente no está disponible. Comprueba si se guardó antes de continuar.');
    return { ...saleFromRow(row), ...pending };
  }
  const draft = restoreDraft();
  return { ...(draft.request === pending.request ? draft : blankSale()), ...pending };
}

function render(focus = false) {
  if (!state.ready) {
    app.innerHTML = '<main id="main" class="loading">Abriendo Ventas Vaiyo…</main>';
    return;
  }
  if (!state.user) {
    app.innerHTML = login(state.email);
    if (state.loginError) formError(document.querySelector('#login'), state.loginError);
    return;
  }
  let content;
  switch (state.route) {
    case 'sale': content = saleForm(state); break;
    case 'summary': content = summaryForm(state); break;
    case 'settings': content = settings(state); break;
    case 'void': content = voidForm(state.void); break;
    default: content = dashboard(state);
  }
  app.innerHTML = shell(state, content);
  if (state.route === 'sale') updateSaleTotal();
  if (state.route === 'summary') previewSummary();
  if (focus) document.querySelector('#main').focus({ preventScroll: true });
}

function validateRoute(value) {
  return Object.hasOwn(routes, value) && (value !== 'settings' || state.user.role === 'admin') ? value : 'home';
}

async function go(value, { preserve = false, updateUrl = true } = {}) {
  if (!state.user || state.working) return;
  const route = value === 'void' && state.void ? value : validateRoute(value);
  if (state.route === 'sale' && state.sale && !state.sale.id) storeDraft();
  if (!preserve && route === 'sale') {
    try {
      state.sale = await openSaleDraft();
      if (!state.user) return;
    } catch (error) {
      showNotice(error.message);
      return;
    }
  }
  state.route = route;
  if (updateUrl && location.hash !== '#' + route) history.pushState(null, '', '#' + route);
  if (!preserve && route === 'summary') state.summary = blankSummary();
  if (route === 'home' || route === 'summary' || route === 'sale' || route === 'settings' || route === 'void') window.scrollTo(0, 0);
  if (route === 'summary') {
    await loadDaily();
  } else if (route === 'home' || route === 'history' || route === 'reports') {
    await loadReports();
  } else {
    render(true);
    if (route === 'sale') loadSaleContext();
  }
}

function reportPeriod(period, day = today()) {
  let [from, to] = range(period, day);
  to = to > today() ? today() : to;
  return { period, from, to };
}

function comparable(f) {
  const previous = { today: 'yesterday', week: 'previousWeek', month: 'previousMonth', year: 'previousYear' }[f.period];
  if (previous) return range(previous);
  if (f.period === 'previousWeek') return range('previousWeek', f.from);
  if (f.period === 'previousMonth') return range('previousMonth', f.from);
  if (f.period === 'previousYear') return range('previousYear', f.from);
  return previousRange(f.from, f.to);
}

async function loadReports() {
  const id = ++reportSequence;
  const route = state.route;
  state.previous = comparable(state.filters);
  state.loading = true;
  state.loadError = '';
  render();
  try {
    const rows = await service.rows(state.previous[0], state.filters.to);
    if (id === reportSequence && route === state.route && state.user) state.rows = rows;
  } catch (error) {
    if (id === reportSequence && route === state.route && state.user) state.loadError = error.message;
  } finally {
    if (id === reportSequence && route === state.route && state.user) {
      state.loading = false;
      render();
    }
  }
}

async function loadDaily() {
  const id = ++dailySequence;
  const { channel, day } = state.summary;
  state.daily = { loading: true, error: '', individual: { orders: 0, jugs: 0, cents: 0 } };
  render();
  try {
    const rows = (await service.rows(day, day)).filter(row => row.channel === channel && !row.voided_at);
    if (id !== dailySequence || state.route !== 'summary' || !state.user) return;
    state.daily.individual = sum(rows.filter(row => row.kind === 'sale'));
    const current = rows.find(row => row.kind === 'summary');
    if (current && state.summary.id !== current.id) {
      state.summary = { ...blankSummary(day, channel), id: current.id, version: current.updated_at, mode: current.mode,
        orders: String(current.entered_orders), jugs: String(current.entered_jugs),
        amount: centsInput(current.entered_cents), notes: current.notes ?? '' };
    }
  } catch (error) {
    if (id === dailySequence) state.daily.error = error.message;
  } finally {
    if (id === dailySequence && state.route === 'summary' && state.user) {
      state.daily.loading = false;
      render();
    }
  }
}

async function loadSaleContext() {
  const current = state.sale;
  const { day, channel } = current;
  if (!day || !navigator.onLine) return;
  try {
    const rows = await service.rows(day, day);
    const target = document.querySelector('#sale-context');
    if (!target || current !== state.sale || day !== current.day || channel !== current.channel) return;
    const summary = rows.find(row => row.kind === 'summary' && row.channel === channel);
    if (!summary) target.textContent = '';
    else if (summary.mode === 'target') {
      target.textContent = 'Ya hay un total declarado para ese día y canal. Si este pedido aumenta ese total, ajusta luego el Registro diario.';
    } else {
      target.textContent = 'Ese día tiene un resumen de pedidos adicionales. Si el pedido ya está incluido, corrige también el resumen.';
    }
  } catch {
    // El servidor sigue validando y registrando la venta cuando hay conexión.
  }
}

function syncSale(form) {
  const fields = fieldValues(form);
  for (const key of ['day', 'time', 'channel', 'payment', 'customer', 'district', 'notes']) state.sale[key] = fields[key];
  state.sale.items = [...form.querySelectorAll('.line-item')].map(line => ({
    product_id: line.querySelector('[name=product_id]').value,
    quantity: line.querySelector('[name=quantity]').value,
    price: line.querySelector('[name=price]').value,
  }));
  storeDraft();
}

function updateSaleTotal() {
  const cents = state.sale.items.reduce((value, item) => value + (parseMoney(item.price) ?? 0) * (Number(item.quantity) || 0), 0);
  document.querySelector('#sale-total').textContent = money(cents);
}

function previewSummary() {
  updateSummary({ ...state.summary, cents: parseMoney(state.summary.amount) }, state.daily.individual);
}

async function establish(session, { feedback = true } = {}) {
  if (!session) return false;
  try {
    const profile = await service.profile(session.user.id);
    if (!profile) throw new Error('Esta cuenta no tiene permiso para entrar. Contacta al administrador.');
    const [products, staff] = await Promise.all([service.catalog(), service.staff()]);
    state.user = profile;
    state.pendingSale = readPending();
    state.products = products;
    state.staff = staff;
    state.filters = emptyFilters();
    state.loginError = '';
    state.ready = true;
    const recovered = await recoverSale();
    await go(recovered ? 'history' : (location.hash.slice(1) || 'home'), { updateUrl: recovered === true });
    return true;
  } catch (error) {
    if (feedback) state.loginError = error.message;
    return false;
  }
}

function clearSession() {
  if (state.user) {
    try { localStorage.removeItem(draftKey()); } catch { /* storage may be unavailable */ }
  }
  reportSequence++;
  dailySequence++;
  Object.assign(state, { user: null, rows: [], products: [], staff: [], sale: null,
    summary: null, daily: null, product: null, void: null, loginError: '', pendingSale: null,
    email: '', ready: true, working: false });
  notice.textContent = '';
  history.replaceState(null, '', location.pathname + location.search);
  render();
}

function download() {
  const names = Object.fromEntries(state.staff.map(person => [person.id, person.name]));
  const result = csv(filtered(state.rows, state.filters), names);
  const url = URL.createObjectURL(new Blob([result], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'vaiyo-ventas-' + state.filters.from + '-' + state.filters.to + '.csv';
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openRow(id, voiding = false) {
  const row = state.rows.find(candidate => candidate.id === id);
  if (!row || row.voided_at || state.user.role !== 'admin') return;
  if (voiding) {
    state.void = { ...row, request: crypto.randomUUID() };
    go('void');
  } else if (row.kind === 'summary') {
    state.summary = blankSummary(row.day, row.channel);
    go('summary', { preserve: true });
  } else {
    if (state.pendingSale) return go('sale');
    state.sale = saleFromRow(row);
    go('sale', { preserve: true });
  }
}

async function sendLink(button) {
  const form = button.form;
  if (!form.email.reportValidity()) return;
  state.email = form.email.value.trim();
  if (!/^[^\s@]+@[^\s@]+$/.test(state.email)) {
    formError(form, 'Escribe tu correo para recibir un enlace.');
    form.email.focus();
    return;
  }
  state.working = true;
  button.disabled = true;
  try {
    await service.sendLink(state.email);
    state.loginError = '';
    render();
    showNotice('Busca el enlace de acceso en tu correo.');
    document.querySelector('[name=email]').focus();
  } catch (error) {
    formError(form, error.message);
  } finally {
    state.working = false;
    button.disabled = false;
  }
}

async function command(button) {
  const { action, id, index } = button.dataset;
  switch (action) {
    case 'send-link': await sendLink(button); break;
    case 'logout':
      try {
        const reload = await service.logout();
        clearSession();
        if (reload) location.reload();
      } catch (error) { showNotice(error.message); }
      break;
    case 'refresh': await loadReports(); break;
    case 'refresh-daily': await loadDaily(); break;
    case 'check-sale':
      if (await recoverSale({ explain: true })) await go('history');
      break;
    case 'clear-filters': state.filters = emptyFilters(); await loadReports(); break;
    case 'export': download(); break;
    case 'edit-row': openRow(id); break;
    case 'void-row': openRow(id, true); break;
    case 'add-item':
      syncSale(button.form);
      state.sale.items.push(newItem());
      render();
      document.querySelector('.line-item:last-of-type select')?.focus();
      break;
    case 'remove-item':
      syncSale(button.form);
      state.sale.items.splice(Number(index), 1);
      storeDraft();
      render();
      document.querySelector('[data-action=add-item]').focus();
      break;
    case 'edit-product':
      state.product = { ...state.products.find(product => product.id === id), request: crypto.randomUUID() };
      render();
      document.querySelector('#product input').focus();
      break;
    case 'cancel-product': state.product = null; render(); break;
  }
}

app.addEventListener('click', event => {
  const target = event.target.closest('[data-route],[data-period],[data-action]');
  if (!target) return;
  event.preventDefault();
  if (state.working) return;
  if (target.dataset.route) go(target.dataset.route);
  else if (target.dataset.period) {
    const fields = document.querySelector('#filters');
    if (fields) {
      const { start, end } = fieldValues(fields);
      if (start && end && start > end) return formError(fields, 'La hora inicial debe ser anterior a la hora final.');
      state.filters = { ...state.filters, ...fieldValues(fields), voided: fields.voided?.checked === true };
    }
    state.filters = { ...state.filters, ...reportPeriod(target.dataset.period) };
    state.group = null;
    loadReports();
  } else command(target);
});

app.addEventListener('input', event => {
  const form = event.target.form;
  if (state.working) return;
  if (form?.id === 'sale') {
    const element = event.target;
    if (element.name === 'product_id') {
      const product = state.products.find(p => p.id === element.value);
      const historic = state.sale.items.find(item => item.product_id === element.value && item.unit_cents != null);
      element.closest('.line-item').querySelector('[name=price]').value = centsInput(historic?.unit_cents ?? product?.price_cents);
    }
    syncSale(form);
    updateSaleTotal();
    if (event.target.name === 'day' || event.target.name === 'channel') loadSaleContext();
  }
  if (form?.id === 'summary' && !['day', 'channel'].includes(event.target.name)) {
    const { day, channel, ...other } = fieldValues(form);
    Object.assign(state.summary, other);
    previewSummary();
  }
});

app.addEventListener('change', event => {
  const field = event.target;
  const form = field.form;
  if (state.working) return;
  if (field.name === 'group') { state.group = field.value; render(); return; }
  if (form?.id === 'summary' && ['day', 'channel'].includes(field.name) && form.day.reportValidity()) {
    const { day, channel } = fieldValues(form);
    state.summary = blankSummary(day, channel);
    loadDaily();
  }
  if (form?.id === 'filters') {
    if (field.name === 'from' || field.name === 'to') {
      if (form.period.value === 'date' && field.name === 'from') form.to.value = form.from.value;
      else form.period.value = 'custom';
    }
    if (field.name === 'period' && !['custom', 'date'].includes(field.value)) {
      const { from, to } = reportPeriod(field.value);
      form.from.value = from;
      form.to.value = to;
    }
  }
});

async function saveSale(form) {
  syncSale(form);
  const { id, version, request, day, time, channel, payment, customer, district, notes, items } = state.sale;
  const lines = items.map(item => ({ product_id: item.product_id, quantity: Number(item.quantity), unit_cents: parseMoney(item.price) }));
  if (lines.some(item => !item.product_id || item.unit_cents === null || item.unit_cents > 99999999)) {
    throw new Error('Elige un producto y revisa su precio.');
  }
  if (new Set(lines.map(item => item.product_id)).size !== lines.length) throw new Error('Agrupa en una línea las unidades del mismo producto.');
  rememberPending(state.sale);
  try {
    await service.change('sale', { id, version, day, time, channel, payment, customer, district, notes, items: lines }, request);
  } catch (error) {
    const recovered = await recoverSale();
    if (!recovered) {
      if (recovered === false && error.rolledBack) {
        state.pendingSale = null;
        try { localStorage.removeItem(receiptKey()); } catch { /* the server rejected the write */ }
        throw error;
      }
      render();
      throw new Error(error.message + ' Conservamos la solicitud para comprobar el guardado o reintentar.');
    }
  }
  forgetPending(request);
  state.sale = null;
  if (day !== today() && !id) state.filters = { ...emptyFilters(), period: 'date', from: day, to: day };
  return { route: id || day !== today() ? 'history' : 'home', message: id ? 'Corrección guardada.' : 'Venta guardada.' };
}

async function saveSummary(form) {
  const { id, version, request } = state.summary;
  const { day, channel, mode, orders, jugs, amount, notes } = fieldValues(form);
  const cents = parseMoney(amount);
  if (cents === null || cents > 9999999999999) throw new Error('Escribe un importe válido.');
  if (mode === 'target' && (Number(orders) < state.daily.individual.orders || Number(jugs) < state.daily.individual.jugs ||
      cents < state.daily.individual.cents)) throw new Error('Revisa los totales. Son menores que las ventas individuales.');
  await service.change('summary', { id, version, day, channel, mode, orders: Number(orders), jugs: Number(jugs),
    amount_cents: cents, notes }, request);
  if (day < state.filters.from || day > state.filters.to) {
    state.filters = { ...emptyFilters(), period: 'date', from: day, to: day };
  }
  return { route: 'history', message: id ? 'Resumen actualizado.' : 'Resumen guardado.' };
}

async function saveAction(form) {
  if (form.id === 'login') {
    const data = fieldValues(form);
    state.email = data.email.trim();
    const session = await service.password(state.email, data.password);
    state.working = false;
    if (!await establish(session)) {
      const message = state.loginError || 'No se pudo iniciar sesión.';
      await service.logout().catch(() => {});
      window.setTimeout(() => {
        state.loginError = message;
        if (!state.user) render();
      }, 0);
      throw new Error(message);
    }
    return {};
  }
  if (form.id === 'sale') return saveSale(form);
  if (form.id === 'summary') return saveSummary(form);
  if (form.id === 'void') {
    await service.change('void', { id: state.void.id, version: state.void.updated_at, reason: fieldValues(form).reason }, state.void.request);
    state.void = null;
    state.filters.voided = true;
    return { route: 'history', message: 'Venta anulada.' };
  }
  if (form.id === 'product') {
    const saved = state.product ?? (state.product = { request: crypto.randomUUID() });
    const { name, price } = fieldValues(form);
    const cents = parseMoney(price);
    if (cents === null || cents > 99999999) throw new Error('Escribe un precio válido.');
    await service.change('product', { id: saved.id, version: saved.updated_at, name, price_cents: cents,
      is_jug: form.is_jug.checked, active: form.active.checked }, saved.request);
    state.products = await service.catalog();
    state.product = null;
    return { route: 'settings', message: 'Producto guardado.' };
  }
  if (form.id === 'staff') {
    const data = fieldValues(form);
    await service.setStaff({ ...data, active: form.active.checked });
    state.staff = await service.staff();
    return { route: 'settings', message: 'Acceso actualizado.' };
  }
  return {};
}

app.addEventListener('submit', async event => {
  const form = event.target;
  event.preventDefault();
  if (state.working || !form.reportValidity()) return;
  if (form.id === 'filters') {
    const fields = fieldValues(form);
    if (fields.period === 'date') fields.to = fields.from;
    if (fields.from > fields.to) return formError(form, 'La fecha inicial debe ser anterior a la fecha final.');
    if (fields.start && fields.end && fields.start > fields.end) return formError(form, 'La hora inicial debe ser anterior a la hora final.');
    state.filters = { ...state.filters, ...fields, voided: form.voided?.checked === true };
    state.group = null;
    return loadReports();
  }
  state.working = true;
  const submit = submitButton(form);
  const buttonText = submit.textContent;
  submit.disabled = true;
  submit.textContent = form.id === 'login' ? 'Entrando…' : 'Guardando…';
  formError(form, '');
  try {
    if (!navigator.onLine) throw new Error('Sin conexión. Cuando vuelva internet, intenta guardar de nuevo.');
    const result = await saveAction(form);
    state.working = false;
    if (result.message) showNotice(result.message);
    if (result.route) await go(result.route);
  } catch (error) {
    formError(document.getElementById(form.id) ?? form, error.message);
  } finally {
    state.working = false;
    submit.disabled = form.id === 'summary' && Boolean(state.daily?.error);
    submit.textContent = buttonText;
  }
});

window.addEventListener('popstate', () => {
  if (location.hash !== '#main') go(location.hash.slice(1), { updateUrl: false });
});
window.addEventListener('offline', () => { const bar = document.querySelector('#network'); if (bar) bar.hidden = false; });
window.addEventListener('online', () => { const bar = document.querySelector('#network'); if (bar) bar.hidden = true; });
service.authChanges(clearSession);

try {
  if (!await establish(await service.session())) {
    state.ready = true;
    render();
  }
} catch (error) {
  state.ready = true;
  state.loginError = error.message;
  render();
}

if ('serviceWorker' in navigator && !localDemo) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
