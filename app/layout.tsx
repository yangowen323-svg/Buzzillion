import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './globals.css';
import { headers } from 'next/headers';

const description = 'Play Buzzillion, the unofficial Bee Swarm Simulator trivia game. Find rare answers and compare scores in Classic, Ranked, and the Daily Challenge.';
const title = 'Buzzillion — Bee Swarm Trivia';
const origin = process.env.BUZZILLION_APP_ORIGIN;

export const metadata: Metadata = {
  metadataBase: origin && /^https?:\/\//.test(origin) && URL.canParse(origin) && new URL(origin).origin === origin
    ? new URL(origin) : undefined,
  title,
  description,
  icons: { icon: '/mark.svg' },
  robots: { index: false, follow: false },
  openGraph: { title, description, type: 'website', siteName: 'Buzzillion', locale: 'en_US' },
  twitter: { title, description, card: 'summary_large_image' },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await headers(); // Next.js applies the proxy's request nonce to framework scripts.
  return <html lang="en"><body>{children}</body></html>;
}
