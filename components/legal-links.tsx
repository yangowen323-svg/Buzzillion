import Link from 'next/link';
import styles from './legal.module.css';

export function LegalLinks() {
  return <nav className={styles.links} aria-label="Policies and attribution">
    <Link href="/privacy">Privacy</Link>
    <Link href="/terms">Terms</Link>
    <Link href="/community-guidelines">Community guidelines</Link>
    <Link href="/attribution">Attribution</Link>
  </nav>;
}
