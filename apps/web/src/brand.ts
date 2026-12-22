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
