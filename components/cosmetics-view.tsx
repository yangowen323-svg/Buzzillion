'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, LockKeyhole } from 'lucide-react';
import { cosmeticCatalog, cosmeticCollections, cosmeticSlots, cosmeticSource, collectionDetails, defaultCosmeticPresentation, slotLabels,
  type Cosmetic, type CosmeticCollection, type CosmeticSlot, type CosmeticsView as CosmeticsState } from '@/lib/cosmetics/catalog';
import { AccountFrame } from './account-frame';
import { accountRequest } from './account-client';
import { CosmeticPreview } from './cosmetic-art';
import styles from './cosmetics-view.module.css';

const initial: CosmeticsState = {
  ...defaultCosmeticPresentation, state: 'offline', catalog: cosmeticCatalog, savedEquipment: {}, ownership: [],
};
type Status = 'all' | 'owned' | 'locked';

function cosmeticLabel(item: Cosmetic, owned: boolean, equipped: boolean) {
  if (!item.enabled) return 'Unavailable';
  if (equipped) return 'Equipped';
  return owned ? 'Owned' : 'Locked';
}

export function CosmeticsView() {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [slot, setSlot] = useState<'all' | CosmeticSlot>('all');
  const [collection, setCollection] = useState<'all' | CosmeticCollection>('all');
  const [status, setStatus] = useState<Status>('all');
  const [selectedId, setSelectedId] = useState('first-bloom-avatar');
  const preview = useRef<HTMLElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
    void accountRequest<CosmeticsState>('/api/cosmetics', undefined, signal).then(
      result => { if (!controller.signal.aborted) { setData(result); setLoading(false); } },
      failure => { if (!controller.signal.aborted) { setError(failure.message); setLoading(false); } },
    );
    return () => controller.abort();
  }, [retry]);

  const ownership = new Map(data.ownership.map(row => [row.cosmeticId, row]));
  const items = data.catalog.filter(item => item.enabled || ownership.has(item.id));
  const visible = items.filter(item => (slot === 'all' || item.slot === slot) &&
    (collection === 'all' || item.collection === collection) &&
    (status === 'all' || ownership.has(item.id) === (status === 'owned')));
  const selected = items.find(item => item.id === selectedId) ?? items[0];
  const award = selected ? ownership.get(selected.id) : undefined;
  const saved = selected && data.savedEquipment[selected.slot] === selected.id;
  const equipped = selected && data.equipped[selected.slot] === selected.id;

  function select(id: string) {
    setSelectedId(id);
    setNotice('');
    requestAnimationFrame(() => preview.current?.focus());
  }

  async function change(item: Cosmetic, remove: boolean) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setData(await accountRequest<CosmeticsState>('/api/cosmetics', {
        action: 'equip', slot: item.slot, cosmeticId: remove ? null : item.id,
      }));
      setNotice(remove ? `${item.name} removed from your loadout.` : `${item.name} equipped.`);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  return <AccountFrame reducedMotion={data.reducedMotion}>
    <div className={styles.heading}>
      <div>
        <h1>Cosmetic collection</h1>
        <p className="subheading">Earn free cosmetics through play and keep them after the season ends.</p>
      </div>
      <Link className="secondary" href="/season#reward-track">Season rewards <ArrowRight size={16}/></Link>
    </div>
    <section className={styles.featured + ' panel'} ref={preview} tabIndex={-1} aria-labelledby="cosmetic-preview-title">
      {selected ? <>
        <CosmeticPreview item={selected}/>
        <div className={styles.description}>
          <p className={styles.label}>{collectionDetails[selected.collection].name} <span>·</span> {slotLabels[selected.slot]}</p>
          <h2 id="cosmetic-preview-title">{selected.name}</h2>
          <div className={styles.tags}>
            <span className={styles.rarity} data-rarity={selected.rarity}>{selected.rarity}</span>
            {(data.state === 'player' || !selected.enabled) && <span>{cosmeticLabel(selected, !!award, !!equipped)}</span>}
          </div>
          <p className="subheading">{selected.enabled ? selected.unlock : 'This cosmetic is temporarily unavailable.'}</p>
          {award && <p className={styles.source}>Earned · {cosmeticSource(award.source)} ·
            {' '}{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(award.acquiredAt))}</p>}
          {saved ? <button type="button" className="secondary" disabled={busy}
            onClick={() => void change(selected, true)}>Unequip</button>
            : selected.enabled && award ? <button type="button" className="primary" disabled={busy}
              onClick={() => void change(selected, false)}>Equip {slotLabels[selected.slot].toLowerCase()}</button>
            : !loading && (data.state === 'guest' || data.state === 'onboarding') && <Link
              className="secondary" href={data.state === 'guest' ? '/login' : '/profile'}>
              {data.state === 'guest' ? 'Sign in to equip' : 'Create a player profile'} <ArrowRight size={16}/>
            </Link>}
        </div>
      </> : <div className={styles.description}><h2 id="cosmetic-preview-title">No cosmetics available</h2>
        <p className="subheading">Check back when the collection reopens.</p></div>}
      {error && <div className={styles.featureMessage}>
        <p className="error" role="alert">{error}</p>
        <button type="button" className="text-button" onClick={() => {
          setError(''); setLoading(true); setRetry(value => value + 1);
        }}>Refresh collection</button>
      </div>}
      {notice && <p className={styles.featureMessage} role="status">{notice}</p>}
      {loading && <p className={styles.featureMessage} role="status">Loading your collection…</p>}
      {!loading && !error && data.state === 'offline' && <p className={styles.featureMessage}>
        Your account collection is unavailable right now. You can still preview the designs.
      </p>}
    </section>
    {data.state === 'player' && <section className={styles.loadout} aria-labelledby="cosmetic-loadout">
      <h2 id="cosmetic-loadout">Your loadout</h2>
      <ul>{cosmeticSlots.map(key => {
        const item = items.find(candidate => candidate.id === data.savedEquipment[key]);
        return <li key={key}><span>{slotLabels[key]}</span>
          {item ? <button type="button" onClick={() => select(item.id)} className="text-button">
            {item.enabled ? <Check size={14}/> : <LockKeyhole size={14}/>}
            {item.name}{item.enabled ? '' : ' (unavailable)'}
          </button> : <small>Default</small>}
        </li>;
      })}</ul>
    </section>}
    <section className={styles.catalog} aria-labelledby="cosmetic-catalog">
      <div className={styles.listHeading}>
        <h2 id="cosmetic-catalog">Browse cosmetics</h2>
        <p>{data.state === 'player' ? `${ownership.size} of ${data.catalog.length} owned` : `${items.length} cosmetics`}</p>
      </div>
      <div className={styles.filters}>
        <label>Collection<select value={collection} onChange={event => setCollection(event.target.value as typeof collection)}>
          <option value="all">All collections</option>
          {cosmeticCollections.map(key => <option key={key} value={key}>{collectionDetails[key].name}</option>)}
        </select></label>
        <label>Slot<select value={slot} onChange={event => setSlot(event.target.value as typeof slot)}>
          <option value="all">All slots</option>
          {cosmeticSlots.map(key => <option key={key} value={key}>{slotLabels[key]}</option>)}
        </select></label>
        {data.state === 'player' && <label>Ownership<select value={status} onChange={event => setStatus(event.target.value as Status)}>
          <option value="all">Owned and locked</option><option value="owned">Owned</option><option value="locked">Locked</option>
        </select></label>}
      </div>
      <p className="sr-only" role="status">{visible.length} cosmetics shown</p>
      {visible.length ? <ul className={styles.grid}>{visible.map(item => {
        const owner = ownership.has(item.id);
        const active = data.equipped[item.slot] === item.id;
        const inspecting = item.id === selected?.id;
        return <li key={item.id}>
          <button className={styles.card} type="button" aria-pressed={inspecting}
            aria-label={`Preview ${item.name}, ${slotLabels[item.slot]}, ${item.rarity.toLowerCase()}${
              data.state === 'player' ? ', ' + cosmeticLabel(item, owner, active).toLowerCase() : ''}`}
            onClick={() => select(item.id)}>
            <CosmeticPreview item={item}/>
            <span className={styles.cardContent}>
              <span className={styles.cardName}>{item.name}</span>
              <span className={styles.cardMeta}>{slotLabels[item.slot]} <span>·</span> <span
                className={styles.rarity} data-rarity={item.rarity}>{item.rarity}</span></span>
              {data.state === 'player' && <span className={styles.cardStatus}>
                {active && <Check size={14}/>}
                {!owner && <LockKeyhole size={13}/>}
                {cosmeticLabel(item, owner, active)}
              </span>}
            </span>
          </button>
        </li>;
      })}</ul> : <p className={styles.empty}>No cosmetics match these filters.</p>}
    </section>
  </AccountFrame>;
}
