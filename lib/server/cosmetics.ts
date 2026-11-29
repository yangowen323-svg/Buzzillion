import 'server-only';
import { betaOptions } from '@/lib/beta/config';
import { cosmeticCatalog, defaultCosmeticPresentation, type CosmeticOwnership, type CosmeticPresentation,
  type CosmeticsView, type EquippedCosmetics } from '@/lib/cosmetics/catalog';
import { database } from './supabase';

type CatalogStatus = Record<string, boolean>;
type PlayerState = CosmeticPresentation & { enabled: CatalogStatus; savedEquipment: EquippedCosmetics;
  ownership: CosmeticOwnership[] };

function checked<T>(result: { data: unknown; error: unknown }): T {
  if (result.error) throw new Error('Cosmetics are temporarily unavailable.');
  return result.data as T;
}

function catalogWithStatus(enabled: CatalogStatus) {
  return cosmeticCatalog.map(item => ({ ...item, enabled: enabled[item.id] === true }));
}

export function guestCosmetics(state: 'offline' | 'guest' | 'onboarding', enabled?: CatalogStatus): CosmeticsView {
  return {
    state, catalog: enabled ? catalogWithStatus(enabled) : cosmeticCatalog,
    ...defaultCosmeticPresentation, savedEquipment: {}, ownership: [],
  };
}

export async function cosmeticsView(userId?: string): Promise<CosmeticsView> {
  const db = database(true);
  if (userId) {
    const player = checked<PlayerState | null>(await db.rpc('cos_player_state', { p_user: userId }));
    if (player) {
      const { enabled, ...record } = player;
      return { state: 'player', ...record, catalog: catalogWithStatus(enabled) };
    }
  }
  const enabled = checked<CatalogStatus>(await db.rpc('cos_enabled_state'));
  return guestCosmetics(userId ? 'onboarding' : 'guest', enabled);
}

export async function cosmeticsPresentation(userId: string): Promise<CosmeticPresentation> {
  return checked(await database(true).rpc('cos_player_presentation', { p_user: userId }));
}

export async function publicEquippedCosmetics(username: string): Promise<EquippedCosmetics> {
  const beta = betaOptions();
  if (!beta || beta.disabledFeatures.has('cosmetics')) return {};
  return checked(await database(true).rpc('cos_public_equipped', { p_username: username }));
}

export async function cosmeticsExport(userId: string): Promise<Pick<CosmeticsView, 'ownership' | 'savedEquipment'>> {
  const player = checked<PlayerState | null>(await database(true).rpc('cos_player_state', { p_user: userId }));
  return { ownership: player?.ownership ?? [], savedEquipment: player?.savedEquipment ?? {} };
}

export async function adminCosmetics(userId: string) {
  const db = database(true);
  const membership = checked<{ user_id: string } | null>(
    await db.from('season_admins').select('user_id').eq('user_id', userId).maybeSingle(),
  );
  if (!membership) return null;
  return catalogWithStatus(checked<CatalogStatus>(await db.rpc('cos_enabled_state')));
}
