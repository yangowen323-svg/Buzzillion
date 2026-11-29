import { expect, it } from 'vitest';
import { supabaseEnvironment } from '../lib/security/environment';
import { securityHeaders } from '../lib/security/headers';

const settings = {
  VERCEL: '1', SUPABASE_URL: 'https://example.supabase.co', BUZZILLION_APP_ORIGIN: 'https://beta.example.test',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture-example-2345', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_fixture-example-2345',
};

it('accepts explicit HTTPS origins and rejects malformed or hosted loopback configuration', () => {
  expect(supabaseEnvironment(settings)?.url).toBe('https://example.supabase.co');
  for (const url of ['https://example.supabase.co/path', 'https://any@example.supabase.co', 'http://127.0.0.1:54321']) {
    expect(supabaseEnvironment({ ...settings, SUPABASE_URL: url })).toBeNull();
  }
  expect(supabaseEnvironment({ ...settings, SUPABASE_SERVICE_ROLE_KEY: settings.SUPABASE_PUBLISHABLE_KEY })).toBeNull();
  expect(supabaseEnvironment({ ...settings,
    SUPABASE_PUBLISHABLE_KEY: settings.SUPABASE_SERVICE_ROLE_KEY + '-wrong-project' })).toBeNull();
  expect(supabaseEnvironment({ ...settings, BUZZILLION_APP_ORIGIN: 'https://beta.example.test?mode=debug' })).toBeNull();
});

it('distinguishes legacy public and privileged key roles', () => {
  const jwt = (role: string) => 'fixture.' + btoa(JSON.stringify({ role })) + '.signature';
  expect(supabaseEnvironment({ ...settings, SUPABASE_PUBLISHABLE_KEY: jwt('anon'),
    SUPABASE_SERVICE_ROLE_KEY: jwt('service_role') })).not.toBeNull();
  expect(supabaseEnvironment({ ...settings, SUPABASE_PUBLISHABLE_KEY: jwt('service_role') })).toBeNull();
});

it('issues per-response script nonces and restricts the page origin, framing, and caching', () => {
  const request = new Request('https://beta.example.test/');
  const first = securityHeaders(request);
  const second = securityHeaders(request);
  expect(first.nonce).not.toBe(second.nonce);
  expect(first.policy).toContain(`'nonce-${first.nonce}' 'strict-dynamic'`);
  expect(first.policy).toContain("frame-ancestors 'none'");
  expect(first.headers.get('cache-control')).toBe('private, no-store');
  expect(first.headers.get('strict-transport-security')).toBe('max-age=31536000');
});
