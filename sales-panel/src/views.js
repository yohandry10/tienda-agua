import { adjustment, channels, dateLabel, filtered, money, payments, periods,
  salesSeries, sum, time, today } from './domain.js';

export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

export const routes = {
  home: 'Inicio', sale: 'Registrar venta', summary: 'Registro diario',
  history: 'Historial', reports: 'Reportes', settings: 'Configuración',
};

export const option = (value, label, selected) =>
  '<option value="' + esc(value) + '"' + (selected === value ? ' selected' : '') + '>' + esc(label) + '</option>';
const options = (items, selected) => Object.entries(items).map(([value, label]) => option(value, label, selected)).join('');
const label = (text, control) => '<label><span>' + text + '</span>' + control + '</label>';
const select = (name, items, val, empty = null) => '<select name="' + name + '">' +
  (empty === null ? '' : option('', empty, val)) + options(items, val) + '</select>';
const input = (name, value, attributes = '') =>
  '<input name="' + name + '" value="' + esc(value) + '" ' + attributes + '>';
const dateInput = (name, date) => input(name, date, 'type="date" min="2000-01-01" max="' + today() + '" required');
const action = (text, actionName, extra = '') =>
  '<button type="button" class="button secondary" data-action="' + actionName + '" ' + extra + '>' + text + '</button>';
const primary = text => '<button type="submit" class="button primary">' + text + '</button>';
const link = (route, text, style = 'secondary') =>
  '<a class="button ' + style + '" href="#' + route + '" data-route="' + route + '">' + text + '</a>';
const header = (title, subtitle = '', actions = '') =>
  '<header class="page-head"><div><h1>' + title + '</h1>' +
  (subtitle ? '<p>' + subtitle + '</p>' : '') + '</div>' +
  (actions ? '<div class="actions">' + actions + '</div>' : '') + '</header>';

export function shell(s, content) {
  const menu = Object.entries(routes).filter(([id]) => id !== 'settings' || s.user.role === 'admin')
    .map(([id, title]) => '<a href="#' + id + '" data-route="' + id + '"' +
      (id === s.route ? ' aria-current="page"' : '') + '>' + title + '</a>').join('');
  return `<header class="top">
    <div class="top-inner">
      <a class="brand" href="#home" data-route="home"><img src="./assets/vaiyo.svg" alt=""><span>Vaiyo</span><span>Ventas</span></a>
      <div class="account"><span>${esc(s.user.name)}</span>
      ${s.demo ? '<small>Demostración local</small>' : action('Salir', 'logout')}</div>
    </div>
    <nav class="nav" aria-label="Menú principal">${menu}</nav>
  </header>
  <div id="network" class="network" role="status" ${navigator.onLine ? 'hidden' : ''}>Sin conexión. Puedes conservar el borrador y guardar cuando vuelva internet.</div>
  <main id="main" class="layout" tabindex="-1">${s.pendingSale ? '<div class="callout warning pending"><p>Hay una venta cuyo guardado falta confirmar.</p>' +
    action('Comprobar guardado', 'check-sale') + (s.route !== 'sale' ? ' ' + link('sale','Abrir venta') : '') + '</div>' : ''}${content}</main>`;
}

export function login(email = '') {
  return `<main id="main" class="signin">
    <div class="signin-aside"><div class="brand"><img src="./assets/vaiyo.svg" alt=""><span>Vaiyo</span><span>Ventas</span></div>
    <h1>Registro de ventas</h1><p>Consulta y guarda las ventas de tu negocio.</p></div>
    <section class="signin-content" aria-label="Acceso al panel">
      <h2>Iniciar sesión</h2>
      <form id="login" class="stack">
        ${label('Usuario o correo', input('email', email, 'type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="254"'))}
        ${label('Contraseña', input('password', '', 'type="password" autocomplete="current-password" required'))}
        ${primary('Entrar')}
        ${action('Enviarme un enlace por correo', 'send-link')}
        <p class="form-message" role="alert"></p>
      </form>
    </section>
  </main>`;
}

function filters(s, advanced) {
  const f = s.filters;
  const quick = [['today', 'Hoy'], ['week', 'Semana'], ['month', 'Mes'], ['year', 'Año']]
    .map(([id, title]) => '<button type="button" data-period="' + id + '" aria-pressed="' + (f.period === id) + '">' + title + '</button>').join('');
  const products = Object.fromEntries(s.products.map(p => [p.id, p.name]));
  const team = Object.fromEntries(s.staff.map(p => [p.id, p.name]));
  return `<div class="filter-bar">
    <div class="segments" role="group" aria-label="Período">${quick}</div>
    <p class="date-range">${esc(f.from === f.to ? dateLabel(f.from) : dateLabel(f.from, true) + ' al ' + dateLabel(f.to))}</p>
  </div>
  ${advanced ? `<form id="filters" class="filters panel">
    <div class="fields filter-fields">
      ${label('Período', select('period', periods, f.period))}
      ${label('Desde', dateInput('from', f.from > today() ? today() : f.from))}
      ${label('Hasta', dateInput('to', f.to > today() ? today() : f.to))}
      ${label('Canal', select('channel', channels, f.channel, 'Todos'))}
    </div>
    <details ${f.start || f.end || f.product || f.payment || f.district || f.staff || f.voided || f.sort !== 'date' ? 'open' : ''}>
      <summary>Más filtros</summary>
      <div class="fields filter-fields">
        ${label('Hora desde', input('start', f.start, 'type="time"'))}
        ${label('Hora hasta', input('end', f.end, 'type="time"'))}
        ${label('Producto', select('product', products, f.product, 'Todos'))}
        ${label('Pago', select('payment', payments, f.payment, 'Todos'))}
        ${label('Distrito', input('district', f.district, 'maxlength="80"'))}
        ${label('Registrado por', select('staff', team, f.staff, 'Todas las personas'))}
        ${label('Orden', select('sort', { date: 'Más recientes', amount: 'Mayor importe', hour: 'Hora más temprana' }, f.sort))}
        ${s.user.role === 'admin' ? '<label class="check"><input name="voided" type="checkbox"' + (f.voided ? ' checked' : '') + '> Mostrar anuladas</label>' : ''}
      </div>
    </details>
    <p class="form-message" role="alert"></p>
    <div class="actions">${primary('Aplicar filtros')}${action('Limpiar', 'clear-filters')}</div>
    ${f.product ? '<p class="muted">El importe incluye toda la venta que contiene el producto elegido.</p>' : ''}
  </form>` : ''}`;
}

function metrics(rows, previous = null) {
  const { cents, jugs, orders } = sum(rows.filter(row => !row.voided_at));
  const previousCents = previous === null ? null : sum(previous.filter(row => !row.voided_at)).cents;
  const change = previousCents === null ? '' : '<small>Período anterior completo: ' + money(previousCents) + '</small>';
  return `<dl class="metrics">
    <div><dt>Ingresos por ventas</dt><dd>${money(cents)}</dd>${change}</div>
    <div><dt>Pedidos</dt><dd>${orders}</dd></div>
    <div><dt>Bidones nuevos</dt><dd>${jugs}</dd></div>
    <div><dt>Por pedido</dt><dd>${money(orders ? Math.round(cents / orders) : 0)}</dd></div>
  </dl>`;
}

function chart(series, grouping) {
  if (!series.length) return '<p class="empty">Todavía no hay ventas para graficar en este período.</p>';
  const max = Math.max(1, ...series.map(([, value]) => value));
  return '<ul class="chart">' + series.map(([key, value]) => {
    let title = key;
    if (grouping === 'day') title = dateLabel(key, true);
    if (grouping === 'month') title = new Intl.DateTimeFormat('es-PE', { month: 'short', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(key + '-01T00:00:00Z'));
    return '<li><span>' + esc(title) + '</span><span class="track" aria-hidden="true"><span style="--width:' +
      (value / max * 100) + '%"></span></span><strong>' + money(value) + '</strong></li>';
  }).join('') + '</ul>';
}

function groups(rows, type) {
  const value = new Map();
  for (const row of rows) {
    if (row.voided_at) continue;
    if (type === 'product') {
      for (const item of row.items) value.set(item.product_name, (value.get(item.product_name) ?? 0) + item.quantity);
    } else {
      const payment = payments[row.payment];
      if (payment) value.set(payment, (value.get(payment) ?? 0) + 1);
    }
  }
  return [...value].sort((a, b) => b[1] - a[1]);
}

function ranking(title, items, unit) {
  return '<section class="panel"><h2>' + title + '</h2>' + (items.length
    ? '<ul class="rank">' + items.map(([name, measure]) => '<li><span>' + esc(name) + '</span><strong>' +
      measure + ' ' + unit + '</strong></li>').join('') + '</ul>'
    : '<p class="empty">Aún no hay ventas individuales en este período.</p>') + '</section>';
}

function list(rows, s, editable = false) {
  if (!rows.length) return '<p class="empty">Todavía no hay movimientos para este período.</p>';
  return '<ul class="ledger">' + rows.map(row => {
    const title = row.kind === 'summary' ? 'Resumen diario' : row.items.map(item => item.quantity + ' × ' + item.product_name).join(', ');
    const detail = [dateLabel(row.day, true), row.occurred_at && time(row.occurred_at), channels[row.channel],
      row.payment && row.payment !== 'unspecified' && payments[row.payment], row.district,
      (editable && s.staff.find(p => p.id === row.created_by)?.name)].filter(Boolean).join(' · ');
    const description = row.voided_at ? 'Anulada' + (row.void_reason ? ' · ' + row.void_reason : '') :
      row.discrepancy ? 'Revisar resumen. Las ventas individuales superan el total declarado.' : '';
    const edit = editable && s.user.role === 'admin' && !row.voided_at;
    return `<li><div><strong>${esc(title)}</strong><p>${esc(detail)}</p>
      ${description ? '<p class="row-alert">' + esc(description) + '</p>' : ''}</div>
      <div class="ledger-end"><strong>${money(row.amount_cents)}</strong>
      ${edit ? action('Corregir', 'edit-row', 'data-id="' + esc(row.id) + '"') : ''}
      ${edit && row.kind === 'sale' ? action('Anular', 'void-row', 'data-id="' + esc(row.id) + '"') : ''}</div></li>`;
  }).join('') + '</ul>';
}

export function dashboard(s) {
  const home = s.route === 'home';
  const reports = s.route === 'reports';
  const breadcrumb = home ? 'Consulta y registra los pedidos que recibes.' : '';
  const actions = home ? link('summary', 'Registro diario') + link('sale', 'Registrar venta', 'primary')
    : (s.user.role === 'admin' ? action('Descargar CSV', 'export', s.loading || s.loadError ? 'disabled' : '') : '');
  const setup = home && s.user.role === 'admin' && !s.products.some(item => item.active && item.price_cents !== null)
    ? '<p class="callout">Configura al menos un precio para empezar a registrar ventas. <a href="#settings" data-route="settings">Configurar productos</a></p>' : '';
  const top = header(home ? 'Control de ventas' : routes[s.route], breadcrumb, actions) + setup + filters(s, !home);
  if (s.loading) return top + '<p class="panel empty" role="status">Consultando ventas…</p>';
  if (s.loadError) return top + '<div class="panel"><p class="row-alert">' + esc(s.loadError) + '</p>' + action('Volver a intentar', 'refresh') + '</div>';
  const rows = filtered(s.rows, s.filters);
  const previous = filtered(s.rows, { ...s.filters, from: s.previous[0], to: s.previous[1] });
  const discrepancy = rows.some(row => row.discrepancy);
  const alert = discrepancy ? '<p class="callout warning">Hay resúmenes por conciliar. Revisa los movimientos marcados en el historial.</p>' : '';
  if (!home && !reports) return top + metrics(rows) + alert +
    '<section class="panel"><h2>Movimientos</h2>' + list(rows, s, true) + '</section>';

  const grouping = s.group || (s.filters.period === 'year' || s.filters.period === 'previousYear' ? 'month' : 'day');
  const series = salesSeries(rows, grouping);
  const graph = '<section class="panel"><div class="section-head"><h2>Ingresos en el período</h2>' +
    '<label><span class="visually-hidden">Agrupar gráfico</span>' +
    select('group', { day: 'Por día', month: 'Por mes', hour: 'Por hora' }, grouping) + '</label></div>' +
    (grouping === 'hour' ? '<p class="muted">Solo ventas con hora registrada.</p>' : '') + chart(series, grouping) + '</section>';
  const desc = series.reduce((best, value) => !best || value[1] > best[1] ? value : best, null);
  const best = desc ? '<p>Mayor ingreso · <strong>' +
    esc(grouping === 'day' ? dateLabel(desc[0], true) : desc[0]) + ' · ' + money(desc[1]) + '</strong></p>' : '';
  const whatsapp = sum(rows.filter(row => row.channel === 'whatsapp' && !row.voided_at)).cents;
  const right = home ? '<section class="panel"><div class="section-head"><h2>Últimos movimientos</h2>' + link('history', 'Ver historial') +
    '</div>' + list(rows.slice(0, 5), s) + '</section>' : '<section class="panel"><h2>Canal WhatsApp</h2><p class="amount">' + money(whatsapp) + '</p>' + best + '</section>';
  return top + metrics(rows, previous) + alert + '<div class="columns">' + graph + right + '</div>' +
    (reports ? '<div class="columns rankings">' + ranking('Productos vendidos', groups(rows, 'product'), 'unid.') +
      ranking('Métodos de pago', groups(rows, 'payment'), 'pedidos') + '</div>' : '');
}

export function saleForm(s) {
  const d = s.sale;
  const validCatalog = s.products.filter(p => p.active && (p.price_cents !== null || s.user.role === 'admin'));
  const lines = d.items.map((item, index) => {
    const products = s.products.filter(p => validCatalog.includes(p) || p.id === item.product_id);
    return '<div class="line-item" data-line="' + index + '">' +
      label('Producto', select('product_id', Object.fromEntries(products.map(p => [p.id, p.name])), item.product_id, 'Elige un producto')) +
      label('Cantidad', input('quantity', item.quantity, 'type="number" inputmode="numeric" min="1" max="10000" step="1" required')) +
      label('Precio unitario (S/)', input('price', item.price,
        'inputmode="decimal" placeholder="0.00" required ' + (s.user.role === 'admin' ? '' : 'readonly'))) +
      (d.items.length > 1 ? action('Quitar', 'remove-item', 'data-index="' + index + '" aria-label="Quitar producto ' + (index + 1) + '"') : '') + '</div>';
  }).join('');
  return header(d.id ? 'Corregir venta' : 'Registrar venta', '') +
    `<form id="sale" class="panel form-wide stack" novalidate>
      <div class="fields">
        ${label('Fecha', dateInput('day', d.day))}
        ${label('Hora de Lima', input('time', d.time, 'type="time" required'))}
        ${label('Canal', select('channel', channels, d.channel))}
      </div>
      <fieldset class="products"><legend>Productos del pedido</legend>${lines}
        ${action('Agregar producto', 'add-item', d.items.length >= 30 ? 'disabled' : '')}
      </fieldset>
      <details ${d.customer || d.district || d.notes || d.payment !== 'unspecified' ? 'open' : ''}>
        <summary>Pago, cliente y observaciones</summary>
        <div class="fields">
          ${label('Método de pago', select('payment', payments, d.payment))}
          ${label('Cliente (opcional)', input('customer', d.customer, 'maxlength="100"'))}
          ${label('Distrito (opcional)', input('district', d.district, 'maxlength="80"'))}
        </div>
        ${label('Observaciones (opcional)', '<textarea name="notes" maxlength="500" rows="2">' + esc(d.notes) + '</textarea>')}
      </details>
      <p id="sale-context" class="muted"></p>
      <p class="form-message" role="alert"></p>
      <div class="form-footer">
        <div><span>Total de la venta</span><output id="sale-total" class="amount"></output></div>
        <div class="actions">${link(d.id ? 'history' : 'home', 'Cancelar')}${primary(d.id ? 'Guardar corrección' : 'Guardar venta')}</div>
      </div>
    </form>`;
}

export function summaryForm(s) {
  const d = s.summary;
  const locked = s.daily.loading || Boolean(s.daily.error) || Boolean(d.id && s.user.role !== 'admin');
  return header('Registro diario', 'Guarda las ventas que faltan registrar o el total de la jornada.') +
    `<form id="summary" class="panel form-wide stack" novalidate>
      <div class="fields">
        ${label('Fecha de venta', dateInput('day', d.day))}
        ${label('Canal', select('channel', channels, d.channel))}
      </div>
      <section class="daily-base" aria-label="Ventas individuales ya registradas">
        <h2>Ventas individuales ya registradas</h2><p>${s.daily.loading ? 'Consultando…' : s.daily.error
          ? esc(s.daily.error) : s.daily.individual.orders + (s.daily.individual.orders === 1 ? ' pedido · ' : ' pedidos · ')
            + s.daily.individual.jugs + (s.daily.individual.jugs === 1 ? ' bidón nuevo · ' : ' bidones nuevos · ') + money(s.daily.individual.cents)}</p>
        ${s.daily.error ? action('Volver a consultar', 'refresh-daily') : ''}
        ${d.id && s.user.role !== 'admin' ? '<p>El administrador puede corregir este resumen.</p>' : ''}
      </section>
      ${label('¿Qué vas a registrar?', select('mode', { additional: 'Solo las ventas que faltan', target: 'El total de todo el día' }, d.mode))}
      <p id="mode-help" class="muted"></p>
      <div class="fields">
        ${label('Cantidad de pedidos', input('orders', d.orders, 'type="number" inputmode="numeric" min="0" max="1000000" required'))}
        ${label('Cantidad de bidones nuevos', input('jugs', d.jugs, 'type="number" inputmode="numeric" min="0" max="1000000" required'))}
        ${label('Ingresos (S/)', input('amount', d.amount, 'inputmode="decimal" placeholder="0.00" required'))}
      </div>
      ${label('Observaciones (opcional)', '<textarea name="notes" rows="2" maxlength="500">' + esc(d.notes) + '</textarea>')}
      <p id="summary-warning" class="row-alert" aria-live="polite"></p>
      <p class="form-message" role="alert"></p>
      <div class="form-footer">
        <div><span>Total del día para este canal</span><output id="daily-total" class="amount"></output></div>
        <div class="actions">${link('history', 'Ver historial')}
        <button type="submit" class="button primary" ${locked ? 'disabled' : ''}>${d.id ? 'Actualizar resumen' : 'Guardar resumen'}</button></div>
      </div>
    </form>`;
}

export function updateSummary(d, individual) {
  const { totals, discrepancy } = adjustment(d.mode, individual, {
    orders: Number(d.orders), jugs: Number(d.jugs), cents: d.cents ?? 0,
  });
  document.querySelector('#daily-total').textContent = money(totals.cents);
  document.querySelector('#mode-help').textContent = d.mode === 'target'
    ? 'Incluye las ventas individuales. El sistema calculará cuánto falta registrar.'
    : 'Incluye solo los pedidos que todavía no estén registrados.';
  document.querySelector('#summary-warning').textContent = d.mode === 'target' && discrepancy &&
    d.orders !== '' && d.jugs !== '' && d.amount !== '' ? 'El total ingresado es menor que las ventas individuales. Revisa los valores.' : '';
}

export function settings(s) {
  const d = s.product || {};
  return header('Configuración', 'Administra los productos, precios y permisos del panel.') +
    `<div class="columns settings"><section class="panel">
      <h2>Productos</h2>
      <ul class="ledger">${s.products.map(p => '<li><div><strong>' + esc(p.name) + '</strong><p>' +
        (p.active ? '' : 'Inactivo · ') + (p.price_cents === null ? 'Precio pendiente' : money(p.price_cents)) +
        '</p></div>' + action('Editar', 'edit-product', 'data-id="' + esc(p.id) + '"') + '</li>').join('')}</ul>
      <form id="product" class="stack">
        <h3>${d.id ? 'Editar producto' : 'Nuevo producto'}</h3>
        ${label('Nombre', input('name', d.name, 'required maxlength="100"'))}
        ${label('Precio (S/)', input('price', d.price_cents == null ? '' : (d.price_cents / 100).toFixed(2), 'inputmode="decimal" required'))}
        <label class="check"><input name="is_jug" type="checkbox" ${d.is_jug ? 'checked' : ''}> Contar como bidón</label>
        <label class="check"><input name="active" type="checkbox" ${d.active !== false ? 'checked' : ''}> Producto disponible</label>
        <p class="form-message" role="alert"></p>
        <div class="actions">${d.id ? action('Cancelar edición', 'cancel-product') : ''}${primary('Guardar producto')}</div>
      </form>
    </section>
    <section class="panel"><h2>Acceso del equipo</h2>
      <ul class="rank">${s.staff.map(p => '<li><span>' + esc(p.name) + '</span><strong>' +
        (p.role === 'admin' ? 'Administrador' : 'Operador') + (p.active ? '' : ' · Inactivo') + '</strong></li>').join('')}</ul>
      <form id="staff" class="stack">
        <p class="muted">Usa el correo de una cuenta ya creada para este panel.</p>
        ${label('Correo', input('email', '', 'required type="email"'))}
        ${label('Nombre', input('name', '', 'required maxlength="100"'))}
        ${label('Permiso', select('role', { operator: 'Operador', admin: 'Administrador' }, 'operator'))}
        <label class="check"><input name="active" type="checkbox" checked> Permitir asignación y acceso</label>
        <p class="form-message" role="alert"></p>${primary('Guardar acceso')}
      </form>
    </section></div>`;
}

export function voidForm(row) {
  return header('Anular venta', 'La venta quedará en el historial y se descontará de los ingresos.') +
    '<form id="void" class="panel form-wide stack"><p class="amount">' + money(row.amount_cents) +
    '</p>' + label('Motivo de la anulación', '<textarea name="reason" required maxlength="250" rows="3"></textarea>') +
    '<p class="form-message" role="alert"></p><div class="actions">' +
    link('history', 'Volver') + '<button type="submit" class="button danger">Confirmar anulación</button></div></form>';
}
