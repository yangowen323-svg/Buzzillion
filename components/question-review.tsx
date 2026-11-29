'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { questionReviewChecklist, questionStateLabel, questionStates, type QuestionReviewDetail, type QuestionReviewPage,
  type QuestionState } from '@/lib/wiki/review-contracts';
import { accountRequest } from './account-client';
import { ReviewFrame } from './review-frame';
import styles from './admin-review.module.css';

const path = '/api/admin/questions';
const transitions: Record<QuestionState, QuestionState[]> = {
  draft: ['under_review'], under_review: ['verified', 'draft'], verified: ['published', 'under_review'],
  published: ['deprecated'], deprecated: [],
};
const choices: Partial<Record<QuestionState, string>> = {
  draft: 'Return to draft', under_review: 'Send to review', verified: 'Verify question', published: 'Publish approved revision', deprecated: 'Deprecate question',
};

export function QuestionReview({ initialSelection }: { initialSelection?: { id: string; version: number } }) {
  const [list, setList] = useState<QuestionReviewPage>();
  const [detail, setDetail] = useState<QuestionReviewDetail>();
  const [query, setQuery] = useState({ q: '', state: '', page: 1 });
  const [selected, setSelected] = useState(initialSelection);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const shouldFocusDetail = useRef(false);
  const detailHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(query.page) });
    if (query.q) params.set('q', query.q);
    if (query.state) params.set('state', query.state);
    void accountRequest<QuestionReviewPage>(`${path}?${params}`, undefined, controller.signal)
      .then(setList, error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [query, revision]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ id: selected.id, version: String(selected.version) });
    void accountRequest<QuestionReviewDetail>(`${path}?${params}`, undefined, controller.signal)
      .then(setDetail, error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [selected, revision]);

  useEffect(() => {
    if (detail && shouldFocusDetail.current) {
      detailHeading.current?.focus();
      shouldFocusDetail.current = false;
    }
  }, [detail]);

  const save = useCallback(async (input: object) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await accountRequest<{ state: QuestionState }>(path, input);
      setNotice(`Review saved. ${questionStateLabel[result.state]}.`);
      setRevision(value => value + 1);
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }, []);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError('');
    setQuery({ q: String(data.get('q') ?? '').trim(), state: String(data.get('state') ?? ''), page: 1 });
  }

  return <ReviewFrame view="questions">
    <form className={styles.controls} onSubmit={search}>
      <label>Search questions<input name="q" type="search" maxLength={120}/></label>
      <label>Review state<select name="state"><option value="">All states</option>
        {questionStates.map(state => <option key={state} value={state}>{questionStateLabel[state]}</option>)}
      </select></label>
      <button type="submit" className="secondary">Search</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="account-notice" role="status">{notice}</p>}
    {!list ? <p role="status">Loading question bank…</p> : <>
      {!list.rows.length && <p>No question revisions match your search.</p>}
      <ul className={styles.items}>
        {list.rows.map(row => <li key={`${row.id}:${row.version}`}><button type="button" className={`secondary ${styles.item}`}
          aria-pressed={selected?.id === row.id && selected.version === row.version} onClick={() => {
            shouldFocusDetail.current = true;
            setDetail(undefined); setSelected({ id: row.id, version: row.version }); setError(''); setNotice('');
          }}>
          <span className={styles.entry}>{row.prompt ?? row.id}</span><small>{questionStateLabel[row.state]} · v{row.version}</small>
        </button></li>)}
      </ul>
      <nav className={styles.controls} aria-label="Question pages">
        {list.page > 1 && <button className="secondary" type="button" onClick={() => setQuery(old => ({ ...old, page: old.page - 1 }))}>Previous</button>}
        <span>Page {list.page}</span>
        {list.hasMore && <button className="secondary" type="button" onClick={() => setQuery(old => ({ ...old, page: old.page + 1 }))}>Next</button>}
      </nav>
    </>}
    {selected && !detail && <p role="status">Loading selected revision…</p>}
    {detail && <QuestionDetail key={`${detail.entry.id}:${detail.entry.version}:${detail.entry.state}:${detail.entry.tracked}`}
      detail={detail} heading={detailHeading} busy={busy} secondReviewer={list?.secondReviewer ?? true} save={save}/>}
  </ReviewFrame>;
}

function QuestionDetail({ detail, heading, busy, secondReviewer, save }: {
  detail: QuestionReviewDetail; heading: React.Ref<HTMLHeadingElement>; busy: boolean;
  secondReviewer: boolean; save: (input: object) => Promise<void>;
}) {
  const { entry, card, history } = detail;
  const [target, setTarget] = useState<QuestionState>(transitions[entry.state][0] ?? entry.state);
  const identity = { id: entry.id, version: entry.version };
  const allowed = transitions[entry.state].filter(state => (entry.available || state === 'deprecated') && (state !== 'published' || entry.releaseApproved));
  const action = allowed.includes(target) ? target : allowed[0];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void save({ ...identity, action: 'transition', state: action, expected: entry.state, note: String(data.get('note') ?? ''),
      checks: action === 'verified' ? questionReviewChecklist.map((_item, index) => data.has(`check-${index}`)) : undefined,
      rankedEligible: data.has('rankedEligible'), dailyEligible: data.has('dailyEligible') });
  }

  return <section className={`panel player-panel ${styles.stack} ${styles.detail}`} aria-labelledby="question-review-detail">
    <h2 id="question-review-detail" tabIndex={-1} ref={heading}>{entry.prompt ?? entry.id}</h2>
    <p className={styles.entry}>{entry.id} · Version {entry.version} · {questionStateLabel[entry.state]}
      {entry.category && ` · ${entry.category}`} {entry.difficulty && ` · ${entry.difficulty}`}</p>
    {card ? <>
      <p>Evidence checked {card.source.verifiedOn}. <a href={card.source.url} rel="noreferrer">Open source</a></p>
      {card.quality && <p>{card.quality.answerCount} answers · {card.quality.answerDiversity} variety ·
        {' '}{card.quality.aliasCoverage} answers with aliases · {card.quality.sourceReliability} · {card.quality.versionSensitivity}</p>}
      <details><summary>Accepted answers</summary><ul>{card.answers.map(answer => <li key={answer.label}>
        {answer.label} {answer.aliases.length ? `(${answer.aliases.join(', ')})` : ''} · Weight {answer.weight}
        {answer.evidence?.map(source => <span key={source.url}> · <a href={source.url} rel="noreferrer">{source.publisher}</a></span>)}
      </li>)}</ul></details>
    </> : <p>This revision is unavailable in the deployed review bundle.</p>}
    {!entry.releaseApproved && entry.available && <p>Publication requires a validated release manifest for this exact revision.</p>}
    {!entry.tracked ? <button type="button" className="primary" disabled={busy || !entry.available} onClick={() => {
      void save({ ...identity, action: 'track', asDraft: entry.state === 'draft' });
    }}>{entry.state === 'draft' ? 'Create draft review' : 'Manage published revision'}</button> : !!allowed.length && <form className={`account-form ${styles.review}`} onSubmit={submit}>
      <label>Action<select value={action} onChange={event => setTarget(event.target.value as QuestionState)}>
        {allowed.map(state => <option value={state} key={state}>{choices[state]}</option>)}
      </select></label>
      {action === 'verified' && <fieldset><legend>Review checklist</legend>{questionReviewChecklist.map((item, index) =>
        <label className={styles.field} key={item}><input type="checkbox" name={`check-${index}`} required/> {item}</label>)}</fieldset>}
      {action === 'published' && <fieldset><legend>Competitive eligibility</legend>
        <label className={styles.field}><input type="checkbox" name="rankedEligible" defaultChecked={entry.rankedEligible}/> Include in Ranked where eligible</label>
        <label className={styles.field}><input type="checkbox" name="dailyEligible" defaultChecked={entry.dailyEligible}/> Include in Daily where eligible</label>
        {secondReviewer && <p>A different administrator must publish this revision.</p>}
      </fieldset>}
      <label>Review note<textarea name="note" required minLength={3} maxLength={1200} rows={3}/></label>
      <button type="submit" className="primary" disabled={busy}>Save review</button>
    </form>}
    {history.length > 0 && <section><h3>Review history</h3><ol>{history.map((event, index) => <li key={index}>
      Version {event.details.version} · {questionStateLabel[event.details.state]} · <time dateTime={event.createdAt}>{event.createdAt.slice(0, 10)}</time>
      {event.details.note ? <p className={styles.preline}>{event.details.note}</p> : null}
    </li>)}</ol></section>}
  </section>;
}
