export const QUESTIONS: { q: string; a: string }[] = [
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
    q: 'how does bitcoin or litecoin storage work?',
    a: "your browser makes a one-time address that holds your file. you send the exact amount to it from your own wallet, and your browser then writes the file into the chain and sends the inscription to your address. the money goes to the network, not to us, and the key never leaves your device.",
  },
  {
    q: 'what happens when i connect my wallet?',
    a: "your wallet shares its address, and nothing else: there is nothing to sign or pay. your browser then shows the files this address keeps, and what is in your pocket. you also get a profile picture made from your address, the same on perm.cx and permWIKI. opening the pocket is a step of its own, and asks you to sign a message.",
  },
  {
    q: 'what is the pocket?',
    a: "a little litecoin in your browser that pays for many saves, for people without a litecoin wallet. your solana wallet opens it by signing a message, or you keep its key in a backup file. you fill it with litecoin, also through a swap service that turns other coins into litecoin. we never hold that money, and you can take it out at any time.",
  },
  {
    q: 'what if i close the page after paying?',
    a: 'nothing is lost. the inscription is saved in your browser and finishes when you come back. you can also save a backup file during payment and open it from the bottom of this page, on any device, to finish it or send the money back.',
  },
  {
    q: 'what does the safety check look for?',
    a: 'before you can store a file, your browser looks through it for things that must never be public: wallet recovery phrases and private keys, programs, passwords and tokens, email addresses, phone numbers, bank details, and the location hidden in photos. nothing is sent anywhere for this. a photo can be cleaned with one click.',
  },
  {
    q: 'can i look at files other people stored?',
    a: 'yes. open view and paste an inscription id, an arweave id, or a link to one. it works for anything on bitcoin, litecoin and arweave, not only files stored with perm. your browser reads the file straight from the chain and checks it, and you can download the exact bytes.',
  },
  {
    q: 'is it safe to open things in the viewer?',
    a: 'the viewer only shows files, it never runs them. pictures, videos and web pages stay hidden until you click show, web pages are shown with all code switched off, and programs or pdfs are never opened. a download only saves the file: it can only harm your device if you open it, so the viewer warns you first about programs and scripts.',
  },
  {
    q: 'how do i check a free proof later?',
    a: "open verify and drop your file together with its .ots proof. your browser checks the proof against the bitcoin block itself. if the proof was still pending, perm completes it and you can save the finished proof. you can also check it without perm, with the standard ots tool.",
  },
  {
    q: 'does perm see what i view or check?',
    a: 'no. your browser reads files straight from public sources, such as mempool.space, litecoinspace.org, blockcypher.com and arweave.net, so those services see your ip address, as with any website. files you check are read on your device and never uploaded.',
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
