import Link from 'next/link';
import Image from 'next/image';
import { ArrowLeft } from 'lucide-react';
import type { Profile } from '@/lib/account/contracts';

export function Avatar({ color, size = 54 }: { color: Profile['avatar']; size?: number }) {
  return <span className="player-avatar" data-color={color} style={{ width: size, height: size }} role="img"
    aria-label={`${color} geometric bee avatar`}><i /><b /></span>;
}

export function AccountFrame({ children, reducedMotion }: { children: React.ReactNode; reducedMotion?: boolean }) {
  return <div className="site" data-reduced-motion={reducedMotion}>
    <a href="#account-content" className="skip-link">Skip to content</a>
    <header className="site-header"><div className="site-width account-header">
      <Link href="/" className="brand"><Image src="/mark.svg" width={35} height={35} alt="" />Buzzillion<span className="brand-dot">.</span></Link>
      <Link className="text-button" href="/"><ArrowLeft size={16} /> Play Classic</Link>
    </div></header>
    <main id="account-content" className="site-width account-main">{children}</main>
  </div>;
}
