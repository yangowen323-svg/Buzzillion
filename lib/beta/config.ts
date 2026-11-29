export const betaFeatures = ['multiplayer', 'daily', 'seasons', 'cosmetics'] as const;
export type BetaFeature = typeof betaFeatures[number];

type BetaOptions = {
  required: boolean;
  registrationOpen: boolean;
  maintenance: boolean;
  disabledFeatures: ReadonlySet<BetaFeature>;
};

function loopbackOrigin(value?: string) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.origin === value && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

export function betaOptions(
  env: Record<string, string | undefined> = process.env,
  observedOrigin?: string,
): BetaOptions | null {
  const origin = env.BUZZILLION_APP_ORIGIN;
  const hosted = env.VERCEL === '1' || (env.NODE_ENV === 'production' &&
    ((!!origin && !loopbackOrigin(origin)) || (!!observedOrigin && !loopbackOrigin(observedOrigin))));
  const access = env.BUZZILLION_BETA_ACCESS || (hosted ? 'required' : 'off');
  if ((access !== 'required' && access !== 'off') || (hosted && access === 'off')) return null;

  const required = access === 'required';
  const registration = env.BUZZILLION_REGISTRATION_OPEN || (required ? 'false' : 'true');
  const maintenance = env.BUZZILLION_MAINTENANCE_MODE || 'false';
  if (!['true', 'false'].includes(registration) || !['true', 'false'].includes(maintenance)) return null;

  const disabledFeatures = new Set<BetaFeature>();
  for (const feature of (env.BUZZILLION_DISABLED_FEATURES ?? '').split(',').map(value => value.trim()).filter(Boolean)) {
    const known = betaFeatures.find(value => value === feature);
    if (!known) return null;
    disabledFeatures.add(known);
  }

  return { required, registrationOpen: registration === 'true', maintenance: maintenance === 'true', disabledFeatures };
}

export function registrationOpen() {
  return betaOptions()?.registrationOpen === true;
}
