import { useEffect, useState } from 'react';
import type { PermanenceGrade } from './api';

/** `[#####]` meter: how permanent a route is. */
const GRADE_LEVEL: Record<PermanenceGrade, number> = { A: 5, 'A-': 4, 'B+': 3, B: 2 };

export function gradeMeter(grade: PermanenceGrade): string {
  const n = GRADE_LEVEL[grade];
  return `[${'#'.repeat(n)}${'.'.repeat(5 - n)}]`;
}

/** `##########` bar: a cost relative to the most expensive route shown. */
export function costBar(value: number, max: number, width = 10): string {
  if (value <= 0 || max <= 0) return '.'.repeat(width);
  const n = Math.max(1, Math.round((value / max) * width));
  return '#'.repeat(n) + '.'.repeat(width - n);
}

/** A dashed rule that fills whatever width it is given. */
export function Rule({ label, index }: { label?: string; index?: string }) {
  return (
    <div className="rule" aria-hidden={label ? undefined : true}>
      {index && <span className="rule-index">{index}</span>}
      {label && <span className="rule-label">{label}</span>}
      <span className="rule-line">{'-'.repeat(240)}</span>
    </div>
  );
}

const FRAMES = ['|', '/', '-', '\\'];

export function Spinner() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % FRAMES.length), 120);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="spinner" aria-hidden>
      {FRAMES[i]}
    </span>
  );
}
