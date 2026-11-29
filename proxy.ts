import { NextResponse, type NextRequest } from 'next/server';
import { betaOptions } from '@/lib/beta/config';
import { betaPath, gateExempt, isDisabledFeature, maintenanceFeedback, safeBetaReturn } from '@/lib/beta/paths';
import { betaAdmitted, betaCookieDigest, betaRequestOrigin, betaSetup } from '@/lib/beta/session';
import { securityHeaders } from '@/lib/security/headers';

export async function proxy(request: NextRequest) {
  const path = betaPath(request.nextUrl.pathname);
  const beta = betaOptions(process.env, betaRequestOrigin(request));
  const { nonce, policy, headers } = securityHeaders(request);
  const forwarded = new Headers(request.headers);
  forwarded.set('x-nonce', nonce);
  forwarded.set('content-security-policy', policy);
  const next = () => NextResponse.next({ request: { headers: forwarded } });
  const finish = (response: NextResponse) => {
    headers.forEach((value, name) => response.headers.set(name, value));
    if (!beta || beta.required || beta.maintenance) {
      response.headers.set('Cache-Control', 'private, no-store');
      response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    }
    return response;
  };
  const api = path.startsWith('/api/') || path === '/api';
  const navigation = !api && ['GET', 'HEAD'].includes(request.method);
  const unavailable = (message: string, disabled = false) => {
    const location = new URL(disabled ? '/feature-unavailable' : '/maintenance', request.url);
    const response = finish(navigation
      ? NextResponse.rewrite(location, { status: 503, request: { headers: forwarded } })
      : NextResponse.json({ error: message, code: disabled ? 'feature_disabled' : 'beta_unavailable' }, { status: 503 }));
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('Retry-After', '900');
    return response;
  };

  if (gateExempt(path)) return finish(next());
  if (!beta) return unavailable('Beta access is temporarily unavailable.');
  if (beta.maintenance && !maintenanceFeedback(path)) {
    return unavailable('Buzzillion is temporarily unavailable for maintenance.');
  }
  if (beta.required) {
    const setup = betaSetup(request);
    if (!setup) return unavailable('Beta access is temporarily unavailable.');
    const digest = betaCookieDigest(request, setup.name);
    try {
      if (!digest || !await betaAdmitted(digest, setup.origin)) {
        if (!navigation) return finish(NextResponse.json({
          error: 'A private beta invitation is required.', code: 'beta_required',
        }, { status: 403 }));
        const invite = new URL('/beta', setup.origin);
        const destination = safeBetaReturn(request.nextUrl.pathname);
        if (destination !== '/') invite.searchParams.set('next', destination);
        return finish(NextResponse.redirect(invite));
      }
    } catch {
      return unavailable('Beta access is temporarily unavailable.');
    }
  }
  if (isDisabledFeature(path, beta.disabledFeatures)) {
    return unavailable('This feature is temporarily unavailable.', true);
  }
  return finish(next());
}

export const config = {
  matcher: ['/((?!_next/static(?:/|$)|_next/image(?:/|$)|mark\\.svg$|hive-art\\.webp$|favicon\\.ico$).*)'],
};
