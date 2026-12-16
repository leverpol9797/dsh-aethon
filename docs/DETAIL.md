# Aether tunnel

A supervised [Aether](https://github.com/CluvexStudio/Aether) tunnel with local proxies for DSH and the shell, configured from **Plugins → Aether tunnel**.

## What it does

- Runs one Aether process with the chosen protocol, carrier, scan mode, address family, and obfuscation profile.
- While it runs, outbound DSH requests can go through its HTTP CONNECT proxy, and shell commands can inherit the same proxy environment.
- The optional **upstream-shim** serves a small forwarder on `http://127.0.0.1:8790` for local apps that cannot be configured with a proxy: set the app's upstream URL to the shim and its requests leave through the tunnel.
- Shows the process status, the proxy addresses, and the recent log lines in the settings card, with start, stop, and restart controls.

## Using it

1. Put the `aether` binary at `<DSH home>/aether/aether` (or set its path under **Advanced**).
2. Open the row's page, keep the default carrier `HTTP/2` on networks that block QUIC, and press **Start**.
3. Watch the log until it reports the SOCKS5 and HTTP proxies listening.
4. Test the tunnel from a shell:
   ```sh
   curl -x http://127.0.0.1:1820 https://www.cloudflare.com/cdn-cgi/trace
   ```
   The reply should show `warp=on` and a Cloudflare colo.
5. Press **Stop** to release the tunnel and the proxy wiring.

## Limits

- Only traffic routed through the proxy is tunneled; the plugin does not install a TUN device or a system route.
- The identity is created on first run and kept in the data directory; deleting it makes Aether register again.
- The first scan can take a minute or more; a scan that finds no gateway keeps retrying by itself.
