import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './globals.css';
import { headers } from 'next/headers';

export const metadata: Metadata = {
  title: 'Buzzillion — Bee Swarm Trivia',
  description: 'The unofficial Bee Swarm Simulator trivia game. Find the rarest answers across seven quick-fire rounds.',
  icons: { icon: '/mark.svg' },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await headers(); // Next.js applies the proxy's request nonce to framework scripts.
  return <html lang="en"><body>{children}</body></html>;
}
