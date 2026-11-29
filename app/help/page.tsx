import type { Metadata } from 'next';
import { Tutorial } from '@/components/tutorial';

export const metadata: Metadata = {
  title: 'How to play Buzzillion',
  description: 'Practice Classic answers, try an Enhanced ability, and learn how Buzzillion scores matches and rewards progress.',
};

export default async function HelpPage({ searchParams }: { searchParams: Promise<{ topic?: string | string[] }> }) {
  const { topic } = await searchParams;
  return <Tutorial initialTopic={typeof topic === 'string' ? topic : undefined} />;
}
