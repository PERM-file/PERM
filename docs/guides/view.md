# View anything on chain

The viewer at [perm.cx/view](https://perm.cx/view) opens anything stored on Bitcoin, Litecoin or Arweave: not only files stored with PERM.

![The viewer showing PERM's first inscription, read from Litecoin and checked against its transaction](../screenshots/view-day.png)

## Open something

Paste any of these and click **view**:

* an inscription id, like `cf38affe…6a547e79i0`,
* a transaction id (opens its first inscription),
* an Arweave id,
* a link that contains one of them, from any explorer or gateway.

Every item has its own address, `perm.cx/i/<id>`, which you can share. Try [PERM's first inscription](https://perm.cx/i/cf38affe98325fd5172caea88efba7934ddfcb86005c3d1405ff46526a547e79i0).

Inscription numbers like `#12345` are not supported: use the id.

## What you see

* **network** and **block**: where and when it was stored;
* **type** and **size**;
* **fingerprint**: the code anyone can check the file against;
* a check line, `[x]`, that confirms the bytes really come from that transaction or match the fingerprint they were stored with;
* the content itself, framed and labelled *content from the chain, not from PERM*.

## Safe by design

Anyone can store anything on a chain, so the viewer never runs what it shows:

* **Text** is shown at once, as plain text.
* **Pictures, videos and web pages** stay hidden until you click **show**.
* **Web pages** are shown with all code switched off: no scripts, no forms, nothing loaded from elsewhere.
* **Programs and PDFs** are never opened. You can only download them.

The [safety check](../safety-check.md) runs on what you view, too. If an item is a program or a script, PERM warns you, and **download** needs a second click.

A download only saves the file. It can only harm your device if you open it, so open files from strangers with the same care as any download.

## Download

**download** saves the exact bytes from the chain, named after the id. **copy link** copies the item's `perm.cx/i/` address, and **open in explorer** opens it on an explorer.

## Privacy

Your browser reads items straight from public services: mempool.space, litecoinspace.org, blockcypher.com and the Arweave gateways. They see your IP address, as with any website. PERM's server never sees what you look at.

How it works in detail: [viewer and verify](../viewer.md).
