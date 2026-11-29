import { seasonAdminInput, type SeasonAdminOverview } from '@/lib/season/contracts';
import { validateDailyChallenge } from '@/lib/server/daily';
import { json, limit, problem, readJson, sameOrigin } from '@/lib/server/http';
import { minute, rateGate } from '@/lib/server/operations';
import { isSeasonAdmin, missionAdmin, seasonAdmin, SeasonAdminError } from '@/lib/server/seasons';
import { config, currentUser, database } from '@/lib/server/supabase';

async function authorize(request: Request, write: boolean) {
  if (!sameOrigin(request, write)) throw new SeasonAdminError(403, 'Request origin could not be verified.');
  const setup = config();
  if (!setup) throw new SeasonAdminError(503, 'Season administration is offline.');
  const user = await currentUser(request);
  if (!user || user.is_anonymous) throw new SeasonAdminError(401, 'Sign in to continue.');
  if (!limit(`season:admin:${write ? 'write' : 'read'}:${user.id}`, write ? 25 : 60, 60_000)) {
    throw new SeasonAdminError(429, 'Too many season administration requests. Try again shortly.');
  }
  const db = database(true);
  if (!await isSeasonAdmin(db, user.id)) throw new SeasonAdminError(403, 'Season administrator access is required.');
  if (write && !await rateGate(db, setup.secretKey, 'season-admin', [minute('actor:' + user.id, 25)])) {
    throw new SeasonAdminError(429, 'Too many season administration requests. Try again shortly.');
  }
  return { id: user.id, db };
}

function failure(error: unknown) {
  if (error instanceof SeasonAdminError) return problem(error.message, error.status);
  return problem('Season administration is temporarily unavailable.', 503);
}

export async function GET(request: Request) {
  try {
    const { id, db } = await authorize(request, false);
    const [season, audit, missions, transactions] = await Promise.all([
      seasonAdmin(db, id, 'list'), seasonAdmin(db, id, 'audit'), missionAdmin(db, id, 'overview'), seasonAdmin(db, id, 'transactions'),
    ]);
    return json({ seasons: season.seasons, audit: audit.rows, missions, transactions: transactions.rows } satisfies SeasonAdminOverview);
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { id, db } = await authorize(request, true);
    const parsed = seasonAdminInput.safeParse(await readJson(request, 4_096));
    if (!parsed.success) return problem('Check the season administration fields and try again.', 400);
    const command = parsed.data;
    if (command.action === 'schedule' && Date.parse(command.data.startsAt) <= Date.now()) {
      return problem('Choose a start time in the future.', 400);
    }
    if (command.action === 'validateDaily') return json(await validateDailyChallenge());
    if (command.action === 'mission') return json(await missionAdmin(db, id, 'save', command.data));
    return json(await seasonAdmin(db, id, command.action, command.data));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return problem('Invalid season administration request.', 400);
    return failure(error);
  }
}
