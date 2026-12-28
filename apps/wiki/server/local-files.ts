import { createHash } from 'node:crypto';

/**
 * Files stored on the English Wikipedia itself are mostly non-free: logos,
 * covers, film stills, allowed there under fair use only. They must not be
 * written into a chain, so only images from Wikimedia Commons are used.
 *
 * The list holds the first four bytes of the SHA-1 of every such file name,
 * sorted. About one free image in 4,000 is left out by accident.
 */
export function localFiles(list: Buffer): (name: string) => boolean {
  const count = list.length / 4;
  const has = (name: string) => {
    const want = createHash('sha1').update(name).digest().readUInt32BE(0);
    let low = 0;
    let high = count;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (list.readUInt32BE(mid * 4) < want) low = mid + 1;
      else high = mid;
    }
    return low < count && list.readUInt32BE(low * 4) === want;
  };
  return (name) => {
    const plain = name.replace(/^\d+px-/, '').replaceAll(' ', '_');
    const first = plain.charAt(0).toUpperCase() + plain.slice(1);
    // The package adds an extension to images it converted: "Logo.svg.png".
    return has(first) || has(first.replace(/\.(png|webp|jpe?g)$/i, ''));
  };
}
