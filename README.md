# 🧶 Satpam Sweater — my personal GitHub agent on a Fly.io Sprite

Built during **Fly.io Hack-mas 2026** (December 26, 2026 – January 1, 2027) by bangzo.

Satpam Sweater ("sweater security guard") is a personal agent that lives on a
[Fly.io Sprite](https://fly.io/hackmas/) and guards my GitHub life: my freshest
repositories, open issues assigned to me, and notifications waiting for me —
served as one gloriously tacky ugly-sweater web page.

## How it meets the Hack-mas rules

- **Runs on a Sprite** — a persistent, hardware-isolated Linux computer on Fly.io.
  The agent is a zero-dependency Node.js server (`server.js`) listening on port 8080,
  which the Sprite exposes as its public URL.
- **Uses a Sprites connector** — the GitHub connector. The agent discovers it at
  runtime through the Sprites gateway list endpoint and calls the GitHub API through
  the connector's `gateway_base_url`. No `Authorization` header, no token inside the
  Sprite: Fly.io stores the credential in the organization and the gateway attaches
  it. Code the agent runs can never read or leak the key.

## How it works

1. `GET /api/connector` — discovers which GitHub connector this Sprite may use
   (`http://sprite.internal/v1/gateway/list` on Sprites 2,
   `https://api.sprites.dev/v1/gateway/list` on Sprites 1).
2. `GET /api/digest` — calls GitHub through the connector gateway:
   `/user`, `/user/repos?sort=updated`, `/issues?filter=assigned&state=open`,
   `/notifications`, and returns one personal digest as JSON.
3. `GET /` — the ugly-sweater UI. Press the big green button, get your digest.
4. If no connector is granted yet, the agent says so honestly instead of faking data.

## Run it on a Sprite

```bash
fly sprites create satpam-sweater --skip-console
# copy server.js + public/ into the Sprite, then inside the Sprite:
node server.js   # listens on :8080, the Sprite's public HTTP port
```

Then in the Fly.io dashboard: Organization → Connectors → Add connection → GitHub
(OAuth), and grant access to the `satpam-sweater` Sprite. Open the Sprite URL and
ask Satpam for your digest.

## Why

I hunt bounties and garapan across dozens of repos. I wanted one small guard who
never sleeps, never holds my token, and dresses worse than me. Satpam Sweater is
that guard. 🎄
