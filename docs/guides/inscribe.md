# Inscribe on Bitcoin or Litecoin

An inscription writes your file into a Bitcoin or Litecoin transaction. It becomes part of the chain itself, copied by every full node, and it is sent to your own address, where it stays yours.

* **Bitcoin** is the most durable network, and costs more.
* **Litecoin** uses the same method at a fraction of the cost.

Files up to **390 KB** can be inscribed.

## What you need

A wallet with a small amount of BTC or LTC, and an address to receive the inscription. Ordinals-aware wallets are best, because they keep inscriptions apart from ordinary coins:

* Bitcoin: [Xverse](https://www.xverse.app), [UniSat](https://unisat.io) or [Leather](https://leather.io)
* Litecoin: [LiteScribe](https://litescribe.io)

Any wallet can pay. Only the receiving address matters for keeping the inscription safe.

## Step by step

![A Litecoin inscription waiting for payment: the exact amount, a QR code and a one-time address](../screenshots/inscribe-day.png)

1. **Choose the route.** Drop your file, then click **inscribe on bitcoin** or **inscribe on litecoin**. PERM fetches today's network fee.
2. **Choose who keeps it, and enter the address.** It can be your own wallet or somebody else's; where the [pocket](pocket.md) is offered, that can keep it too. Paste the address that should hold the inscription, or fill it from your wallet with one click. PERM warns you if it is not a taproot address (it starts with `bc1p` on Bitcoin, `ltc1p` on Litecoin), because a wallet without ordinals support may spend the inscription by mistake.
3. **Check the amount.** PERM shows:
   * **network fee**: what the network charges to write your file;
   * **kept by you**: a small amount sent along with your inscription, which stays yours;
   * **you send**: the total, plus your wallet's own sending fee. PERM adds nothing.
4. **Confirm and continue.** Confirm the two statements, then click **continue to payment**.
5. **Pay.** Send the exact amount to the one-time address shown: scan the QR code, use **copy address** and **copy amount**, or pay in one click from a connected wallet.
6. **Wait.** Your payment shows up within a minute of sending. PERM then writes your file into the chain, sends the inscription to your address and reads it back to check every byte.

If you send too little, PERM shows what arrived and asks for the rest. Anything above the price comes back to you as change. If the inscription goes to somebody else, PERM asks for an address of your own first.

## If something goes wrong

**You closed the page after paying.** Nothing is lost. The unfinished inscription is saved in your browser and continues when you come back to [perm.cx](https://perm.cx).

**You want to finish on another device.** During payment, click **save a backup file**. Open it later from **finish an inscription from a backup file** at the bottom of the page, on any device.

**You changed your mind.** Click **cancel** during payment. If money already arrived, PERM offers to **send it back** to your address, minus the network fee. Nothing gets inscribed.

> The backup file holds the one-time key for your inscription address. It can only move what was sent to that one address, but keep it private until the inscription is done.

## When it's done

You get the **inscription id**, the permanent name of your inscription. You can copy it, **view on PERM** in the [viewer](view.md), or open it in an explorer. A brand-new id can take a few minutes to show up in explorers while the transaction spreads through the network.

How it works in detail: [Bitcoin and Litecoin inscriptions](../inscriptions.md).
