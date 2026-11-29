import { z } from 'zod';
import { cosmeticById, cosmeticSlots, defaultCosmeticPresentation } from '@/lib/cosmetics/catalog';
import { adminCosmetics, cosmeticsPresentation, cosmeticsView, guestCosmetics } from '@/lib/server/cosmetics';
import { json, limit, problem, readJson, sameOrigin } from '@/lib/server/http';
import { minute, rateGate } from '@/lib/server/operations';
import { config, currentUser, database } from '@/lib/server/supabase';

const query = z.object({ view: z.enum(['collection', 'equipped', 'admin']).default('collection') });
const cosmeticId = z.string().max(32).regex(/^[a-z]+(-[a-z]+)+$/);
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('equip'), slot: z.enum(cosmeticSlots), cosmeticId: cosmeticId.nullable() }),
  z.strictObject({ action: z.literal('setEnabled'), cosmeticId, enabled: z.boolean() }),
]);

export async function GET(request: Request) {
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return problem('Invalid cosmetics request.', 400);
  const { view } = parsed.data;
  if (!config()) {
    if (view === 'admin') return problem('Cosmetic administration is unavailable.', 503);
    return json(view === 'equipped' ? defaultCosmeticPresentation : guestCosmetics('offline'));
  }
  try {
    const user = await currentUser(request);
    if (user && !limit('cosmetics:read:' + user.id, 90, 60_000)) return problem('Too many requests.', 429);
    if (view === 'equipped') return json(user ? await cosmeticsPresentation(user.id) : defaultCosmeticPresentation);
    if (view === 'admin') {
      if (!user) return problem('Sign in to continue.', 401);
      const catalog = await adminCosmetics(user.id);
      return catalog ? json({ state: 'admin', catalog }) : problem('Season administrator access is required.', 403);
    }
    return json(await cosmeticsView(user?.id));
  } catch {
    return problem('The cosmetic collection is temporarily unavailable.', 503);
  }
}

export async function POST(request: Request) {
  const setup = config();
  if (!setup) return problem('Accounts are offline.', 503);
  if (!sameOrigin(request)) return problem('Request origin could not be verified.', 403);
  try {
    const parsed = command.safeParse(await readJson(request));
    if (!parsed.success) return problem('Invalid cosmetics request.', 400);
    const user = await currentUser(request);
    if (!user) return problem('Sign in to continue.', 401);
    const data = parsed.data;
    if (data.action === 'equip' && data.cosmeticId && !cosmeticById(data.cosmeticId, data.slot)) {
      return problem('Choose a cosmetic that fits this slot.', 400);
    }
    const db = database(true);
    if (!await rateGate(db, setup.secretKey, 'cosmetics', [minute(data.action + ':' + user.id, data.action === 'setEnabled' ? 15 : 35)])) {
      return problem('Too many changes. Try again in a minute.', 429);
    }
    if (data.action === 'setEnabled') {
      const result = await db.rpc('cos_set_enabled', { p_user: user.id, p_cosmetic: data.cosmeticId, p_enabled: data.enabled });
      if (result.error) throw result.error;
      if (result.data === 'forbidden') return problem('Season administrator access is required.', 403);
      if (result.data === 'missing') return problem('Cosmetic not found.', 404);
      if (result.data !== 'ok') return problem('Invalid cosmetic setting.', 400);
      return json({ cosmeticId: data.cosmeticId, enabled: data.enabled });
    }
    const result = await db.rpc('cos_equip', { p_user: user.id, p_slot: data.slot, p_cosmetic: data.cosmeticId });
    if (result.error) throw result.error;
    if (result.data === 'no_profile') return problem('Create a player profile to equip cosmetics.', 409);
    if (result.data === 'not_owned') return problem('Earn this cosmetic before equipping it.', 403);
    if (result.data === 'unavailable') return problem('That cosmetic is currently unavailable.', 409);
    if (result.data !== 'ok') return problem('Invalid equipment slot.', 400);
    return json(await cosmeticsView(user.id));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return problem('Invalid cosmetics request.', 400);
    return problem('Unable to update cosmetics right now.', 503);
  }
}
