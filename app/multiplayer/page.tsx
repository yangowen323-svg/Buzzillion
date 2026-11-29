import { PrivateMultiplayer } from '@/components/private-multiplayer';
import { config } from '@/lib/server/supabase';
import { roomCode } from '@/lib/multiplayer/contracts';

export const metadata = { title: 'Private multiplayer | Buzzillion' };

export const dynamic = 'force-dynamic';
export default async function Multiplayer({ searchParams }: { searchParams: Promise<{ room?: string; mode?: string }> }) {
  const { room, mode } = await searchParams;
  const code = roomCode.safeParse(room);
  return <PrivateMultiplayer enabled={!!config()} invite={code.success ? code.data : ''} enhanced={mode === 'enhanced'} />;
}
