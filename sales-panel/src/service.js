import { createClient } from '@supabase/supabase-js';
import { supabasePublishableKey, supabaseUrl } from './auth-config.js';
const commercial = ['aguavaiyo.com', 'www.aguavaiyo.com'].includes(location.hostname);
const canonicalPath = commercial ? '/admin/ventas/' : new URL('./', location.href).pathname;
const authRedirect = (commercial ? 'https://aguavaiyo.com' : location.origin) + canonicalPath;
const authKey = 'vaiyo-auth-' + canonicalPath.replace(/[^a-z0-9]/gi, '');

export const localDemo = ['127.0.0.1', 'localhost'].includes(location.hostname)
  && new URLSearchParams(location.search).has('demo');

const client = createClient(supabaseUrl, supabasePublishableKey, {
  auth: { flowType: 'implicit', storageKey: authKey },
  global: {
    fetch: (input, options = {}) => fetch(input, {
      ...options, cache: 'no-store',
      signal: options.signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)])
        : options.signal ?? (typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(15000) : undefined),
    }),
  },
});

function result({ data, error }) {
  if (!error) return data;
  if (error.code === '23505') throw new Error('Ya existe un registro con esos datos.');
  if (error.code === '23514' || error.code === '22P02' || error.code === '22003') {
    throw new Error('Revisa los valores que ingresaste.');
  }
  if (error.code === 'P0001' || error.code === '42501') {
    const failure = new Error(error.message);
    failure.rolledBack = !error.message.startsWith('Esta solicitud ya se utilizó');
    throw failure;
  }
  if (error.status === 400 || error.status === 401) throw new Error('Verifica los datos de acceso e inténtalo de nuevo.');
  if (error.status === 429) throw new Error('Has hecho varios intentos. Espera un momento y vuelve a intentar.');
  throw new Error('No se pudo completar la operación. Revisa tu conexión e inténtalo de nuevo.');
}

async function signIn(identifier, password) {
  if (identifier.includes('@')) {
    return result(await client.auth.signInWithPassword({ email: identifier, password })).session;
  }
  if (!commercial) throw new Error('Para entrar con usuario abre el panel en aguavaiyo.com.');
  const response = await fetch('/admin/ventas/acceso', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ alias: identifier, password }),
    cache: 'no-store',
  }).catch(() => null);
  if (!response?.ok) return result({ error: { status: response?.status } });
  return result(await client.auth.setSession(await response.json())).session;
}

function liveService() {
  return {
    session: async () => result(await client.auth.getSession()).session,
    authChanges: callback => client.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT') setTimeout(callback, 0);
    }),
    password: signIn,
    sendLink: async email => result(await client.auth.signInWithOtp({
      email, options: { shouldCreateUser: false, emailRedirectTo: authRedirect },
    })),
    logout: async () => {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (!error) return false;
      localStorage.removeItem(authKey);
      return true;
    },
    profile: async id => result(await client.from('profiles').select('*').eq('id', id).eq('active', true).maybeSingle()),
    catalog: async () => result(await client.from('products').select('*').order('name')),
    staff: async () => result(await client.from('profiles').select('id,name,role,active').order('name')),
    sale: async id => result(await client.from('ledger').select('*').eq('kind', 'sale').eq('id', id).maybeSingle()),
    receipt: async request => result(await client.rpc('sale_receipt', { p_request: request })),
    rows: async (from, to) => {
      const rows = [];
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const page = result(await client.from('ledger').select('*').gte('day', from).lte('day', to)
          .order('day', { ascending: false }).order('id').range(offset, offset + pageSize - 1));
        rows.push(...page);
        if (page.length < pageSize) return rows;
      }
    },
    change: async (action, data, request) =>
      result(await client.rpc('change_ledger', { p_request: request, p_action: action, p_data: data })),
    setStaff: async ({ email, name, role, active }) => result(await client.rpc('set_staff', {
      p_email: email, p_name: name, p_role: role, p_active: active,
    })),
  };
}

function demoService() {
  const key = 'vaiyo-demo-v1';
  const loseResponse = new URLSearchParams(location.search).has('dropResponse');
  let lostRequest;
  const user = { id: 'demo-admin', name: 'Equipo Vaiyo', role: 'admin', active: true };
  const initial = {
    catalog: [
      { id: 'bidon', name: 'Bidón de 20 L', price_cents: 1200, is_jug: true, active: true },
      { id: 'caja', name: 'Caja de 20 L', price_cents: 1800, is_jug: false, active: true },
      { id: 'botella', name: 'Botella de 500 ml', price_cents: 150, is_jug: false, active: true },
      { id: 'pack', name: 'Pack de 15 botellas', price_cents: 1800, is_jug: false, active: true },
    ],
    rows: [],
    requests: {},
  };
  const read = () => JSON.parse(localStorage.getItem(key) ?? 'null') ?? structuredClone(initial);
  const write = data => localStorage.setItem(key, JSON.stringify(data));
  const error = message => { throw new Error(message); };
  const recoveryCall = async (action, id, payload) => {
    const response = await fetch('/__recovery', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, id, payload }) });
    if (!response.ok) error('No respondió la comprobación de PostgreSQL.');
    return response.json();
  };
  return {
    session: async () => ({ user }), authChanges: () => {},
    logout: async () => {}, profile: async () => user,
    catalog: async () => loseResponse
      ? [{ id: '00000000-0000-4000-9000-000000000932', name: 'Bidón QA', price_cents: 1200, is_jug: true, active: true }]
      : read().catalog,
    staff: async () => [user],
    sale: async id => read().rows.find(row => row.id === id),
    receipt: async request => {
      if (lostRequest === request) error('No se pudo comprobar el guardado.');
      if (loseResponse) return recoveryCall('receipt', request);
      return read().requests[request] ?? null;
    },
    rows: async (from, to) => {
      if (loseResponse) return recoveryCall('rows', null, { from, to });
      const { rows } = read();
      return rows.filter(row => row.day >= from && row.day <= to).map(row => {
        if (row.mode !== 'target') return row;
        const sales = rows.filter(sale => sale.day === row.day && sale.channel === row.channel
          && sale.kind === 'sale' && !sale.voided_at);
        const counts = sales.reduce((value, sale) => ({
          jugs: value.jugs + sale.jugs, cents: value.cents + sale.amount_cents,
        }), { jugs: 0, cents: 0 });
        return { ...row, orders: Math.max(0, row.entered_orders - sales.length),
          jugs: Math.max(0, row.entered_jugs - counts.jugs),
          amount_cents: Math.max(0, row.entered_cents - counts.cents),
          discrepancy: counts.jugs > row.entered_jugs || counts.cents > row.entered_cents || sales.length > row.entered_orders };
      });
    },
    change: async (action, data, request) => {
      if (!navigator.onLine) error('Sin conexión. Conserva el borrador y vuelve a intentar.');
      if (loseResponse && action === 'sale') {
        try {
          return await recoveryCall(action, request, data);
        } catch {
          lostRequest = request;
          error('La respuesta de la venta no llegó.');
        }
      }
      const db = read();
      if (db.requests[request]) return db.requests[request];
      const id = data.id || crypto.randomUUID();
      const version = new Date().toISOString();
      const index = db.rows.findIndex(row => row.id === id);
      let row = db.rows[index] ?? { id, created_by: user.id };
      if (action === 'sale') {
        const items = data.items.map(item => {
          const product = db.catalog.find(entry => entry.id === item.product_id);
          return { ...item, product_name: product.name, is_jug: product.is_jug };
        });
        row = { ...row, ...data, id, kind: 'sale', items,
          occurred_at: new Date(data.day + 'T' + data.time + '-05:00').toISOString(), orders: 1,
          jugs: items.reduce((n, item) => n + (item.is_jug ? item.quantity : 0), 0),
          amount_cents: items.reduce((n, item) => n + item.quantity * item.unit_cents, 0) };
      } else if (action === 'summary') {
        row = { ...row, ...data, id, kind: 'summary', items: [],
          entered_cents: data.amount_cents, entered_orders: data.orders, entered_jugs: data.jugs };
      } else if (action === 'void') {
        row = { ...row, voided_at: version, void_reason: data.reason };
      } else if (action === 'product') {
        const index = db.catalog.findIndex(product => product.id === id);
        const product = { ...data, id, updated_at: version };
        if (index < 0) db.catalog.push(product);
        else db.catalog[index] = product;
        db.requests[request] = id;
        write(db);
        return id;
      } else {
        error('Acción inválida.');
      }
      row.updated_at = version;
      if (index < 0) db.rows.push(row);
      else db.rows[index] = row;
      db.requests[request] = id;
      write(db);
      return id;
    },
    setStaff: async () => error('La gestión de usuarios requiere el entorno real.'),
  };
}

export const service = localDemo ? demoService() : liveService();
