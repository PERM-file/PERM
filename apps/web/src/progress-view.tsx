import { useEffect, useRef, useState } from 'react';
import { people, progressLine, Rate } from './progress';

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

/**
 * Twelve people, one per twelfth of the file, with the bytes, speed and time
 * left underneath. `finished` replaces the line once every byte is through.
 */
export function Progress({ label, done, total, finished }: { label: string; done: number; total: number; finished?: string }) {
  const reduced = useReducedMotion();
  const [wave, setWave] = useState(false);
  const rate = useRef(new Rate());
  const [speed, setSpeed] = useState<number | null>(null);

  useEffect(() => {
    setSpeed(rate.current.add(performance.now(), done));
  }, [done]);

  useEffect(() => {
    if (reduced) return setWave(false);
    const t = setInterval(() => setWave((w) => !w), 500);
    return () => clearInterval(t);
  }, [reduced]);

  const share = total > 0 ? done / total : 1;
  const complete = done >= total;
  const line = complete && finished ? finished : progressLine(done, total, speed);
  return (
    <div
      className="progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.floor(share * 100)}
      aria-valuetext={line}
    >
      <p className="progress-label">
        {label} <strong>{Math.floor(share * 100)}%</strong>
      </p>
      <div className="progress-people" aria-hidden>
        {people(share, wave).map((p, i) => (
          <pre key={i} className={p.on ? 'person person--on' : 'person'}>
            {p.art}
          </pre>
        ))}
      </div>
      <p className="dim small">{line}</p>
    </div>
  );
}
