import assert from 'node:assert/strict';
import test from 'node:test';
import { salesLogin } from '../../lib/vaiyo-login.mjs';

const origin = 'https://aguavaiyo.example';
const env = {
  VAIYO_ALIAS_EMAIL: 'admin@example.test',
  ORDER_LIMITER: { limit: async () => ({ success: true }) },
};

function request({ alias = 'aguavaiyo.111', from = origin } = {}) {
  return new Request(origin + '/admin/ventas/acceso', {
    method: 'POST',
    headers: { origin: from, 'Content-Type': 'application/json', 'cf-connecting-ip': '192.0.2.10' },
    body: JSON.stringify({ alias, password: 'test-password' }),
  });
}

test('El alias usa el correo configurado y devuelve solo la sesión', async () => {
  const response = await salesLogin(request(), env, async (url, options) => {
    assert.match(url, /\/auth\/v1\/token\?grant_type=password$/);
    assert.deepEqual(JSON.parse(options.body), { email: env.VAIYO_ALIAS_EMAIL, password: 'test-password' });
    return Response.json({ access_token: 'test-access', refresh_token: 'test-refresh', user: { email: env.VAIYO_ALIAS_EMAIL } });
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { access_token: 'test-access', refresh_token: 'test-refresh' });
});

test('El límite de intentos, el origen ajeno y los alias inválidos no llegan a Supabase', async () => {
  const upstream = () => assert.fail('Solicitud rechazada enviada a Supabase');
  assert.equal((await salesLogin(request({ from: 'https://example.net' }), env, upstream)).status, 403);
  assert.equal((await salesLogin(request({ alias: 'otro' }), env, upstream)).status, 401);
  const throttled = { ...env, ORDER_LIMITER: { limit: async () => ({ success: false }) } };
  assert.equal((await salesLogin(request(), throttled, upstream)).status, 429);
});
