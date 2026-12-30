/** Product name and links, in one place. */
export const BRAND = 'PERM';
export const TAGLINE = 'upload once. keep it forever.';

/** The headline and intro of each tool's hero, in the studio's voice. */
export const HEROES = {
  upload: {
    title: TAGLINE,
    lead: [
      'make any file permanent on public blockchains, where nobody can delete it.',
      "free proof, or permanent storage at the network's own price. no account, no fees added.",
    ],
  },
  view: {
    title: 'stored once. readable forever.',
    lead: [
      'open any inscription or arweave file by its id. your browser reads it straight from the chain and checks every byte.',
      'nothing runs until you choose to see it. no account, nothing to install.',
    ],
  },
  pocket: {
    title: 'fill it once. save with one click.',
    lead: [
      'a pocket is a little litecoin that lives in your browser. open it with your solana wallet, and fill it from any wallet, exchange or swap service.',
      'only you have the key. no account, and you can take everything out at any time.',
    ],
  },
  wallet: {
    title: 'your wallet. your permanent files.',
    lead: [
      'connect a solana or litecoin wallet to see everything you inscribed, and what is in your pocket.',
      'connecting only shares your address. no account, no signature, no payment.',
    ],
  },
  verify: {
    title: 'proven once. checkable forever.',
    lead: [
      'check that a file existed at a moment in time, and that not one byte has changed since.',
      'proofs are checked against the bitcoin block itself. your file stays on your device.',
    ],
  },
} as const;
export const REPO_URL = 'https://github.com/PERM-file/PERM';
export const X_URL = 'https://x.com/perm_file';
/** The docs, published from docs/ by GitBook. */
export const DOCS_URL = 'https://perm-2.gitbook.io/perm-docs';

export const LOGO = [
  ' ____   _____  ____   __  __ ',
  '|  _ \\ | ____||  _ \\ |  \\/  |',
  '| |_) ||  _|  | |_) || |\\/| |',
  '|  __/ | |___ |  _ < | |  | |',
  '|_|    |_____||_| \\_\\|_|  |_|',
].join('\n');
