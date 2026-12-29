import { beforeEach, expect, it, vi } from 'vitest';

const states: Record<string, boolean | null> = {};
vi.mock('../web/src/api', () => ({ api: { confirmed: async (txid: string) => states[txid] }, ApiError: class extends Error {} }));
const kept = new Map<string, string>();
vi.stubGlobal('document', { querySelector: () => null });
vi.stubGlobal('matchMedia', () => ({ matches: true }));
vi.stubGlobal('localStorage', {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
});
const { loadJobs, openJob, saveJob, settle, writtenArticles } = await import('../web/src/jobs');
const { sendable } = await import('../web/src/payment');

const job = () => ({
  v: 1 as const,
  app: 'permwiki' as const,
  edition: '2026-12',
  articles: [{ page: 'Bat', title: 'Bat', pieces: ['', ''] }],
  by: 'ada',
  destination: 'x',
  feeRate: 1,
  secret: '01'.repeat(32),
  address: 'one',
  amount: '100000',
  hold: '',
  createdAt: '2026-12-28T00:00:00Z',
  sent: ['a', 'b'],
  recorded: [true, true],
  done: true,
});

beforeEach(() => kept.clear());

it('keeps a written job until every piece is in a block', async () => {
  const j = job();
  saveJob(j);
  Object.assign(states, { a: true, b: false });
  expect(await settle(j)).toBe(false);
  expect(loadJobs()).toHaveLength(1);
  expect(openJob()).toBeUndefined();
  states.b = true;
  expect(await settle(j)).toBe(true);
  expect(loadJobs()).toHaveLength(0);
});

it('opens a job again when the network lost a piece', async () => {
  const j = job();
  Object.assign(states, { a: true, b: null });
  expect(await settle(j)).toBe(false);
  expect(openJob()).toMatchObject({ sent: ['a', null], recorded: [true, false], done: false, confirmed: 1 });
});

it('finds every lost piece in one look', async () => {
  const j = { ...job(), sent: ['a', 'b', 'c', 'd'], recorded: [true, true, true, true] };
  Object.assign(states, { a: true, b: null, c: false, d: null });
  expect(await settle(j)).toBe(false);
  expect(openJob()).toMatchObject({ sent: ['a', null, 'c', null], recorded: [true, false, true, false] });
});

it('knows which articles are complete in an order that was stopped', () => {
  const articles = ['A', 'B', 'C'].map((page, i) => ({ page, title: page, pieces: Array<string>(i + 1).fill('') }));
  const j = { ...job(), articles, sent: ['a', 'b', null, 'd', 'e', 'f'] };
  expect(writtenArticles(j).map((a) => a.page)).toEqual(['A', 'C']);
});

it('never asks for a rest that wallets refuse to send', () => {
  expect(sendable(58n, 1000n)).toBe(10_000n);
  expect(sendable(20_000n, 1000n)).toBe(20_000n);
  expect(sendable(0n, 1000n)).toBe(0n);
});
