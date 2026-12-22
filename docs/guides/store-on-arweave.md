# Store a file on Arweave

Arweave is a network built to store data permanently. A file stored there gets a link that anyone can open, today and in a hundred years, and nobody can delete it.

## Small files: free, no wallet

Files up to **105 KB** are stored for free, covered by the free tier of the Turbo upload service.

1. Drop your file at [perm.cx](https://perm.cx).
2. Under **permanent storage**, confirm the two statements: that anyone can see the file and nobody can ever delete it, and that you have the right to publish it.
3. Click **store forever**.

## Larger files: pay in USDC on Base

Files up to **100 MiB** can be stored for a small payment in USDC on Base, from a browser wallet such as MetaMask, Rabby or Coinbase Wallet. The exact price is shown before any wallet opens.

1. Confirm the two statements, then click **store forever**.
2. Under **choose a wallet**, pick your wallet. PERM switches it to Base and checks your USDC balance.
3. Your wallet asks you to sign **one** payment: exactly the price shown, to the storage service. There is no gas to pay and no standing approval.

PERM never holds your money and adds no fee: the payment goes straight to the storage service. If you decline in your wallet, nothing is paid or stored.

## When it's done

![Progress while a large file is read: twelve ASCII people stand up, one for each twelfth of the file](../screenshots/progress-day.png)

Your file gets its **permanent link**. You can:

* **copy link** to share it,
* **open** it on the Arweave gateway,
* **view on PERM** to see it in the [viewer](view.md),
* **save receipt**: a small file with the link and the fingerprint anyone can check the file against.

PERM reads the stored copy back and compares its fingerprint with your original, so you know it arrived intact. A brand-new link can take a few minutes to start working while the copy spreads through the network.

## What becomes public

The file, its type and its fingerprint. Your file name is never published.

How it works in detail: [Arweave storage](../arweave.md).
