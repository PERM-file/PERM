import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { RawTx, utils } from '@scure/btc-signer';
import { tapLeafHash } from '@scure/btc-signer/payment.js';
import { CHAINS, type Chain } from '@perm/inscribe';

/**
 * The reader behind the viewer: what an id points to, and the exact bytes the
 * chain holds for it. Everything is read in the browser, straight from public
 * sources; PERM's server is never involved.
 */

// --- Ids ----------------------------------------------------------------------

export type Ref = { kind: 'inscription'; txid: string; index: number } | { kind: 'arweave'; id: string };

const INSCRIPTION_ID = /(?:^|[^0-9a-fA-F])([0-9a-fA-F]{64})i(\d{1,6})(?![0-9])/;
const TXID = /(?:^|[^0-9a-fA-F])([0-9a-fA-F]{64})(?![0-9a-fA-F])/;
const ARWEAVE_ID = /(?:^|[^A-Za-z0-9_-])([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/;

/**
 * Find an id in what the visitor pasted: a bare id, or a link from PERM,
 * ordinals.com, ordinalslite.com, mempool.space, litecoinspace.org, arweave.net
 * or another explorer. A bare transaction id means its first inscription.
 */
export function parseRef(input: string): Ref | null {
  const s = input.trim();
  if (!s || s.length > 2000) return null;
  let m = INSCRIPTION_ID.exec(s);
  if (m) return { kind: 'inscription', txid: m[1]!.toLowerCase(), index: Number(m[2]) };
  m = TXID.exec(s);
  if (m) return { kind: 'inscription', txid: m[1]!.toLowerCase(), index: 0 };
  m = ARWEAVE_ID.exec(s);
  if (m) return { kind: 'arweave', id: m[1]! };
  return null;
}

export const refId = (r: Ref) => (r.kind === 'arweave' ? r.id : `${r.txid}i${r.index}`);
/** The viewer's address for an id. Ids are hex or base64url, so encoding changes nothing; it keeps any other text out of the path. */
export const viewPath = (id: string) => `/i/${encodeURIComponent(id)}`;
export const refPath = (r: Ref) => viewPath(refId(r));

// --- Inscription envelopes ------------------------------------------------------

const OP_0 = 0x00;
const OP_PUSHDATA1 = 0x4c;
const OP_PUSHDATA2 = 0x4d;
const OP_PUSHDATA4 = 0x4e;
const OP_1NEGATE = 0x4f;
const OP_IF = 0x63;
const OP_ENDIF = 0x68;
const ANNEX = 0x50;

export interface Envelope {
  contentType?: string;
  contentEncoding?: string;
  /** Inscription whose content this one shows instead of its own. */
  delegate?: string;
  metaprotocol?: string;
  body: Uint8Array;
}

/** Script as a list of pushes (bytes) and other opcodes (numbers); null if it is malformed. */
function instructions(script: Uint8Array): (Uint8Array | number)[] | null {
  const out: (Uint8Array | number)[] = [];
  for (let i = 0; i < script.length; ) {
    const op = script[i++]!;
    let n = -1;
    if (op === OP_0) n = 0;
    else if (op <= 75) n = op;
    else if (op === OP_PUSHDATA1) n = script[i++] ?? -1;
    else if (op === OP_PUSHDATA2) {
      n = (script[i] ?? 0) | ((script[i + 1] ?? 0) << 8);
      i += 2;
    } else if (op === OP_PUSHDATA4) {
      n = ((script[i] ?? 0) | ((script[i + 1] ?? 0) << 8) | ((script[i + 2] ?? 0) << 16) | ((script[i + 3] ?? 0) << 24)) >>> 0;
      i += 4;
    }
    if (n >= 0) {
      if (i + n > script.length) return null;
      out.push(script.slice(i, i + n));
      i += n;
    } else if (op === OP_1NEGATE) out.push(Uint8Array.of(0x81));
    // OP_1 to OP_16 push a number; ord reads them as one-byte pushes.
    else if (op >= 0x51 && op <= 0x60) out.push(Uint8Array.of(op - 0x50));
    else out.push(op);
  }
  return out;
}

const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);

/** The script a taproot script-path spend runs, second to last or third with an annex, and the control block after it. */
function tapscript(witness: Uint8Array[]): { script: Uint8Array; control: Uint8Array } | null {
  let items = witness;
  if (items.length >= 2 && items[items.length - 1]![0] === ANNEX) items = items.slice(0, -1);
  return items.length >= 2 ? { script: items[items.length - 2]!, control: items[items.length - 1]! } : null;
}

/** An inscription id from the binary form ord uses for delegates and parents. */
function binaryId(b: Uint8Array): string | undefined {
  if (b.length < 32 || b.length > 36) return undefined;
  const txid = hex.encode(b.slice(0, 32).reverse());
  let index = 0;
  for (let i = b.length - 1; i >= 32; i--) index = index * 256 + b[i]!;
  return `${txid}i${index}`;
}

function parseEnvelope(items: (Uint8Array | number)[]): Envelope {
  const fields = new Map<number, Uint8Array[]>();
  let i = 0;
  let body: Uint8Array[] = [];
  for (; i < items.length; i += 2) {
    const tag = items[i];
    if (!(tag instanceof Uint8Array)) break;
    if (tag.length === 0) {
      // An empty push where a tag would be starts the body.
      body = items.slice(i + 1).filter((x): x is Uint8Array => x instanceof Uint8Array);
      break;
    }
    const value = items[i + 1];
    if (!(value instanceof Uint8Array)) break;
    const key = tag.length === 1 ? tag[0]! : -1;
    fields.set(key, [...(fields.get(key) ?? []), value]);
  }
  const first = (tag: number) => fields.get(tag)?.[0];
  const text = (tag: number) => {
    const v = first(tag);
    return v ? utf8(v) : undefined;
  };
  const delegate = first(11);
  const total = body.reduce((n, c) => n + c.length, 0);
  const joined = new Uint8Array(total);
  let at = 0;
  for (const c of body) {
    joined.set(c, at);
    at += c.length;
  }
  return {
    contentType: text(1),
    contentEncoding: text(9),
    delegate: delegate ? binaryId(delegate) : undefined,
    metaprotocol: text(7),
    body: joined,
  };
}

/** Every inscription in a transaction, in the order ord numbers them (i0, i1, …). */
export function envelopes(txBytes: Uint8Array): (Envelope & { input: number })[] {
  const tx = RawTx.decode(txBytes);
  const out: (Envelope & { input: number })[] = [];
  for (const [input, witness] of (tx.witnesses ?? []).entries()) {
    const spend = tapscript(witness);
    if (!spend) continue;
    const items = instructions(spend.script);
    if (!items) continue;
    for (let i = 0; i + 2 < items.length; i++) {
      const a = items[i];
      const b = items[i + 1];
      const c = items[i + 2];
      if (!(a instanceof Uint8Array && a.length === 0 && b === OP_IF && c instanceof Uint8Array && utf8(c) === 'ord')) continue;
      const end = items.indexOf(OP_ENDIF, i + 3);
      if (end < 0) break;
      out.push({ ...parseEnvelope(items.slice(i + 3, end)), input });
      i = end;
    }
  }
  return out;
}

/** The id of a transaction: double SHA-256 of it without witness data, reversed. */
export function txidOf(txBytes: Uint8Array): string {
  const tx = RawTx.decode(txBytes);
  const legacy = RawTx.encode({ ...tx, segwitFlag: false, witnesses: undefined });
  return hex.encode(sha256(sha256(legacy)).reverse());
}

// --- Proof ----------------------------------------------------------------------

/**
 * A transaction's id does not cover its witness, where inscriptions are. What
 * covers them is the output that was spent: a taproot output holds a key made
 * from the script. So the script is right if it leads to that key, and the
 * output is right if its own transaction hashes to the id that is spent.
 */
export function outputKey(script: Uint8Array, control: Uint8Array): Uint8Array | null {
  if (control.length < 33 || control.length > 33 + 32 * 128 || (control.length - 33) % 32) return null;
  let node: Uint8Array = tapLeafHash(script, control[0]! & 0xfe);
  for (let i = 33; i < control.length; i += 32) {
    const other = control.slice(i, i + 32);
    const [a, b] = hex.encode(node) < hex.encode(other) ? [node, other] : [other, node];
    node = schnorr.utils.taggedHash('TapBranch', a, b);
  }
  try {
    const [key, parity] = utils.taprootTweakPubkey(control.slice(1, 33), node);
    return parity === (control[0]! & 1) ? key : null;
  } catch {
    return null;
  }
}

/** Whether an input's script is the one its spent output commits to. Null when that output is not taproot. */
export function committed(txBytes: Uint8Array, input: number, spentTx: Uint8Array): boolean | null {
  const tx = RawTx.decode(txBytes);
  const from = tx.inputs[input]!;
  const out = RawTx.decode(spentTx).outputs[from.index]?.script;
  if (out?.length !== 34 || out[0] !== 0x51 || out[1] !== 0x20) return null;
  const spend = tapscript(tx.witnesses?.[input] ?? []);
  const key = spend && outputKey(spend.script, spend.control);
  return !!key && hex.encode(key) === hex.encode(out.slice(2));
}

// --- Reading ------------------------------------------------------------------

export interface Read {
  ref: Ref;
  /** Where it was found. */
  network: Chain | 'arweave';
  contentType: string;
  /** The content, decoded when the inscription was stored compressed. */
  bytes: Uint8Array;
  sha256: string;
  /** What was checked about these bytes, in one plain sentence. */
  checked: string;
  /** True when the bytes are proven to be what the chain holds, not just what a server sent. */
  proven: boolean;
  block?: { height: number; time?: number };
  /** Ordinals or Arweave explorer for this item. */
  explorer: string;
  /** Shown in place of this inscription's own (empty) content. */
  delegate?: string;
  /** Stored compressed and this browser cannot unpack it: bytes are the packed form. */
  packed?: string;
  /** Larger than the viewer loads: only the details are shown. */
  tooLarge?: { size: number; url: string };
}

export class NotFound extends Error {}

/** Largest item the viewer loads into the page. */
export const MAX_VIEW_BYTES = 100 * 1024 * 1024;

const sha256Hex = (b: Uint8Array) => hex.encode(sha256(b));

async function getText(url: string, init?: RequestInit): Promise<{ status: number; text: string }> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  return { status: res.status, text: (await res.text()).trim() };
}

async function unpack(body: Uint8Array, encoding: string): Promise<Uint8Array | null> {
  try {
    const format = encoding === 'br' ? 'brotli' : encoding;
    const stream = new Blob([body as BlobPart]).stream().pipeThrough(new DecompressionStream(format as CompressionFormat));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

interface Found {
  chain: Chain;
  bytes: Uint8Array;
  /** Null while it is not in a block. Missing: not asked yet. */
  block?: Read['block'] | null;
}

/** Litecoin from another explorer, for when the first one is behind the chain. Browsers may ask it directly, too. */
async function secondLitecoin(txid: string): Promise<Found> {
  const { status, text } = await getText(`https://api.blockcypher.com/v1/ltc/main/txs/${txid}?includeHex=true&limit=1`);
  if (status === 404) throw new NotFound('litecoin: 404');
  if (status !== 200) throw new Error(`answered ${status}`);
  const tx = JSON.parse(text) as { hex?: unknown; block_height?: number; confirmed?: string };
  if (typeof tx.hex !== 'string' || !/^([0-9a-f]{2})+$/i.test(tx.hex)) throw new Error('sent no transaction');
  const time = Date.parse(tx.confirmed ?? '');
  const block = Number.isInteger(tx.block_height) && tx.block_height! > 0 ? { height: tx.block_height!, ...(time ? { time: Math.floor(time / 1000) } : {}) } : null;
  return { chain: 'litecoin', bytes: hex.decode(tx.hex.toLowerCase()), block };
}

async function firstExplorer(chain: Chain, txid: string): Promise<Found> {
  const { status, text } = await getText(`${CHAINS[chain].api}/api/tx/${txid}/hex`);
  if (status !== 200 || !/^[0-9a-f]+$/i.test(text)) throw new NotFound(`${chain}: ${status}`);
  return { chain, bytes: hex.decode(text.toLowerCase()) };
}

/** Whether the chain commits to an input's script. Null when nobody could tell. */
async function proveInput(chain: Chain, txBytes: Uint8Array, input: number): Promise<boolean | null> {
  const { txid } = RawTx.decode(txBytes).inputs[input]!;
  const id = hex.encode(txid);
  for (const ask of [() => firstExplorer(chain, id), ...(chain === 'litecoin' ? [() => secondLitecoin(id)] : [])]) {
    try {
      const { bytes } = await ask();
      if (txidOf(bytes) === id) return committed(txBytes, input, bytes);
    } catch {
      // The next one may know it.
    }
  }
  return null;
}

/** Raw transaction from whichever chain has it. */
async function findTx(txid: string): Promise<Found> {
  const attempts = (Object.keys(CHAINS) as Chain[]).map((chain) => firstExplorer(chain, txid));
  try {
    return await Promise.any(attempts);
  } catch (err) {
    const reasons: unknown[] = (err as AggregateError).errors ?? [];
    try {
      return await secondLitecoin(txid);
    } catch (second) {
      if ([...reasons, second].every((e) => e instanceof NotFound)) throw new NotFound('not found on bitcoin or litecoin');
      throw new Error('it was not found, but not every source answered. please try again in a few minutes.');
    }
  }
}

const UNPROVEN = (chain: string) => `read from the ${chain} transaction with this id, but its content could not be checked against the chain just now. this is what the explorer sent.`;

async function readInscription(ref: Extract<Ref, { kind: 'inscription' }>, depth = 0): Promise<Read> {
  const { chain, bytes: txBytes, block: known } = await findTx(ref.txid);
  if (txidOf(txBytes) !== ref.txid) throw new Error(`${chain} sent a transaction that does not match this id`);
  const all = envelopes(txBytes);
  const env = all[ref.index];
  if (!env) {
    throw new NotFound(
      all.length ? `this transaction holds ${all.length} inscription${all.length > 1 ? 's' : ''}, not ${ref.index + 1}` : 'this transaction holds no inscription',
    );
  }
  const id = refId(ref);
  const info = CHAINS[chain];
  const proof = await proveInput(chain, txBytes, env.input);
  if (proof === false) throw new Error(`the ${chain} explorer sent content that is not what this transaction holds, so it is not shown. please try again later.`);
  let block: Read['block'] = known ?? undefined;
  if (known === undefined) {
    try {
      const status = JSON.parse((await getText(`${info.api}/api/tx/${ref.txid}/status`)).text) as {
        confirmed: boolean;
        block_height?: number;
        block_time?: number;
      };
      if (status.confirmed && status.block_height) block = { height: status.block_height, time: status.block_time };
    } catch {
      // The block is a detail.
    }
  }

  if (env.delegate && env.body.length === 0 && depth === 0) {
    const [txid, index] = env.delegate.split('i');
    const shown = await readInscription({ kind: 'inscription', txid: txid!, index: Number(index) }, 1);
    return { ...shown, ref, network: chain, block, explorer: info.inscriptionUrl(id), delegate: env.delegate, ...(proof ? {} : { proven: false, checked: UNPROVEN(info.name) }) };
  }

  let bytes = env.body;
  let packed: string | undefined;
  if (env.contentEncoding) {
    const out = await unpack(env.body, env.contentEncoding);
    if (out) bytes = out;
    else packed = env.contentEncoding;
  }
  return {
    ref,
    network: chain,
    contentType: env.contentType ?? '',
    bytes,
    sha256: sha256Hex(bytes),
    checked: !proof
      ? UNPROVEN(info.name)
      : `read from the ${info.name} transaction with this id, and checked against the output it spends: not a byte was changed.${
          // Which inputs come before it, and what they hold, is what the explorer says.
          env.input > 0 ? ' this transaction holds more, and the number of this file in it is what the explorer says.' : ''
        }`,
    proven: !!proof,
    block,
    explorer: info.inscriptionUrl(id),
    packed,
  };
}

const GATEWAYS = ['https://turbo-gateway.com', 'https://arweave.net'];

export interface ArweaveInfo {
  tags: { name: string; value: string }[];
  size?: number;
  type?: string;
  block?: { height: number; timestamp: number };
}

async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  let last: unknown;
  for (const g of GATEWAYS) {
    try {
      const res = await fetch(`${g}/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`${res.status}`);
      const json = (await res.json()) as { data?: T };
      if (json.data) return json.data;
    } catch (err) {
      last = err;
    }
  }
  throw new Error(`arweave could not be reached (${(last as Error)?.message ?? 'no answer'})`);
}

async function arweaveInfo(id: string): Promise<ArweaveInfo | null> {
  const data = await graphql<{
    transaction: { tags: { name: string; value: string }[]; data: { size: string; type: string | null }; block: { height: number; timestamp: number } | null } | null;
  }>('query($id: ID!) { transaction(id: $id) { tags { name value } data { size type } block { height timestamp } } }', { id });
  const t = data.transaction;
  if (!t) return null;
  return { tags: t.tags, size: Number(t.data.size), type: t.data.type ?? undefined, block: t.block ?? undefined };
}

/** Download with progress, refusing anything over the viewer's limit. */
async function download(url: string, onProgress?: (done: number, total: number) => void, expected?: number) {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (res.status === 404) throw new NotFound('not served yet');
  if (!res.ok || !res.body) throw new Error(`answered ${res.status}`);
  const total = Number(res.headers.get('content-length')) || expected || 0;
  if (total > MAX_VIEW_BYTES) return { tooLarge: total, type: res.headers.get('content-type') ?? '' };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let done = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    chunks.push(r.value);
    done += r.value.length;
    if (done > MAX_VIEW_BYTES) {
      await reader.cancel();
      return { tooLarge: done, type: res.headers.get('content-type') ?? '' };
    }
    onProgress?.(done, Math.max(total, done));
  }
  const bytes = new Uint8Array(done);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  return { bytes, type: res.headers.get('content-type') ?? '' };
}

async function readArweave(ref: Extract<Ref, { kind: 'arweave' }>, onProgress?: (done: number, total: number) => void): Promise<Read> {
  const info = await arweaveInfo(ref.id).catch(() => null);
  const tag = (name: string) => info?.tags.find((t) => t.name.toLowerCase() === name.toLowerCase())?.value;
  let last: unknown = null;
  for (const g of GATEWAYS) {
    try {
      const got = await download(`${g}/${ref.id}`, onProgress, info?.size);
      const contentType = tag('Content-Type') ?? info?.type ?? got.type.split(';')[0] ?? '';
      const block = info?.block ? { height: info.block.height, time: info.block.timestamp } : undefined;
      const base = { ref, network: 'arweave' as const, contentType, block, explorer: `https://viewblock.io/arweave/tx/${ref.id}` };
      if ('tooLarge' in got) {
        return { ...base, bytes: new Uint8Array(), sha256: '', checked: '', proven: false, tooLarge: { size: got.tooLarge!, url: `${g}/${ref.id}` } };
      }
      const fingerprint = sha256Hex(got.bytes);
      const stored = tag('File-SHA-256')?.toLowerCase();
      const host = new URL(g).host;
      return {
        ...base,
        bytes: got.bytes,
        sha256: fingerprint,
        proven: stored === fingerprint,
        checked:
          stored === undefined
            ? `read from ${host}. this item carries no fingerprint to compare with, so this is the copy the gateway serves.`
            : stored === fingerprint
              ? `read from ${host}, and it matches the fingerprint it was stored with.`
              : `read from ${host}, but it does not match the fingerprint it was stored with (${stored.slice(0, 12)}…).`,
      };
    } catch (err) {
      last = err;
    }
  }
  if (!info && last instanceof NotFound) throw new NotFound('not found on arweave');
  throw new Error(`arweave could not be reached (${(last as Error)?.message ?? 'no answer'}). new items can take a few minutes to appear.`);
}

export function readRef(ref: Ref, onProgress?: (done: number, total: number) => void): Promise<Read> {
  return ref.kind === 'arweave' ? readArweave(ref, onProgress) : readInscription(ref);
}

/** Arweave items stored with this fingerprint, newest first (PERM tags every upload with it). */
export async function findOnArweave(sha256Hex: string): Promise<{ id: string; time?: number }[]> {
  const data = await graphql<{ transactions: { edges: { node: { id: string; block: { timestamp: number } | null } }[] } }>(
    'query($v: [String!]!) { transactions(tags: [{ name: "File-SHA-256", values: $v }], first: 20, sort: HEIGHT_DESC) { edges { node { id block { timestamp } } } } }',
    { v: [sha256Hex.toLowerCase()] },
  );
  // Ids come from a gateway: keep only well-formed ones.
  return data.transactions.edges
    .filter((e) => /^[A-Za-z0-9_-]{43}$/.test(e.node.id))
    .map((e) => ({ id: e.node.id, time: e.node.block?.timestamp }));
}

// --- What kind of content -------------------------------------------------------

export type Kind = 'text' | 'json' | 'image' | 'svg' | 'html' | 'audio' | 'video' | 'pdf' | 'other';

const IMAGE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp']);
const AUDIO = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/ogg', 'audio/flac', 'audio/x-flac', 'audio/aac', 'audio/mp4', 'audio/webm']);
const VIDEO = new Set(['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime']);

export const baseType = (contentType: string) => contentType.split(';')[0]!.trim().toLowerCase();

function isUtf8Text(b: Uint8Array): boolean {
  if (b.length === 0) return false;
  try {
    const s = new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(0, 64 * 1024));
    // Mostly printable: tabs, newlines and visible characters.
    let odd = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 9 || (c > 13 && c < 32)) odd++;
    }
    return odd <= s.length / 100;
  } catch {
    return false;
  }
}

export function kindOf(contentType: string, bytes: Uint8Array): Kind {
  const t = baseType(contentType);
  if (t === 'image/svg+xml') return 'svg';
  if (IMAGE.has(t)) return 'image';
  if (t === 'text/html' || t === 'application/xhtml+xml') return 'html';
  if (AUDIO.has(t)) return 'audio';
  if (VIDEO.has(t)) return 'video';
  if (t === 'application/pdf') return 'pdf';
  if (t === 'application/json' || t.endsWith('+json')) return isUtf8Text(bytes) ? 'json' : 'other';
  if (t.startsWith('text/') || t === 'application/javascript' || t === 'application/xml' || t === '') {
    return isUtf8Text(bytes) ? 'text' : 'other';
  }
  return 'other';
}

const EXTENSIONS: Record<string, string> = {
  'text/plain': 'txt', 'text/markdown': 'md', 'text/html': 'html', 'text/css': 'css', 'text/csv': 'csv',
  'text/javascript': 'js', 'application/javascript': 'js', 'application/json': 'json', 'application/xml': 'xml',
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif',
  'image/bmp': 'bmp', 'image/svg+xml': 'svg', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav',
  'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/aac': 'aac', 'video/mp4': 'mp4',
  'video/webm': 'webm', 'video/quicktime': 'mov', 'application/pdf': 'pdf', 'application/zip': 'zip',
  'model/gltf-binary': 'glb', 'model/gltf+json': 'gltf', 'font/woff2': 'woff2', 'font/ttf': 'ttf',
};

/** Download name: blockchains keep no file names, so the id stands in for one. */
export function fileName(read: Read): string {
  const t = baseType(read.contentType);
  const ext = EXTENSIONS[t] ?? (kindOf(read.contentType, read.bytes) === 'text' ? 'txt' : 'bin');
  return `${refId(read.ref)}.${ext}`;
}
