function realtimeSources() {
  try {
    const url = new URL(process.env.SUPABASE_URL ?? '');
    if (url.protocol === 'https:' || (process.env.VERCEL !== '1' && url.protocol === 'http:'
      && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
      return [url.origin, url.origin.replace(/^http/, 'ws')];
    }
  } catch { /* The site can run locally with accounts offline. */ }
  return [];
}

export function securityHeaders(request: Request) {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const development = process.env.NODE_ENV === 'development';
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    ["connect-src", "'self'", ...realtimeSources()].join(' '),
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
  const headers = new Headers({
    'content-security-policy': policy,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'x-robots-tag': 'noindex, nofollow',
    'cache-control': 'private, no-store',
  });
  if (new URL(request.url).protocol === 'https:') headers.set('strict-transport-security', 'max-age=31536000');
  return { nonce, policy, headers };
}
