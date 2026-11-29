import { beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  configured: true,
  currentUser: vi.fn(),
  rpc: vi.fn(),
  gate: vi.fn(),
  membership: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../lib/server/supabase', () => ({
  config: () => fixture.configured ? { url: 'https://example.supabase.co', secretKey:'fixture-key' } : null,
  currentUser: fixture.currentUser,
  database: () => ({
    rpc: (name: string, args: object) => name === 'ops_gate' ? fixture.gate(name, args) : fixture.rpc(name, args),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: fixture.membership }) }) }),
  }),
}));

import { GET, POST } from '../app/api/cosmetics/route';

const id = 'cae64095-f1ef-4c72-a9b1-5079f7a3f76e';
const origin = 'http://localhost:3000';
const endpoint = origin + '/api/cosmetics';
const request = (data: object, sender = origin) => new Request(endpoint, {
  method: 'POST',
  headers: { Origin: sender, 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
});

beforeEach(() => {
  vi.resetAllMocks();
  fixture.configured = true;
  fixture.currentUser.mockResolvedValue(null);
  fixture.gate.mockResolvedValue({ data:true,error:null });
});

it('allows public previews while returning only owner equipment to a signed-in caller', async () => {
  fixture.configured = false;
  const offline = await GET(new Request(endpoint));
  expect(offline.headers.get('cache-control')).toBe('private, no-store');
  const page = await offline.json();
  expect(page.state).toBe('offline');
  expect(page.catalog).toHaveLength(75);
  expect(fixture.rpc).not.toHaveBeenCalled();
  fixture.configured = true;
  expect(await (await GET(new Request(endpoint + '?view=equipped'))).json()).toEqual({ equipped: {}, reducedMotion: false });
  fixture.currentUser.mockResolvedValue({ id });
  fixture.rpc.mockResolvedValue({ data: { equipped: { avatar: 'first-bloom-avatar' }, reducedMotion: true }, error: null });
  const owned = await GET(new Request(endpoint + '?view=equipped&userId=spoofed'));
  expect(await owned.json()).toEqual({ equipped: { avatar: 'first-bloom-avatar' }, reducedMotion: true });
  expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith('cos_player_presentation', { p_user: id });
});

it('verifies origin, session, slot and payload before making an ownership-checked change', async () => {
  const equip = { action: 'equip', slot: 'avatar', cosmeticId: 'first-bloom-avatar' };
  expect((await POST(request(equip, 'https://other.example'))).status).toBe(403);
  expect((await POST(request(equip))).status).toBe(401);
  fixture.currentUser.mockResolvedValue({ id });
  expect((await POST(request({ ...equip, userId: 'forged' }))).status).toBe(400);
  expect((await POST(request({ ...equip, slot: 'frame' }))).status).toBe(400);
  expect(fixture.rpc).not.toHaveBeenCalled();
  expect(fixture.gate).not.toHaveBeenCalled();
  fixture.gate.mockResolvedValueOnce({ data:false,error:null });
  expect((await POST(request(equip))).status).toBe(429);
  expect(fixture.rpc).not.toHaveBeenCalled();
  fixture.rpc.mockResolvedValueOnce({ data: 'not_owned', error: null });
  expect((await POST(request(equip))).status).toBe(403);
  expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith('cos_equip', { p_user: id, p_slot: 'avatar', p_cosmetic: 'first-bloom-avatar' });
  fixture.rpc.mockResolvedValueOnce({ data: 'ok', error: null }).mockResolvedValueOnce({
    data: { enabled: { 'first-bloom-avatar': true }, equipped: { avatar: 'first-bloom-avatar' },
      savedEquipment: { avatar: 'first-bloom-avatar' }, ownership: [], reducedMotion: false }, error: null,
  });
  expect(await (await POST(request(equip))).json()).toMatchObject({ state: 'player', equipped: { avatar: 'first-bloom-avatar' } });
});

it('checks database administrator membership for reads and writes', async () => {
  expect((await GET(new Request(endpoint + '?view=admin'))).status).toBe(401);
  fixture.currentUser.mockResolvedValue({ id });
  fixture.membership.mockResolvedValueOnce({ data: null, error: null });
  expect((await GET(new Request(endpoint + '?view=admin'))).status).toBe(403);
  const change = { action: 'setEnabled', cosmeticId: 'first-bloom-avatar', enabled: false };
  fixture.rpc.mockResolvedValueOnce({ data: 'forbidden', error: null });
  expect((await POST(request(change))).status).toBe(403);
  expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith('cos_set_enabled', {
    p_user: id, p_cosmetic: 'first-bloom-avatar', p_enabled: false,
  });
  fixture.membership.mockResolvedValueOnce({ data: { user_id: id }, error: null });
  fixture.rpc.mockResolvedValueOnce({ data: { 'first-bloom-avatar': false }, error: null });
  const data = await (await GET(new Request(endpoint + '?view=admin'))).json();
  expect(data).toMatchObject({ state: 'admin', catalog: expect.arrayContaining([
    expect.objectContaining({ id: 'first-bloom-avatar', enabled: false }),
  ]) });
});
