import { z } from 'zod';
import { notFound } from 'next/navigation';
import { PrivateMultiplayer } from '@/components/private-multiplayer';
import { config } from '@/lib/server/supabase';

export const metadata = { title: 'Enhanced match | Buzzillion' };

export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{roomId:string}>}) {
  const id=z.uuid().safeParse((await params).roomId);
  if(!id.success) notFound();
  return <PrivateMultiplayer enabled={!!config()} invite="" publicRoom={id.data} solo/>;
}
