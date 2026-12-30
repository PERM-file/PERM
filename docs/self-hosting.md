# Self-hosting

PERM runs as one process: a Hono server that answers `/api/*` and serves the built web app. It needs no database and keeps no state beyond in-memory rate limits.

## Run it locally the way production does

```bash
pnpm install && pnpm build && pnpm start
```

The studio and API are then on http://localhost:8787. Copy [`apps/api/.env.example`](https://github.com/PERM-file/PERM/blob/main/apps/api/.env.example) to `apps/api/.env` to change ports or fee settings.

## Docker

```bash
docker build -t perm .
```

```bash
docker run -p 8787:8787 perm
```

## Deploy on Railway

The repo deploys as a single Railway service. Railway finds the `Dockerfile` and builds it; nothing else is required.

1. In Railway, choose **New Project → Deploy from GitHub repo** and pick this repository.
2. Railway may detect the pnpm workspace and create one service per package (`@perm/api`, `@perm/web`). PERM runs as **one** service: delete `@perm/web`, then in the remaining service's **Settings** leave **Root Directory** empty, set **Builder** to **Dockerfile** (path `Dockerfile`), and clear any custom build command, start command or watch paths.
3. In the service's **Settings → Deploy**, set **Healthcheck Path** to `/api/health`.
4. In **Settings → Networking**, click **Generate Domain** (target port `8787` if asked), or add your own domain.

The server listens on the `PORT` Railway injects, on IPv6 and IPv4, and shuts down cleanly on redeploy. Optional service variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `ETH_RPC_URL` | `https://ethereum-rpc.publicnode.com` | Ethereum JSON-RPC used for gas prices |
| `DOGE_KOINU_PER_KB` | `1000000` | Dogecoin fee rate until a live source is wired in |
| `BSV_SAT_PER_KB` | `100` | BSV fee rate until a live source is wired in |
| `PUBLIC_URL` | the request's own address | Site address used in link previews, such as `https://perm.cx` |
| `TRUSTED_PROXIES` | `1` on Railway, else `0` | Proxies that add the visitor's address to `X-Forwarded-For`; used by the rate limits |
| `ARWEAVE_STORAGE` | off | Set to `on` to offer Arweave storage. Read [Arweave storage](arweave.md) first |
| `INSCRIPTIONS` | off | Set to `on` to offer Bitcoin and Litecoin inscriptions. Read [Bitcoin and Litecoin inscriptions](inscriptions.md) first |
| `POCKET` | off | Set to `on`, together with `INSCRIPTIONS`, to offer the [pocket](guides/pocket.md) for Litecoin |
| `SIDESHIFT_ACCOUNT`, `SIDESHIFT_KEY` | off | Offer to fill the pocket with SOL through SideShift. The account's id, and its secret Ed25519 key as 64 hex characters. The key only signs requests and holds no money; keep it secret. Read SideShift's terms first. PERM asks for no commission; set it to 0 on the account page too |
| `LITECOIN_API` | `https://litecoinspace.org/api` | Explorer with the mempool.space API that the server asks |
| `LITECOIN_FALLBACK` | `https://litecoin.atomicwallet.io/api/v2` | Explorer with the Blockbook API, used when the first is behind or down. `off` for none. No default when `LITECOIN_API` is set |
| `SOLANA_RPC` | `https://api.mainnet-beta.solana.com` | Solana JSON-RPC used to prepare a swap |

There is no `railway.json`: Railway has deprecated config-as-code files, so these settings live in the dashboard.

If a merge to `main` never goes live and GitHub shows *"No deployment needed - watched paths not modified"* on the commit, the service has **Watch Paths** set. Clear them in **Settings → Build**: the one image holds both the web app and the API, so every change needs a deploy.
