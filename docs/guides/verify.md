# Verify a file

[perm.cx/verify](https://perm.cx/verify) tells you whether a file was proven or stored, and when. Your file is read on your device and never uploaded.

![Verifying hello-world.txt with its proof: it existed by May 28, 2015, sealed in Bitcoin block 358,391](../screenshots/verify-day.png)

## Check a file

Drop the file, and its `.ots` proof if you have one. You can drop both at once, in any order. PERM then checks three things.

### Free proof

If you added a `.ots` proof, PERM checks:

1. that the proof belongs to this exact file, and
2. that it is sealed in a real Bitcoin block, by comparing it with the block itself.

You see when the file existed and in which block, for example: *this exact file existed by May 28, 2015, sealed in bitcoin block 358,391.*

If the proof is only a few hours old, it may still be **pending**. PERM asks the timestamp servers for the rest of it, and once it is complete, offers **save the completed proof**. Keep the completed one: it can be checked without any server.

### Arweave

PERM searches Arweave for copies stored with the same fingerprint, as PERM stores every file. Each match links to the [viewer](view.md).

### An inscription

Bitcoin and Litecoin cannot be searched by content. To check an inscription, paste its id under **compare**. PERM reads it from the chain and tells you whether it holds exactly your file, byte for byte.

## Reading the results

| Mark | Meaning |
| --- | --- |
| `[x]` | Confirmed |
| `[ ]` | Nothing found |
| `[~]` | Still waiting, or checking |
| `[!]` | A problem: for example, the proof belongs to a different file |

How it works in detail: [viewer and verify](../viewer.md#how-verify-works).
