import { Clock3 } from 'lucide-react';

export function RoundTimer({ seconds, label = 'Time remaining', warn = true }: { seconds: number; label?: string; warn?: boolean }) {
  const urgent = warn && seconds <= 5;
  return <>
    <span className={urgent ? 'clock urgent' : 'clock'} role="timer" aria-live="off" aria-label={`${label}: ${seconds} seconds`}>
      <Clock3 size={16} aria-hidden="true" /> {seconds}s
    </span>
    {warn && <span className="sr-only" role="status" aria-atomic="true">{urgent && seconds > 0 ? `${label}: 5 seconds or less.` : ''}</span>}
  </>;
}
