function hasKeyRole(key: string, role: 'anon' | 'service_role') {
  const prefix = role === 'anon' ? 'sb_publishable_' : 'sb_secret_';
  if (key.startsWith(prefix) && /^[A-Za-z0-9_-]{16,}$/.test(key.slice(prefix.length))) return true;
  const jwt = key.split('.');
  if (jwt.length !== 3) return false;
  try {
    return JSON.parse(atob(jwt[1].replaceAll('-', '+').replaceAll('_', '/'))).role === role;
  } catch { return false; }
}

export function supabaseEnvironment(env: Record<string, string | undefined> = process.env) {
  const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: publicKey, SUPABASE_SERVICE_ROLE_KEY: secretKey,
    BUZZILLION_APP_ORIGIN: appOrigin } = env;
  if (!url || !publicKey?.trim() || !secretKey?.trim() || secretKey === publicKey) return null;
  try {
    const hosted = env.VERCEL === '1';
    const validOrigin = (value: string) => {
      const parsed = new URL(value);
      const local = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
      const secure = parsed.protocol === 'https:' || (!hosted && local && parsed.protocol === 'http:');
      return secure && parsed.origin === value && (!hosted || !local) ? parsed.origin : null;
    };
    const upstream = validOrigin(url.replace(/\/$/, ''));
    if (!upstream || !appOrigin || !validOrigin(appOrigin)) return null;
    const localFixture = !hosted && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(upstream).hostname);
    if ((!localFixture || publicKey.startsWith('sb_secret_') || publicKey.includes('.'))
      && !hasKeyRole(publicKey, 'anon')) return null;
    if (!localFixture && !hasKeyRole(secretKey, 'service_role')) return null;
    return { url: upstream, publicKey, secretKey, google: env.BUZZILLION_GOOGLE_AUTH === 'true' };
  } catch { return null; }
}
