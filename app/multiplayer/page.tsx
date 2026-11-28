import { PrivateMultiplayer } from '@/components/private-multiplayer';
import { config } from '@/lib/server/supabase';
import { roomCode } from '@/lib/multiplayer/contracts';

export const dynamic = 'force-dynamic';
export default async function Multiplayer({ searchParams }: { searchParams: Promise<{ room?: string }> }) {
  const code = roomCode.safeParse((await searchParams).room);
  return <PrivateMultiplayer enabled={!!config()} invite={code.success ? code.data : ''} />;
}
