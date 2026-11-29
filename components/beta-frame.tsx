import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { LegalLinks } from './legal-links';
import styles from './beta.module.css';

export function BetaFrame({ title, children, home = '/beta' }: { title: string; children: ReactNode; home?: string }) {
  return <div className="site">
    <a className="skip-link" href="#beta-content">Skip to content</a>
    <header className="site-header">
      <div className={'site-width ' + styles.header}>
        <Link href={home} className="brand"><Image src="/mark.svg" width={35} height={35} alt="" />
          <span>Buzzillion<span className="brand-dot">.</span></span>
        </Link>
      </div>
    </header>
    <main id="beta-content" className={'site-width ' + styles.main} tabIndex={-1}>
      <section className={'panel ' + styles.panel}>
        <h1>{title}</h1>
        {children}
      </section>
      <footer className={styles.footer}><LegalLinks/></footer>
    </main>
  </div>;
}
