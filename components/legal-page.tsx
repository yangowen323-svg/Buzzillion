import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AccountFrame } from './account-frame';
import styles from './legal.module.css';

export function legalMetadata(title: string): Metadata {
  return { title: `${title} — Buzzillion`, robots: { index: false, follow: false } };
}

export function LegalPage({ title, summary, children }: { title: string; summary: string; children: ReactNode }) {
  return <AccountFrame>
    <article className={styles.article} aria-labelledby="policy-title">
      <header>
        <p className={styles.draft}>Private beta draft · Owner review pending</p>
        <h1 id="policy-title">{title}</h1>
        <p className={styles.summary}>{summary}</p>
      </header>
      {children}
    </article>
  </AccountFrame>;
}
