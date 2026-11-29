'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { feedbackAreas, feedbackKinds, feedbackStatuses, type BetaFeedbackPage, type BetaFeedbackReview,
  type FeedbackStatus } from '@/lib/beta/feedback';
import { accountRequest } from './account-client';
import { ReviewFrame } from './review-frame';
import styles from './admin-review.module.css';

const path = '/api/admin/feedback';
const timestamp = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

function StatusOptions() {
  return Object.entries(feedbackStatuses).map(([status, title]) => <option value={status} key={status}>{title}</option>);
}

export function FeedbackReview() {
  const [list, setList] = useState<BetaFeedbackPage>();
  const [filter, setFilter] = useState<FeedbackStatus | ''>('new');
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ page: String(page) });
    if (filter) query.set('status', filter);
    void accountRequest<BetaFeedbackPage>(`${path}?${query}`, undefined, controller.signal)
      .then(setList, failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [filter, page, refresh]);

  async function submit(event: FormEvent<HTMLFormElement>, row: BetaFeedbackReview) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(row.id);
    setNotice('');
    setError('');
    try {
      await accountRequest(path, { id: row.id, expected: row.status, status: data.get('status'), note: data.get('note') });
      setNotice('Feedback review saved.');
      setRefresh(value => value + 1);
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(''); }
  }

  return <ReviewFrame view="feedback">
    <div className={styles.controls}><label>Review status<select value={filter} onChange={event => {
      setFilter(event.target.value as FeedbackStatus | ''); setPage(1); setError(''); setNotice('');
    }}><option value="">All statuses</option><StatusOptions/></select></label></div>
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="account-notice" role="status">{notice}</p>}
    {!list ? <p role="status">Loading feedback…</p> : <>
      {list.rows.length ? <ul className={styles.items}>{list.rows.map(row => <li key={`${row.id}:${row.reviewed_at ?? 'new'}`}>
        <article className={`panel player-panel ${styles.stack}`}>
          <header><h2>{feedbackKinds[row.kind]}</h2><p className="subheading">{feedbackAreas[row.area]} ·{' '}
            <time dateTime={row.created_at}>{timestamp.format(new Date(row.created_at))} UTC</time> · {feedbackStatuses[row.status]}</p></header>
          <p className={styles.preline}>{row.message}</p>
          {row.context.matchId && <details><summary>Gameplay context</summary><dl>
            <dt>Match</dt><dd>{row.context.matchId}</dd>
            {row.context.round && <><dt>Round</dt><dd>{row.context.round}</dd></>}
            {row.context.questionId && <><dt>Question</dt><dd><Link href={`/admin/questions?id=${encodeURIComponent(row.context.questionId)}${row.context.questionVersion ? `&version=${row.context.questionVersion}` : ''}`}>
              {row.context.questionId}{row.context.questionVersion ? ` · v${row.context.questionVersion}` : ''}</Link></dd></>}
          </dl></details>}
          <form className={`account-form ${styles.review}`} onSubmit={event => { void submit(event, row); }}>
            <label>Status<select name="status" defaultValue={row.status}><StatusOptions/></select></label>
            <label>Internal note<textarea name="note" maxLength={1200} rows={2} defaultValue={row.review_note ?? ''}/></label>
            <button type="submit" className="secondary" disabled={!!busy}>Save review</button>
          </form>
        </article>
      </li>)}</ul> : <p>No feedback matches this status.</p>}
      <nav className={styles.controls} aria-label="Feedback pages">
        {list.page > 1 && <button type="button" className="secondary" onClick={() => setPage(value => value - 1)}>Previous</button>}
        <span>Page {list.page}</span>
        {list.hasMore && <button type="button" className="secondary" onClick={() => setPage(value => value + 1)}>Next</button>}
      </nav>
    </>}
  </ReviewFrame>;
}
