import { json, limit, problem } from '@/lib/server/http';
import { operationLog } from '@/lib/server/operations';
import { config, database } from '@/lib/server/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  if (!limit('health:burst', 120, 60_000)) return problem('Try again shortly.',429);
  if (!config()) {
    operationLog({ event: 'database_unavailable', reason: 'configuration' });
    return json({ status: 'unavailable', database: 'unavailable' }, 503);
  }
  try {
    const { data, error } = await database(true).rpc('ops_health');
    if (!error && data === true) return json({ status: 'ok', database: 'ok' });
  } catch {
    // The public endpoint exposes a readiness signal without provider details.
  }
  operationLog({ event: 'database_unavailable', reason: 'probe' });
  return json({ status: 'unavailable', database: 'unavailable' }, 503);
}
