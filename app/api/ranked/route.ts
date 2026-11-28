import { placementPage } from '@/lib/competitive/contracts';
import { json, limit, problem, sameOrigin } from '@/lib/server/http';
import { rankOverview } from '@/lib/server/ranked';
import { config, currentUser } from '@/lib/server/supabase';

export async function GET(request: Request) {
  if (!config()) return problem('Competitive profiles are offline.', 503);
  if (!sameOrigin(request, false)) return problem('Request origin could not be verified.', 403);
  if (!limit('rank:read', 360, 60_000)) return problem('Too many profile requests. Try again shortly.', 429);
  const page = placementPage.safeParse(new URL(request.url).searchParams.get('page') ?? '1');
  if (!page.success) return problem('Invalid match history page.', 400);
  try {
    const user = await currentUser(request);
    if (!user || user.is_anonymous) return problem('Sign in to view competitive history.', 401);
    return json(await rankOverview(user.id, page.data));
  } catch {
    return problem('Competitive history is temporarily unavailable.', 503);
  }
}
