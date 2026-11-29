import { json, limit, problem, sameOrigin } from '@/lib/server/http';
import { preferencesFor } from '@/lib/server/players';
import { missionOverview, seasonArchive, seasonOverview } from '@/lib/server/seasons';
import { config, currentUser, database } from '@/lib/server/supabase';
import { archivePageNumber, type SeasonArchiveResponse, type SeasonResponse } from '@/lib/season/contracts';

export async function GET(request: Request) {
  if (!sameOrigin(request, false)) return problem('Request origin could not be verified.', 403);
  const archivePage = archivePageNumber.optional().safeParse(new URL(request.url).searchParams.get('archivePage') ?? undefined);
  if (!archivePage.success) return problem('Invalid archive page.', 400);
  if (!config()) return json({ state: 'offline' } satisfies SeasonResponse);
  if (!limit('season:read', 360, 60_000)) return problem('Too many season requests. Try again shortly.', 429);
  try {
    const user = await currentUser(request);
    const id = user && !user.is_anonymous ? user.id : null;
    if (id && !limit('season:player:' + id, 60, 60_000)) return problem('Too many season requests. Try again shortly.', 429);
    const db = database(true);
    const state = id ? 'account' : 'guest';
    const preferencesRequest = id ? preferencesFor(db, id).catch(() => null) : null;
    if (archivePage.data) {
      const [archive, preferences] = await Promise.all([seasonArchive(db, id, archivePage.data), preferencesRequest]);
      return json({ state, ...archive, reducedMotion: preferences?.reducedMotion } satisfies SeasonArchiveResponse);
    }
    const [overview, missions, preferences] = await Promise.all([
      seasonOverview(db, id), missionOverview(db, id).catch(() => null), preferencesRequest,
    ]);
    return json({ state, overview, missions, reducedMotion: preferences?.reducedMotion } satisfies SeasonResponse);
  } catch { return problem('Season data is temporarily unavailable.', 503); }
}
