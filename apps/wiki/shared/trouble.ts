/**
 * What can go wrong while an order is written, in words that say what
 * happened, whether the money is safe and what to do. The codes are the same
 * on the page and in the server's log, so both can be matched.
 */

export type Code = 'OFFLINE' | 'BUSY' | 'EXPLORER' | 'BLOCK' | 'FEE' | 'SPENT' | 'REFUSED' | 'TAKEN' | 'FULL' | 'MISMATCH' | 'OTHER';

export interface Trouble {
  code: Code;
  what: string;
  next: string;
  /** Trying again won't help by itself: offer the money back at once. */
  stuck: boolean;
}

const TEXT: Record<Exclude<Code, 'OTHER'>, Omit<Trouble, 'code'>> = {
  OFFLINE: { what: 'this page has no connection.', next: 'check your internet. it goes on by itself.', stuck: false },
  BUSY: { what: 'too many requests came from your connection.', next: 'nothing to do. it goes on by itself in a few minutes.', stuck: false },
  EXPLORER: { what: 'the service that connects this site to the litecoin network does not answer.', next: 'nothing to do. it is tried again by itself.', stuck: false },
  BLOCK: { what: 'the network wants to see the last step in a block first.', next: 'nothing to do. the next block usually comes within a few minutes.', stuck: false },
  FEE: { what: 'network fees went up after you paid, so the network does not take this step now.', next: 'wait until fees fall, or take back what is not written yet.', stuck: true },
  SPENT: { what: 'the network says that this money was moved already.', next: 'if you opened this order on another device, finish it there. otherwise send us the details below.', stuck: true },
  REFUSED: { what: 'the litecoin network refused this step.', next: 'take back what is not written yet, and send us the details below.', stuck: true },
  TAKEN: { what: 'somebody else is making one of these articles permanent right now.', next: 'wait half an hour, or take your money back and choose again.', stuck: true },
  FULL: { what: 'many people are paying right now, so there is no room to prepare your articles.', next: 'it is tried again by itself. you can also take your money back.', stuck: false },
  MISMATCH: { what: 'an article arrived damaged, so nothing more was sent.', next: 'load the page again. if it stays, send us the details below.', stuck: true },
};

/** The network's own words for a refused transaction. */
export function refusal(message: string): 'BLOCK' | 'FEE' | 'SPENT' | 'REFUSED' {
  if (/too-long-mempool-chain|descendant|ancestor/i.test(message)) return 'BLOCK';
  if (/min relay fee|mempool min fee|insufficient fee|insufficient priority|mempool full/i.test(message)) return 'FEE';
  if (/missing-?or-?spent|missing inputs|txn-mempool-conflict/i.test(message)) return 'SPENT';
  return 'REFUSED';
}

/** `status` is the server's answer; null for an error of the page itself, 0 for no connection. */
export function troubleOf(message: string, status: number | null): Trouble {
  const code: Code =
    status === null
      ? /fingerprint/.test(message)
        ? 'MISMATCH'
        : 'OTHER'
      : status === 0
        ? 'OFFLINE'
        : status === 429
          ? 'BUSY'
          : status === 409
            ? 'TAKEN'
            : status === 503
              ? 'FULL'
              : status === 400
                ? refusal(message)
                : 'EXPLORER';
  return code === 'OTHER' ? { code, what: message, next: 'if this stays, send us the details below.', stuck: false } : { code, ...TEXT[code] };
}
