import { supabasePublishableKey, supabaseUrl } from '../sales-panel/src/auth-config.js';

export const salesLoginPath = '/admin/ventas/acceso';
const accountAlias = 'aguavaiyo.111';
const responseHeaders = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };

function reply(status, value) {
  return Response.json(value, { status, headers: responseHeaders });
}

export async function salesLogin(request, env, fetchAuth = fetch) {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { ...responseHeaders, Allow: 'POST' } });
  }
  if (request.headers.get('origin') !== new URL(request.url).origin) {
    return reply(403, { error: 'origin_denied' });
  }
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return reply(415, { error: 'invalid_request' });
  }
  if (!env.ORDER_LIMITER || !env.VAIYO_ALIAS_EMAIL) {
    return reply(503, { error: 'login_unavailable' });
  }

  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const { success } = await env.ORDER_LIMITER.limit({ key: 'vaiyo-login:' + ip });
  if (!success) return reply(429, { error: 'rate_limited' });

  const body = await request.json().catch(() => null);
  const alias = typeof body?.alias === 'string' ? body.alias.trim().toLowerCase() : '';
  const password = body?.password;
  if (alias !== accountAlias || typeof password !== 'string' || !password || password.length > 256) {
    return reply(401, { error: 'invalid_credentials' });
  }

  try {
    const response = await fetchAuth(supabaseUrl + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { apikey: supabasePublishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: env.VAIYO_ALIAS_EMAIL, password }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      if (response.status === 429) return reply(429, { error: 'rate_limited' });
      if (response.status === 400 || response.status === 401) return reply(401, { error: 'invalid_credentials' });
      return reply(503, { error: 'login_unavailable' });
    }
    const { access_token, refresh_token } = await response.json();
    if (typeof access_token !== 'string' || typeof refresh_token !== 'string') {
      return reply(503, { error: 'login_unavailable' });
    }
    return reply(200, { access_token, refresh_token });
  } catch {
    return reply(503, { error: 'login_unavailable' });
  }
}
