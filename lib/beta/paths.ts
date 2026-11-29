import type { BetaFeature } from './config';

const publicPaths = new Set([
  '/beta', '/api/beta/redeem', '/maintenance', '/feature-unavailable',
  '/privacy', '/terms', '/community-guidelines', '/attribution', '/asset-licenses.txt', '/api/health',
  '/robots.txt', '/opengraph-image',
]);
const feedbackPaths = new Set(['/feedback', '/api/beta/feedback']);

const featurePaths: Record<BetaFeature, string[]> = {
  multiplayer: ['/multiplayer', '/matchmaking', '/enhanced', '/api/multiplayer', '/api/matchmaking', '/api/enhanced'],
  daily: ['/daily', '/api/daily'],
  seasons: ['/season', '/admin/season', '/api/season', '/api/admin/season', '/api/missions'],
  cosmetics: ['/cosmetics', '/api/cosmetics'],
};

export function betaPath(pathname: string) {
  try {
    return decodeURIComponent(pathname).replace(/\/+$/, '') || '/';
  } catch {
    return pathname;
  }
}

export function gateExempt(path: string) {
  return publicPaths.has(path);
}

export function maintenanceFeedback(path: string) {
  return feedbackPaths.has(path);
}

export function isDisabledFeature(path: string, flags: ReadonlySet<BetaFeature>) {
  for (const feature of flags) {
    if (featurePaths[feature].some(prefix => path === prefix || path.startsWith(prefix + '/'))) return true;
  }
  return false;
}

export function safeBetaReturn(destination?: unknown) {
  // Keep query strings, fragments, and Auth callback credentials away from the gate.
  if (typeof destination !== 'string' || !destination.startsWith('/') || destination.startsWith('//') ||
      /[\\?#\u0000-\u001f\u007f]/.test(destination)) return '/';
  const path = betaPath(destination);
  if (path.startsWith('//') || /[\\?#\u0000-\u001f\u007f]/.test(path)) return '/';
  const resolved = new URL(path, 'https://return.invalid');
  if (resolved.origin !== 'https://return.invalid') return '/';
  if (gateExempt(resolved.pathname) || /^\/(auth|api)(\/|$)/.test(resolved.pathname)) return '/';
  return resolved.pathname;
}
