import { useEffect, useRef, useState } from 'react';
import { encode as qrEncode } from 'uqr';
import { swapNet, relayLitecoin, broadcast, feeRate, isKnown, loadPocket, mountPocket, paymentsTo, POCKET, receivedBy, type PanelOptions, type PocketNet } from '@perm/inscribe';

/** The visitor's pocket on this site: the shared panel, talking to the Litecoin network from the browser. */

relayLitecoin('/api/ltc');
export const swaps = swapNet();

export const pocketNet: PocketNet = {
  payments: (address) => paymentsTo('litecoin', address),
  received: (address) => receivedBy('litecoin', address),
  feeRate: () => feeRate('litecoin'),
  broadcast: (txHex) => broadcast('litecoin', txHex),
  known: (txid) => isKnown('litecoin', txid),
};

/** A QR code as SVG. Only numbers from the code itself go into the markup, never the text. */
export function qrMarkup(text: string): string {
  const { data, size } = qrEncode(text, { ecc: 'M', border: 2 });
  const path = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('');
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="qr code of the payment"><rect class="qr-bg" width="${size}" height="${size}"/><path class="qr-fg" d="${path}"/></svg>`;
}

/** Mounted once. Later changes of its options are seen without starting again. */
export function PocketPanel({ usdPerCoin, swap, ...options }: Pick<PanelOptions, 'pay' | 'onlyOpen' | 'onPocket'> & { usdPerCoin?: number; swap?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const now = useRef({ ...options, usdPerCoin });
  now.current = { ...options, usdPerCoin };
  const paying = !!options.pay;
  const { onlyOpen } = options;
  useEffect(
    () =>
      mountPocket(box.current!, {
        net: pocketNet,
        qr: qrMarkup,
        usd: (v) => (now.current.usdPerCoin ? (Number(v) / 1e8) * now.current.usdPerCoin : null),
        onlyOpen,
        ...(swap ? { swap: swaps } : {}),
        onPocket: (p) => now.current.onPocket?.(p),
        ...(paying
          ? {
              pay: {
                get label() {
                  return now.current.pay!.label;
                },
                amount: () => now.current.pay!.amount(),
                paid: () => now.current.pay!.paid(),
                run: (p) => now.current.pay!.run(p),
              },
            }
          : {}),
      }),
    [paying, onlyOpen, swap],
  );
  return <div ref={box} />;
}

/** Dollars for one litecoin, once known. */
export function useLitecoinPrice(): number | undefined {
  const [usd, setUsd] = useState<number>();
  useEffect(() => {
    let gone = false;
    fetch('https://litecoinspace.org/api/v1/prices', { signal: AbortSignal.timeout(15_000) })
      .then((r) => r.json() as Promise<{ USD?: number }>)
      .then(({ USD }) => !gone && USD && USD > 0 && setUsd(USD))
      // Without a price, amounts are shown in litecoin only.
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, []);
  return usd;
}

/** A pocket made while this was open can always be emptied, also after it is closed again. */
export function PocketPage({ open, swap }: { open: boolean; swap?: boolean }) {
  const usd = useLitecoinPrice();
  return (
    <section className="tool" aria-label="pocket">
      {open && (
        <p>
          <button className="link small" data-guide="pocket">
            how does this work?
          </button>
        </p>
      )}
      {open || loadPocket() ? <PocketPanel usdPerCoin={usd} swap={swap} /> : <p className="notice">the {POCKET.name} opens soon. please come back later.</p>}
    </section>
  );
}
