import type { CSSProperties, ReactNode } from 'react';
import { LockKeyhole } from 'lucide-react';
import { cosmeticById, collectionDetails, type Cosmetic, type CosmeticCollection } from '@/lib/cosmetics/catalog';
import { RankEmblem } from './rank-emblem';
import styles from './cosmetic-art.module.css';

function palette(item: Cosmetic): CSSProperties {
  const { color, shade } = collectionDetails[item.collection];
  return { '--cos-color': color, '--cos-shade': shade } as CSSProperties;
}

function Motif({ collection }: { collection: CosmeticCollection }) {
  switch (collection) {
    case 'first-bloom':
      return <><path d="M16 27V15m0 4c-11 2-12-9-8-11 4-1 7 5 8 9 1-4 4-10 8-9 4 2 3 13-8 11Z" />
        <path d="M13 27h6M16 5v3" /></>;
    case 'golden-hive':
      return <><path d="m16 5 10 5.5v11L16 27 6 21.5v-11L16 5Z" />
        <path d="M16 5v22M6 10.5 26 21.5M6 21.5 26 10.5" /></>;
    case 'crimson-swarm':
      return <path d="M7 23c-2-7 9-9 9-18 4 4 4 8 3 12 3-1 4-3 5-4 3 8 0 14-8 14-3 0-6-1-9-4Z M16 23l3-3" />;
    case 'diamond-hive':
      return <><path d="M16 3l11 11-4 10-7 5-7-5-4-10L16 3Z" /><path d="m5 14 11 4 11-4M16 3v26" /></>;
    case 'gummy-glow':
      return <><path d="M16 8c5-8 13-1 11 6s-5 11-11 14C10 25 7 21 5 14S11 0 16 8Z" /><path d="M22 10c1 1 2 3 1 5" /></>;
    case 'neon-pollen':
      return <><path d="M17 4 7 17h9l-1 11 10-15h-9l1-9Z" /><path d="M6 8 4 11m24 10-2 3" /></>;
    case 'royal-keeper':
      return <><path d="m6 11 5 4 5-9 5 9 5-4-3 12H9L6 11Zm4 16h12" /><path d="M16 15v4" /></>;
  }
}

function Crest({ collection, className }: { collection: CosmeticCollection; className?: string }) {
  return <svg className={className} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <Motif collection={collection}/>
  </svg>;
}

function Bee({ item }: { item: Cosmetic }) {
  return <svg viewBox="0 0 96 96" fill="none" className={styles.bee} role="img" aria-label={item.name + ' avatar'}>
    <rect width="96" height="96" fill="var(--cos-shade)"/>
    <path d="M48 7 82 27v40L48 87 14 67V27Z" fill="var(--cos-color)" fillOpacity=".07" />
    <g stroke="var(--cos-color)" strokeWidth="2">
      <path d="M48 10 81 29v37L48 85 15 66V29Z" opacity=".28"/>
      <path d="M38 34c-9 0-15-8-15-15 10 0 18 4 20 14m15 1c9 0 15-8 15-15-10 0-18 4-20 14" fill="var(--cos-color)" fillOpacity=".3"/>
      <path d="M36 42c-23-10-25 9-10 13l10 2m24-15c23-10 25 9 10 13l-10 2" fill="var(--cos-color)" fillOpacity=".5"/>
    </g>
    <path d="M48 29c11 0 19 9 19 21 0 14-10 24-19 27-9-3-19-13-19-27 0-12 8-21 19-21Z"
      fill="var(--cos-color)" />
    <path d="M31 42h34v18H31z" fill="#10101a" />
    <circle cx="40" cy="49" r="2.2" fill="var(--cos-color)"/><circle cx="56" cy="49" r="2.2" fill="var(--cos-color)"/>
    <path d="M43 65q5 4 10 0" stroke="var(--cos-shade)" strokeWidth="2" strokeLinecap="round" />
    <g transform="translate(5 5) scale(.54)" stroke="var(--cos-color)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <Motif collection={item.collection}/>
    </g>
    <path d="M77 72v10m-5-5h10" stroke="var(--cos-color)" strokeOpacity=".72" strokeLinecap="round"/>
  </svg>;
}

export function CosmeticAvatar({ avatarId, frameId, size = 78, children }: {
  avatarId?: string; frameId?: string; size?: number; children: ReactNode;
}) {
  const avatar = cosmeticById(avatarId, 'avatar');
  const frame = cosmeticById(frameId, 'frame');
  if (!avatar && !frame) return children;
  const sizeStyle = { '--cos-avatar-size': size + 'px' } as CSSProperties;
  return <span className={styles.avatar} data-frame={!!frame} style={{ ...palette((frame ?? avatar)!), ...sizeStyle }}>
    <span className={styles.avatarBody} style={avatar && palette(avatar)}>{avatar ? <Bee item={avatar}/> : children}</span>
    {frame && <svg className={styles.frame} aria-hidden="true" viewBox="0 0 96 96" fill="none" stroke="currentColor">
      <path d="M48 3 78 11 92 38 92 61 77 84 48 93 19 84 4 61 4 38 18 11Z" strokeWidth="2.5"/>
      <path d="m10 38 9-18 18-9m22 0 18 9 9 18m0 23L74 79l-16 6m-20 0-16-6-12-18" opacity=".56" />
      <path d="m48 0 5 7-5 7-5-7 5-7zm0 82 5 7-5 7-5-7 5-7zM2 48l5-5 5 5-5 5-5-5zm82 0 5-5 5 5-5 5-5-5z"
        fill="currentColor" stroke="none"/>
      <g transform="translate(67 3) scale(.53)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
        paintOrder="stroke" fill="var(--cos-shade)">
        <Motif collection={frame.collection}/>
      </g>
    </svg>}
  </span>;
}

export function CosmeticBanner({ id }: { id?: string }) {
  const item = cosmeticById(id, 'banner');
  if (!item) return null;
  return <span className={styles.banner} style={palette(item)} aria-hidden="true">
    <svg viewBox="0 0 520 110" preserveAspectRatio="xMidYMid slice" fill="none">
      <g stroke="currentColor" strokeWidth="1.25">
        <path d="M0 96 145 14h67l-23 13h-42L0 111m0-45 92-53h29L0 82M520 14 375 96h-67l23-13h42L520-1m0 45-92 53h-29l121-69" opacity=".40"/>
        <path d="m15 55 28 16v32l-28 16-28-16V71l28-16Zm60-21 35 20v40l-35 20-35-20V54l35-20Zm430 21-28-16V7l28-16 28 16v32l-28 16Zm-60 21-35-20V16l35-20 35 20v40l-35 20Z" opacity=".30"/>
        <path d="m260 11 38 22v44l-38 22-38-22V33l38-22Z" fill="currentColor" fillOpacity=".08" opacity=".82"/>
        <path d="m260 18 32 18v38l-32 18-32-18V36l32-18Z" opacity=".35"/>
        <path d="M168 55h49m86 0h49m-168-5 5 5-5 5-5-5 5-5Zm152 0 5 5-5 5-5-5 5-5Z"/>
        <g transform="translate(237 32) scale(1.43)" strokeLinecap="round" strokeLinejoin="round">
          <Motif collection={item.collection}/>
        </g>
      </g>
    </svg>
  </span>;
}

export function CosmeticTitle({ id }: { id?: string }) {
  const item = cosmeticById(id, 'title');
  if (!item) return null;
  return <span className={styles.title} style={palette(item)}>
    <Crest collection={id === 'first-bloom-crown' ? 'royal-keeper' : item.collection}/>{item.name}
  </span>;
}

export function cosmeticThemeStyle(id?: string): CSSProperties | undefined {
  const item = cosmeticById(id, 'theme');
  if (!item) return undefined;
  const { color, shade } = collectionDetails[item.collection];
  return {
    backgroundImage: `radial-gradient(ellipse at 95% 5%, ${color}27, transparent 54%), repeating-linear-gradient(132deg, transparent 0 24px, ${color}12 25px, transparent 26px 64px), linear-gradient(146deg, ${shade} 0%, #101015 86%)`,
  };
}

export function CosmeticReveal({ id, preview = false }: { id?: string; preview?: boolean }) {
  const item = cosmeticById(id, 'reveal');
  if (!item) return null;
  return <span className={styles.reveal} data-preview={preview} style={palette(item)} aria-hidden="true">
    <svg viewBox="0 0 96 72" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M48 7v6m0 46v6M13 36h10m50 0h10M20 12l10 8m46-8-10 8M20 60l10-8m46 8-10-8" opacity=".68"/>
      <path d="m12 19 4 4-4 4-4-4 4-4Zm72 27 4 4-4 4-4-4 4-4Z" fill="currentColor" stroke="none"/>
      <path d="M48 15 66 25.5v21L48 57 30 46.5v-21Z" fill="currentColor" fillOpacity=".17"/>
      <g transform="translate(34 22) scale(.88)" strokeLinejoin="round">
        <Motif collection={item.collection}/>
      </g>
    </svg>
  </span>;
}

export function CosmeticRankTrim({ id, children }: { id?: string; children: ReactNode }) {
  const item = cosmeticById(id, 'rank');
  if (!item) return children;
  return <span className={styles.rank} style={palette(item)}>
    {children}<Crest collection={item.collection}/>
  </span>;
}

export function CosmeticPreview({ item }: { item: Cosmetic }) {
  if (!item.enabled) {
    return <span className={styles.preview} data-slot={item.slot} data-unavailable="true" aria-hidden="true">
      <LockKeyhole size={26}/>
    </span>;
  }
  let art: ReactNode;
  switch (item.slot) {
    case 'avatar':
      art = <CosmeticAvatar avatarId={item.id} size={88}>{null}</CosmeticAvatar>;
      break;
    case 'frame':
      art = <CosmeticAvatar frameId={item.id} size={88}><Bee item={{ ...item, name: 'Sample' }} /></CosmeticAvatar>;
      break;
    case 'banner':
      art = <CosmeticBanner id={item.id}/>;
      break;
    case 'title':
      art = <CosmeticTitle id={item.id}/>;
      break;
    case 'theme':
      art = <span className={styles.theme} style={cosmeticThemeStyle(item.id)}>
        <b/><b/><b/><b/><b/><b/><b/>
      </span>;
      break;
    case 'reveal':
      art = <CosmeticReveal id={item.id} preview/>;
      break;
    case 'rank':
      art = <CosmeticRankTrim id={item.id}><RankEmblem tier={1} size={48}/></CosmeticRankTrim>;
      break;
  }
  return <span className={styles.preview} data-slot={item.slot} style={palette(item)} aria-hidden="true">{art}</span>;
}
