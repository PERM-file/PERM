import { paintPicture } from '@perm/inscribe/picture';

/** The profile picture of a wallet. The small one is only the star. */
export function Picture({ address, small = false }: { address: string; small?: boolean }) {
  return (
    <canvas
      ref={(canvas) => {
        if (canvas) paintPicture(canvas, address, small ? 46 : 500, { letters: !small });
      }}
      className={small ? 'wallet-picture' : 'who-picture'}
      {...(small ? { 'aria-hidden': true } : { role: 'img', 'aria-label': 'profile picture of this wallet' })}
    />
  );
}
