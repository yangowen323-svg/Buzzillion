import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PrivateMultiplayer } from '@/components/private-multiplayer';
import { config } from '@/lib/server/supabase';

export const metadata = { title: 'Multiplayer match | Buzzillion' };

export const dynamic = 'force-dynamic';

export default async function Page({params}: {params:Promise<{roomId:string}>}) {
  const roomId = z.uuid().safeParse((await params).roomId);
  if (!roomId.success) notFound();
  return <PrivateMultiplayer enabled={!!config()} invite="" publicRoom={roomId.data}/>;
}
