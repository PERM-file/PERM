# Choosing a route

A **route** is a way to keep a file: a network, and how the file is written to it. PERM prices every route side by side and shows you the ones that fit your file.

## The short answer

| You want to… | Pick | Cost |
| --- | --- | --- |
| Prove you had a file (a contract, a photo, a song) without sharing it | **free proof** | free |
| Let anyone download the file from a link, forever | **permanent storage** (Arweave) | free up to 105 KB, then a small payment in USDC |
| Write the file into the most durable network there is | **bitcoin storage** | network fee, shown before you pay |
| The same method as Bitcoin, at a fraction of the cost | **litecoin storage** | network fee, usually under a cent for small files |

The free proof is always offered, whatever the file and whatever the safety check finds: it never publishes the file, only its fingerprint.

## Permanence grades

Every route has a grade for how permanent it is, and a note on what that depends on. A grade is a judgement about the network, not a promise.

<!-- generated:routes -->
| Route | Grade | Max per item | Status | Permanence depends on |
| --- | --- | --- | --- | --- |
| Fingerprint anchor (OpenTimestamps) | A | any size (fingerprint only) | live | Bitcoin, for the proof. The user keeps their own copy of the file. |
| Bitcoin Ordinals | A | 390 KB | live | Archival full nodes; pruned nodes drop witness data. |
| Arweave | A− | 100 MiB in the studio | live | Storage endowment economics and miner incentives. |
| Litecoin Ordinals | A− | 390 KB | live | A smaller node set than Bitcoin. |
| Dogecoin Doginals | B+ | 400 KB | quotes only | Doginals indexers to reassemble and display chained data. |
| BSV 1Sat Ordinals | B | 10 MB | quotes only | A small set of large nodes. |
| Ethereum L1 calldata | B | 125 KB | quotes only | Clients prune old history (EIP-4444); long-term reads rely on archives. |
<!-- /generated:routes -->

Routes marked *quotes only* are priced in the advanced comparison (**+ compare all networks**), but cannot be used yet. See the [roadmap](../project/roadmap.md).

## What a price includes

The price is the whole amount you send: the network's fee at today's rate and, for inscriptions, a small amount that travels with the inscription and stays yours. Prices are held for 10 minutes. PERM adds nothing on top. How every number is worked out: [pricing](../pricing.md).
