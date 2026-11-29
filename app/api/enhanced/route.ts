import { loadoutSchema } from '@/lib/enhanced/contracts';
import { json, limit, problem, readJson, sameOrigin } from '@/lib/server/http';
import { minute, rateGate } from '@/lib/server/operations';
import { config, currentUser, database } from '@/lib/server/supabase';

export async function GET(request: Request) {
  if (!config()) return problem('Enhanced Mode is offline.',503);
  if (!sameOrigin(request,false)) return problem('Request origin could not be verified.',403);
  if (!limit('enhanced:read',500,60_000)) return problem('Try again shortly.',429);
  try {
    const session=await currentUser(request);
    const user=session?.is_anonymous ? null : session;
    const {data,error}=await database(true).rpc('enh_overview',{p_user:user?.id ?? null});
    if (error || !data) throw new Error('Overview unavailable');
    return json({...data,account:!!user});
  } catch {
    return problem('Enhanced statistics are temporarily unavailable.',503);
  }
}

export async function POST(request: Request) {
  const setup = config();
  if (!setup) return problem('Enhanced Mode is offline.',503);
  if (!sameOrigin(request)) return problem('Request origin could not be verified.',403);
  if (!limit('enhanced:write',240,60_000)) return problem('Try again shortly.',429);
  try {
    const loadout=loadoutSchema.safeParse(await readJson(request));
    if (!loadout.success) return problem('Choose three different abilities.',400);
    const user=await currentUser(request);
    if (!user || user.is_anonymous) return problem('Sign in to save an account loadout.',401);
    const db = database(true);
    if (!await rateGate(db, setup.secretKey, 'enhanced-loadout', [minute('actor:' + user.id, 12)])) return problem('Try again shortly.',429);
    const {data,error}=await db.rpc('enh_save',{p_user:user.id,p_loadout:loadout.data});
    if (error) throw new Error('Could not save loadout');
    return data ? json({saved:true}) : problem('Create a player profile before saving a loadout.',409);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return problem('Invalid loadout.',400);
    return problem('Your loadout could not be saved.',503);
  }
}
