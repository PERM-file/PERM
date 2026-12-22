# Get a free proof

A free proof shows that your exact file existed at a moment in time, and that it has not changed since. Only the file's fingerprint is published. The file itself stays with you.

Good for: contracts, designs, photos, songs, manuscripts, research: anything where you may one day need to show you had it first.

## Make one

1. Drop your file at [perm.cx](https://perm.cx).
2. Click **get free proof**.
3. A small file called `<your file name>.ots` downloads. That's your proof.

Within a few hours, the proof is sealed into a Bitcoin block. There is nothing else to do.

## Keep it safe

Keep the `.ots` file next to your original file. **You need both** to prove anything: the proof holds the fingerprint, and only the original file has that fingerprint. Change one byte of the file and it no longer matches.

## Check it later

Open [perm.cx/verify](https://perm.cx/verify) and drop the file together with its proof. See [verify a file](verify.md). If the proof was made less than a few hours ago, verify completes it for you and offers the finished proof to save.

You never need PERM to check a proof: it is a standard [OpenTimestamps](https://opentimestamps.org) file, and anyone can check it with the reference tool. See [free proofs](../proofs.md#verifying-a-proof).

## What is published

Only the fingerprint, a 64-character code that cannot be turned back into the file. It goes to public timestamp servers that combine many fingerprints into a single Bitcoin transaction. Nobody can learn what your file contains from it.
