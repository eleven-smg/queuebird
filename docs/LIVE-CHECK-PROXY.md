# Brand proxy live check — guard VERIFIED (2026-12-20)

Feature: **per-brand proxy** (Stage 12) — an optional proxy record on each
profile (`{type, host, port}`), a browser-proxy check before every live
action, and a launcher that prints one Chrome command per brand. Chrome
cannot proxy per tab, so the model is **one Chrome instance per brand**, each
with its own `--user-data-dir` and `--proxy-server`; the extension cannot
change that proxy per account, so the honest enforcement is the mismatch
guard (`core/proxy.js`), not a setting.

## Verdict

| Part | Result | Evidence |
| --- | --- | --- |
| Proxy field on a profile (save, render, refuse bad input) | **VERIFIED** in the built dashboard | Real clicks below |
| Live-action guard (`proxy-unverified` / `proxy-mismatch`) | **VERIFIED — Post Now and harvest were refused on real X** while a proxy was configured and the browser proxy could not be proven | Dashboard notes quoted below |
| Buttons honour the guard | **VERIFIED** — Publish live / Schedule all stay disabled with the proxy note | Button state read in the same run |
| Allow path (no proxy configured) | **VERIFIED — one real post published** through Post Now | Note `1 of 1 posted.`, audit seq 31/32 |
| Guard against a *provably matching* `--proxy-server` instance (allow) | **LIVE PENDING** | Needs a second Chrome launched with a real proxy; the pure comparison is unit-tested (`tests/proxy.test.js`) |
| Brand launcher | **VERIFIED locally** | Command printed below |
| Unit tests | **PASS** | 20 new tests inside `npm run verify` = 838 tests, 0 failures |

## The run (harness Chrome, unpacked `extension/`, profile `@winniegoonx`)

Driven only through the dashboard's own controls.

1. **Permission live:** `chrome.proxy` was available to the dashboard; the
   Accounts card shows the new **Proxy** and **Browser proxy** rows. This
   harness Chrome reports its browser proxy mode as **`system`** (the machine
   has a system-level proxy; Queuebird never launched it with
   `--proxy-server`).
2. **Save + refuse bad input.** Proxy = HTTP, host `proxy.example.com`,
   port 8080 → *"Saved @winniegoonx. Proxy: http proxy.example.com:8080."*
   (bad host `bad host` → *"Not saved: the proxy needs a host (hostname or
   IP, no scheme, no credentials) and a port from 1 to 65535."*). Proxy row
   rendered `http proxy.example.com:8080`; browser row `system`.
3. **Guard refuses live actions.** With that proxy configured and the
   confirmed handle typed:
   - **Post now** (count 1, confirmation ticked) → refused before touching X:
     *"The browser's proxy could not be proven for this profile. Set the
     brand's Chrome proxy with --proxy-server and reload the dashboard."*
     (`proxy-unverified`: browser mode `system` cannot prove which exit it
     uses.)
   - **Harvest open X tab** → refused with the same note.
   - Publish live / Schedule all stayed disabled.
4. **Allow path.** Proxy set back to *Direct* → *"Saved @winniegoonx.
   Proxy: direct."* → **Post now** ran for real: note progression ended
   **`1 of 1 posted.`**; audit `post-now-item {index: 1, statusId:
   2129691368406524297}` then `Post Now finished` (the published post is the
   weighted-pool caption plus that Library post's link, same pipeline as the
   2026-12-18 Post Now check). This proves the guard does not over-block.

## Why the refusal here says "could not be proven", not "mismatch"

The harness Chrome was launched without `--proxy-server`, and this Windows
machine reports a system proxy, so the browser's effective mode is `system` —
Queuebird cannot read which exit that uses, and refuses honestly rather than
guessing. The exact-match case (browser launched with the same
`--proxy-server`, mode `fixed_servers`, rule equal to the profile) is covered
by unit tests; live-verify it with:

```
node scripts/brand-launcher.js --name "Test" --proxy http=<host>:<port> --dir "C:\qb-brands\test"
```

then in that window install the extension, set the same proxy on the profile,
and confirm live actions are **allowed** (`Proxy: http host:port` / browser
row showing the same `http host:port`).

## Brand launcher (local)

```
$ node scripts/brand-launcher.js --name "Acme Co" --proxy http=proxy.example.com:8080 --dir "C:\qb-brands\acme"
"chrome" --user-data-dir="C:\qb-brands\acme" --proxy-server="http://proxy.example.com:8080"
```

`--write` also saves a double-clickable `Brand-<name>.cmd`. No proxy
credentials are supported or stored anywhere.

## Install-note change

The manifest now also requests the `proxy` permission
(`tests/extension-manifest.test.js` allow-list updated with the reason). The
Chrome install prompt gains a proxy-settings warning; this is the cost of
being able to *verify* the exit instead of trusting a label.

## Not verified / limits

- A live run inside a truly `--proxy-server`-launched Chrome (allow path with
  a real fixed rule) — pending a second brand instance with a real proxy.
- SOCKS5 the same (type accepted everywhere; comparison identical).
- Proxy credentials: deliberately unsupported — nothing stores them.
