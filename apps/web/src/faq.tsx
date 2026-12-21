const QUESTIONS: { q: string; a: string }[] = [
  {
    q: 'what does permanent mean?',
    a: 'stored files are written to public blockchains, which thousands of independent computers keep copies of. no company, including perm, can delete or change them.',
  },
  {
    q: 'what is a free proof?',
    a: "a tiny record of your file's fingerprint, sealed into bitcoin. later, anyone can check that your exact file existed at that moment and has not changed since. the file itself is never published.",
  },
  {
    q: 'is my file uploaded?',
    a: 'not for a free proof. your browser reads the file and sends only its fingerprint, a short code that cannot be turned back into the file. storage options upload the file straight from your browser to the storage network, never through our server, and it becomes public.',
  },
  {
    q: 'which option should i pick?',
    a: 'pick the free proof to prove you had a file, like a contract, a photo or a song, without sharing it. pick storage when you want anyone to be able to download it from a link, forever.',
  },
  {
    q: 'can i delete it later?',
    a: 'no. stored files can never be removed, by you or by us. only store what you are sure about, and never anything private.',
  },
  {
    q: 'why do prices change?',
    a: 'network fees go up and down with demand. the price you see is held for 10 minutes. you pay once: there is no subscription.',
  },
];

export function Faq() {
  return (
    <div className="faq">
      {QUESTIONS.map(({ q, a }) => (
        <details key={q}>
          <summary>{q}</summary>
          <p>{a}</p>
        </details>
      ))}
    </div>
  );
}
