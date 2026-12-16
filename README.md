# dsh-aethon

An [Aether](https://github.com/CluvexStudio/Aether) tunnel for **DeepSeek Harness** (DSH), packaged as a local DSH bundle with a settings card in the Plugins page.

Aether is a userspace Cloudflare WARP client written in Rust: it speaks **MASQUE over HTTP/3 or HTTP/2**, plain **WireGuard**, and several nested modes, and exposes a local **SOCKS5** proxy plus an optional **HTTP CONNECT** proxy. It needs no root and no TUN device, which is exactly what makes it usable from inside the DSH sandbox.

This plugin supervises that process and wires its proxies into the Harness:

- **DSH requests** go through the tunnel while it runs (the plugin passes `dispatcher` to the previous `fetch`, so it composes with other fetch wrappers instead of replacing them).
- **Shell commands** spawned by the Harness inherit `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` (with `NO_PROXY` for local addresses).
- **Upstream shim** (optional): a local forwarder on `http://127.0.0.1:8790` for apps that cannot be told to use a proxy. Point such an app's upstream URL at the shim and its requests leave through the tunnel.
- **The settings card** shows the process status, the local proxy addresses and the recent log, and provides start / stop / restart controls.

## Verified on a filtered network

Measured from a network where YouTube and Telegram are blocked:

| Target | Direct | Through Aether |
|---|---|---|
| `https://www.youtube.com` | fails | **200** |
| `https://web.telegram.org` | fails | **200** |
| Cloudflare trace | — | exit `IR via FRA`, `warp=on` |

The MASQUE carrier that got through was **HTTP/2 over TCP 443** (`--h2`); the HTTP/3 scan found no usable gateway on that network. That is why the default carrier is `h2`.

## Requirements

- DeepSeek Harness `0.2.2-rc.5` with the `web` profile.
- The `aether` executable for your platform (Linux arm64, x86_64, macOS, Windows, or Android/Termux builds exist). Empty `binaryPath` means `<DSH home>/aether/aether`.

## Getting the Aether binary

Download the archive matching your platform from the [Aether releases](https://github.com/CluvexStudio/Aether/releases/latest), verify its `.sha256`, and extract `aether` into `<DSH home>/aether/` (or anywhere and set **Aether binary** to its path):

```sh
mkdir -p "$DSH_HOME/aether"
curl -L -o /tmp/aether.tar.gz https://github.com/CluvexStudio/Aether/releases/download/v2.5.0/aether-linux-arm64.tar.gz
curl -L -o /tmp/aether.tar.gz.sha256 https://github.com/CluvexStudio/Aether/releases/download/v2.5.0/aether-linux-arm64.tar.gz.sha256
sha256sum -c /tmp/aether.tar.gz.sha256  # from /tmp, adjust the file name if needed
tar -xzf /tmp/aether.tar.gz -C "$DSH_HOME/aether" aether
chmod +x "$DSH_HOME/aether/aether"
```

## Install the bundle

From the DSH profile directory (`$DSH_HOME/profiles/web`):

1. Add the package to `package.json` dependencies:
   ```json
   "@local/dsh-aether": "file:/absolute/path/to/this/repo"
   ```
2. Add it to `dsh.profile.bundles`:
   ```json
   "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@local/dsh-aether"]
   ```
3. Install:
   ```sh
   pnpm install
   ```
4. Restart DSH (the client card is served from the installed package).

With the `plugin_manager` tool available, `install_bundle` with the directory spec does steps 1–3 for you.

## Usage

1. Open **Plugins → Aether tunnel** and open the row's page.
2. Keep **MASQUE carrier** at `HTTP/2 (TCP 443)` on networks that drop QUIC.
3. Press **Start** and watch the log until it prints `socks5 server listening` and `http proxy listening`.
4. Test from a shell:
   ```sh
   curl https://www.cloudflare.com/cdn-cgi/trace
   ```
   `warp=on` and a Cloudflare colo mean the tunnel carries the traffic.
5. Press **Stop** to release the tunnel and the proxy wiring.

The first scan can take a minute or two; Aether retries by itself when a scan finds no gateway.

## Settings

| Field | Default | Meaning |
|---|---|---|
| MASQUE carrier | `h2` | `h2` = HTTP/2 over TCP 443, `h3` = HTTP/3 over QUIC |
| Protocol | `masque` | `masque`, `wg`, `gool`, `mim` |
| Scan mode | `balanced` | `turbo`, `balanced`, `thorough`, `verified`, `ironclad` |
| Address family | `4` | IPv4, IPv6 or dual |
| Obfuscation profile | empty | `--noize` value; empty keeps the protocol default |
| Extra arguments | empty | Appended to the command line, split on whitespace |
| SOCKS port | `1819` | Local SOCKS5 listener |
| HTTP proxy port | `1820` | Local HTTP CONNECT listener |
| Route DSH requests | on | Install the fetch override while running |
| Shell proxy environment | on | Export proxy variables while running |
| upstream-shim | off | Serve the forwarder on `http://127.0.0.1:8790` |
| Start when the plugin loads | off | Autostart after an app restart |

## Host API

The same-origin route `/aether/api` (registered on the Web carrier) is the control surface the card uses:

| Request | Result |
|---|---|
| `GET` | `{ ok, running, pid, startedAt, args, exit, proxy, dshProxied, shellProxied, logs }` |
| `POST {"action":"start"}` | Spawn the process and install the proxy wiring |
| `POST {"action":"stop"}` | Release the wiring and terminate the process |
| `POST {"action":"restart"}` | Stop, wait for exit, start again |
| `POST {"action":"shim-start"}` | Serve the upstream shim on port 8790 |
| `POST {"action":"shim-stop"}` | Stop the upstream shim |

```sh
curl -X POST -H 'content-type: application/json' -d '{"action":"start"}' http://127.0.0.1:3080/aether/api
```

## Upstream shim

Some local apps (an OpenAI-compatible proxy, for example) have no proxy setting of their own, so their outbound requests cannot be pointed at the tunnel. Turn **upstream-shim** on and the plugin serves a small forwarder on `http://127.0.0.1:8790`:

- it forwards every request to `https://opencode.ai/inference/openai/v1` (the default upstream) through the tunnel's HTTP proxy, streaming the response back;
- set the local app's *upstream URL* to `http://127.0.0.1:8790`; its own headers, identity, and request bodies are forwarded untouched;
- the shim starts and stops with the toggle (and with the tunnel), and only listens on loopback.

This is how a local proxy can benefit from the tunnel's exit address without changing its configuration file.

## How it works

- The Host half spawns `aether` with the flags built from the configuration, in the data directory (identity files live there), and keeps a bounded in-memory log.
- While the process runs, it wraps `globalThis.fetch`: the wrapper calls the *previous* fetch with `dispatcher: new ProxyAgent(httpProxy)`, so any other fetch wrapper keeps working, and local (`localhost`, `127.*`, `::1`) requests bypass the tunnel.
- Shell proxy variables are set on the Harness process and restored on stop, so spawned shells see them and nothing else in the environment changes.
- The client half registers a card into the Plugins page's `plugins.row.config` slot for the row key `@local/dsh-aether#aether`.

## Limits

- Only traffic that goes through the proxy is tunneled; no TUN device or system route is installed.
- The proxy environment reaches shell commands that honor `HTTP_PROXY`; tools with their own proxy settings are unaffected.
- The identity is created on first run; deleting the data directory makes Aether register a new WARP device.
- Aether's own reconnect logic keeps the tunnel alive, but the plugin does not restart a crashed process automatically.
- The relay/proxy is plain HTTP CONNECT to `127.0.0.1`; nothing authenticates callers, so do not expose the ports beyond loopback.

## Layout

```
index.js                 Host half: process supervision, proxy wiring, /aether/api
client.js                Browser half: the settings card
cordis.patch.yml         Bundle patch inserting the `aether` row
package.json             Bundle manifest (dsh.bundle + dsh.client)
locale/en.json, fa.json  Plugin metadata strings
docs/DETAIL.md           Detail document shown on the plugin page
icon.svg                 Plugin icon
```

---

## راهنمای فارسی

### این پلاگین چیست
یک تونل [Aether](https://github.com/CluvexStudio/Aether) (کلاینت userspace کلادفلر WARP با MASQUE/WireGuard) را داخل DSH مدیریت می‌کند و پروکسی محلی آن را به درخواست‌های DSH و دستورات شل وصل می‌کند؛ بدون نیاز به root یا VPN سیستمی.

### نصب
1. باینری `aether` مخصوص پلتفرم‌تان را از صفحه‌ی Releases پروژه Aether دانلود و در `<DSH home>/aether/aether` بگذارید.
2. در پروفایل `web`، پکیج را به `package.json` اضافه کنید و نامش را در `dsh.profile.bundles` بگذارید، بعد `pnpm install`.
3. DSH را ری‌استارت کنید.

### استفاده
- Plugins → Aether tunnel → صفحه‌ی ردیف
- حامل را روی **HTTP/2 (TCP 443)** بگذارید اگر شبکه QUIC را می‌اندازد
- **Start** را بزنید و لاگ را ببینید تا `socks5 server listening` و `http proxy listening` بیاید
- تست: `curl https://www.cloudflare.com/cdn-cgi/trace` باید `warp=on` نشان دهد
- **Stop** برای توقف و آزادسازی پروکسی‌ها

### تنظیمات مهم
- **Route DSH requests**: درخواست‌های خود DSH از تونل رد شوند (هاست‌های محلی همیشه مستقیم می‌روند)
- **upstream-shim**: یک فورواردر محلی روی `http://127.0.0.1:8790` برای برنامه‌های محلی که خودشان تنظیم پروکسی ندارند؛ آدرس upstream آن برنامه را روی این بگذارید تا ترافیکش از تونل برود.
- **Shell proxy environment**: متغیرهای پروکسی به دستورات شل تزریق شوند
- **Start when the plugin loads**: شروع خودکار بعد از باز شدن برنامه (پیش‌فرض خاموش)
- **Extra arguments**: آرگومان‌های اضافه‌ی Aether مثل `--exit-loc DE` یا `--upstream socks5://...`

### محدودیت‌ها
- فقط ترافیکی که از پروکسی رد شود تونل می‌شود؛ TUN یا route سیستمی نصب نمی‌شود.
- پورت‌ها فقط روی loopback باز می‌شوند؛ آن‌ها را به بیرون expose نکنید.
- هویت WARP در اولین اجرا ساخته می‌شود و در پوشه‌ی داده می‌ماند.
