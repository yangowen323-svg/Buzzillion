import { leaderboardQuery } from '@/lib/competitive/contracts';
import { json, limit, problem, requestIp, sameOrigin } from '@/lib/server/http';
import { config, database } from '@/lib/server/supabase';

export async function GET(request: Request) {
  if (!config()) return problem('Leaderboards are offline.', 503);
  if (!sameOrigin(request, false)) return problem('Request origin could not be verified.', 403);
  const ip = requestIp(request);
  if (!limit('board:global', 360, 60_000) || (ip && !limit('board:' + ip, 60, 60_000)))
    return problem('Too many leaderboard requests. Try again shortly.', 429);
  const parsed = leaderboardQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return problem('Invalid leaderboard filters.', 400);
  const value = parsed.data;
  try {
    const { data, error } = await database(true).rpc('leaderboard_read', {
      p_metric: value.metric, p_category: value.category, p_prefix: value.search, p_username: value.player, p_page: value.page,
    });
    if (error || !data) return problem('Leaderboard data is temporarily unavailable.', 503);
    return json(data);
  } catch {
    return problem('Leaderboard data is temporarily unavailable.', 503);
  }
}
