/**
 * Host half of @local/dsh-aether.
 *
 * Supervises one Aether process (a userspace Cloudflare WARP client speaking
 * MASQUE or WireGuard) and wires its local proxies into the Harness:
 *
 * - the process is spawned from the configured binary with the configured
 *   flags, its output kept in a bounded in-memory log, and the settings card
 *   drives it through the same-origin `/aether/api` route;
 * - while it runs, outbound `globalThis.fetch` calls can be routed through its
 *   HTTP CONNECT proxy (the wrapper passes `dispatcher` to the previous fetch,
 *   so it composes with other fetch wrappers), and shell commands inherit
 *   `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` from this process.
 *
 * Nothing here installs a TUN device or needs root: Aether is a userspace
 * proxy, so only the traffic that goes through the proxy is tunneled.
 */

import z from '@deepseek-ai/schemastery'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import http from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Plugin configuration. Every field is volatile so the Settings page edits it live. */
export const Config = z.object({
  /** Aether executable; empty uses `<DSH home>/aether/aether`. */
  binaryPath: z.string().default('').volatile(),
  /** Working directory holding the identity files; empty uses `<DSH home>/aether`. */
  dataDir: z.string().default('').volatile(),
  /** Local SOCKS5 listener port. */
  socksPort: z.number().default(1819).volatile(),
  /** Local HTTP CONNECT listener port, used by the DSH and shell proxies. */
  httpPort: z.number().default(1820).volatile(),
  /** MASQUE carrier: `h2` (TCP 443) or `h3` (QUIC). */
  transport: z.string().default('h2').volatile(),
  /** Tunnel protocol: `masque`, `wg`, `gool`, or `mim`. */
  protocol: z.string().default('masque').volatile(),
  /** Endpoint scan mode: `turbo`, `balanced`, `thorough`, `verified`, or `ironclad`. */
  scanMode: z.string().default('balanced').volatile(),
  /** Address family: `4`, `6`, or `dual`. */
  ipMode: z.string().default('4').volatile(),
  /** Obfuscation profile passed to `--noize`; empty keeps Aether's default. */
  noize: z.string().default('').volatile(),
  /** Extra command-line arguments, split on whitespace. */
  extraArgs: z.string().default('').volatile(),
  /** Route this process's outbound fetch calls through the tunnel. */
  proxyDsh: z.boolean().default(true).volatile(),
  /** Give shell commands the tunnel as their proxy environment. */
  proxyShell: z.boolean().default(true).volatile(),
  /** Serve the upstream shim local apps point their upstream URL at. */
  upstreamShim: z.boolean().default(false).volatile(),
  /** Start the tunnel when the plugin loads. */
  autostart: z.boolean().default(false).volatile(),
})

/** Route the settings card uses. */
const API_PATH = '/aether/api'

/** Port the upstream shim listens on. */
export const SHIM_PORT = 8790

/** Upstream the shim forwards to by default. */
export const SHIM_TARGET = 'https://opencode.ai/inference/openai/v1'

/** Hop-by-hop headers the shim never forwards. */
const SHIM_DROP_HEADERS = new Set(['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'te', 'trailer'])

/** Lines kept in memory for the card's log view. */
const LOG_LIMIT = 400

/** Environment keys the shell proxy owns while it is installed. */
const SHELL_KEYS = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']

/** Protocols Aether knows, as the flag each one takes. */
const PROTOCOL_FLAGS = { masque: '--masque', wg: '--wg', gool: '--gool', mim: '--mim' }

/** Scan modes Aether accepts. */
const SCAN_MODES = ['turbo', 'balanced', 'thorough', 'verified', 'ironclad']

/**
 * Read one config field, whether it is a live volatile reference or a plain value.
 * @param config - the validated plugin config.
 * @param field - the field name.
 * @param fallback - value used when the field is absent.
 * @returns the current value.
 */
function read(config, field, fallback) {
  const value = config?.[field]
  if (value && typeof value.get === 'function') {
    const current = value.get()
    return current === undefined ? fallback : current
  }
  return value === undefined ? fallback : value
}

/**
 * The Harness home this plugin stores its files under.
 * @returns the absolute home path.
 */
function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/**
 * Resolve a configured path or its default under the Harness home.
 * @param config - the plugin config.
 * @param field - the field name.
 * @param fallback - default relative path.
 * @returns the absolute path.
 */
function pathOf(config, field, fallback) {
  const value = String(read(config, field, '') ?? '').trim()
  return value || join(dshHome(), fallback)
}

/**
 * Read a port field.
 * @param config - the plugin config.
 * @param field - the field name.
 * @param fallback - default port.
 * @returns the port number.
 */
function portOf(config, field, fallback) {
  const value = Number(read(config, field, fallback))
  return Number.isInteger(value) && value > 0 && value < 65536 ? value : fallback
}

/**
 * Build the Aether command line for the current configuration.
 * Transport flags are only passed for MASQUE carriers, where they mean something.
 * @param config - the plugin config.
 * @returns the argument list, without the executable.
 */
export function buildArgs(config) {
  const args = []
  const protocol = String(read(config, 'protocol', 'masque'))
  args.push(PROTOCOL_FLAGS[protocol] ?? '--masque')
  if (protocol === 'masque' || protocol === 'mim') {
    args.push(String(read(config, 'transport', 'h2')) === 'h3' ? '--h3' : '--h2')
  }
  const ipMode = String(read(config, 'ipMode', '4'))
  args.push(ipMode === '6' ? '-6' : ipMode === 'dual' ? '--dual' : '-4')
  const scan = String(read(config, 'scanMode', 'balanced'))
  if (SCAN_MODES.includes(scan)) args.push(`--${scan}`)
  const noize = String(read(config, 'noize', '') ?? '').trim()
  if (noize) args.push('--noize', noize)
  args.push('--bind', `127.0.0.1:${portOf(config, 'socksPort', 1819)}`)
  args.push('--http-proxy', `127.0.0.1:${portOf(config, 'httpPort', 1820)}`)
  const extra = String(read(config, 'extraArgs', '') ?? '').trim()
  if (extra) args.push(...extra.split(/\s+/))
  return args
}

/**
 * Append a process output chunk to the bounded log.
 * @param state - the runtime state.
 * @param chunk - stdout or stderr bytes.
 */
function pushLog(state, chunk) {
  for (const line of String(chunk).split(/\r?\n/)) {
    if (line.trim() === '') continue
    state.logs.push({ time: Date.now(), line: line.slice(0, 2000) })
  }
  if (state.logs.length > LOG_LIMIT) state.logs.splice(0, state.logs.length - LOG_LIMIT)
}

/**
 * Read a request body with a bound.
 * @param req - the Node request.
 * @param limit - maximum bytes.
 * @returns the UTF-8 body.
 */
function readBody(req, limit = 65536) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/**
 * Whether a request URL names this machine, so it must never enter the tunnel.
 * @param input - fetch input.
 * @returns true for loopback and wildcard targets.
 */
function isLocalRequest(input) {
  try {
    const url = typeof input === 'string'
      ? new URL(input)
      : input instanceof URL
        ? input
        : input instanceof Request
          ? new URL(input.url)
          : undefined
    if (!url) return false
    const host = url.hostname.toLowerCase()
    return host === 'localhost' || host.endsWith('.localhost')
      || host === '127.0.0.1' || host.startsWith('127.')
      || host === '[::1]' || host === '::1' || host === '0.0.0.0' || host === '::'
  } catch {
    return false
  }
}

/**
 * Start the upstream shim: a local HTTP forwarder for apps that cannot be told
 * to use a proxy themselves. Point such an app's upstream URL at the shim, and
 * the shim dials the real upstream through the tunnel's HTTP proxy.
 * @param options - listen port, upstream target, and the HTTP proxy to dial through.
 * @returns the listening handle; close() stops the listener and its proxy agent.
 */
export async function startUpstreamShim(options) {
  const port = Number(options?.port ?? SHIM_PORT)
  const target = String(options?.target ?? SHIM_TARGET).replace(/\/+$/, '')
  const proxy = options?.proxy
  const undici = await import('undici')
  const agent = proxy ? new undici.ProxyAgent(proxy) : undefined
  const server = http.createServer(async (req, res) => {
    try {
      const headers = {}
      for (const [name, value] of Object.entries(req.headers)) {
        if (value === undefined || SHIM_DROP_HEADERS.has(name.toLowerCase())) continue
        headers[name] = Array.isArray(value) ? value.join(', ') : value
      }
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      const upstream = await undici.fetch(target + (req.url || '/'), {
        method: req.method,
        headers,
        ...body.length > 0 ? { body } : {},
        redirect: 'manual',
        signal: AbortSignal.timeout(600_000),
        ...agent === undefined ? {} : { dispatcher: agent },
      })
      const out = {}
      upstream.headers.forEach((value, name) => {
        if (['content-encoding', 'content-length', 'transfer-encoding'].includes(name)) return
        out[name] = value
      })
      res.writeHead(upstream.status, out)
      if (upstream.body) {
        for await (const chunk of upstream.body) {
          if (!res.write(chunk)) await new Promise(resolve => res.once('drain', resolve))
        }
      }
      res.end()
    } catch (error) {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(`upstream shim error: ${error?.message ?? error}`)
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise(resolve => server.close(() => resolve()))
      try {
        await agent?.close()
      } catch {
        /* a closed agent is harmless */
      }
    },
  }
}

/**
 * Mount the supervised tunnel, its proxy wiring, and the settings API.
 * @param ctx - the plugin context.
 * @param config - the validated plugin config.
 */
export function apply(ctx, config) {
  const state = { child: null, args: [], logs: [], startedAt: 0, exit: null }
  /** Disposer of the fetch override, when installed. */
  let dshProxy = null
  /** Disposer of the shell environment override, when installed. */
  let shellProxy = null
  /** Running upstream shim handle, when serving. */
  let shim = null

  /** Release the fetch and shell overrides. */
  const releaseProxies = () => {
    if (dshProxy) {
      const dispose = dshProxy
      dshProxy = null
      dispose()
    }
    if (shellProxy) {
      const dispose = shellProxy
      shellProxy = null
      dispose()
    }
  }

  /** Serve the upstream shim on its port through the tunnel's HTTP proxy. */
  const startShim = async () => {
    if (shim) return
    const port = portOf(config, 'httpPort', 1820)
    try {
      shim = await startUpstreamShim({ port: SHIM_PORT, target: SHIM_TARGET, proxy: `http://127.0.0.1:${port}` })
      pushLog(state, `upstream shim listening on ${shim.url}`)
    } catch (error) {
      pushLog(state, `upstream shim unavailable: ${error?.message ?? error}`)
    }
  }

  /** Stop the upstream shim. */
  const stopShim = async () => {
    if (!shim) return
    const running = shim
    shim = null
    try {
      await running.close()
    } catch {
      /* closing a closed shim is harmless */
    }
  }

  /** Route outbound fetch calls through the tunnel's HTTP proxy. */
  const installDshProxy = async () => {
    if (dshProxy) return
    const port = portOf(config, 'httpPort', 1820)
    try {
      const undici = await import('undici')
      const agent = new undici.ProxyAgent(`http://127.0.0.1:${port}`)
      const original = globalThis.fetch
      const wrapped = (input, init) => isLocalRequest(input)
        ? original(input, init)
        : original(input, { ...init, dispatcher: agent })
      globalThis.fetch = wrapped
      dshProxy = () => {
        if (globalThis.fetch === wrapped) globalThis.fetch = original
        try {
          void agent.close()
        } catch {
          /* a closed agent is harmless */
        }
      }
    } catch (error) {
      pushLog(state, `DSH proxy unavailable: ${error?.message ?? error}`)
    }
  }

  /** Give shell commands the tunnel as their proxy environment. */
  const installShellProxy = () => {
    if (shellProxy) return
    const port = portOf(config, 'httpPort', 1820)
    const saved = {}
    for (const key of SHELL_KEYS) saved[key] = process.env[key]
    const url = `http://127.0.0.1:${port}`
    for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) process.env[key] = url
    process.env.NO_PROXY = 'localhost,127.0.0.1,::1'
    process.env.no_proxy = 'localhost,127.0.0.1,::1'
    shellProxy = () => {
      for (const key of SHELL_KEYS) {
        if (saved[key] === undefined) delete process.env[key]
        else process.env[key] = saved[key]
      }
    }
  }

  /** Current tunnel and proxy facts for the card. */
  const status = () => ({
    ok: true,
    running: state.child !== null,
    pid: state.child?.pid ?? null,
    startedAt: state.startedAt || null,
    args: state.args,
    exit: state.exit,
    proxy: {
      http: `http://127.0.0.1:${portOf(config, 'httpPort', 1820)}`,
      socks: `socks5h://127.0.0.1:${portOf(config, 'socksPort', 1819)}`,
    },
    dshProxied: dshProxy !== null,
    shellProxied: shellProxy !== null,
    shimRunning: shim !== null,
    shimUrl: `http://127.0.0.1:${SHIM_PORT}`,
    logs: state.logs.slice(-120),
  })

  /** Start the tunnel and its proxy wiring. */
  const start = async () => {
    if (state.child) return status()
    const binary = pathOf(config, 'binaryPath', join('aether', 'aether'))
    if (!existsSync(binary)) throw new Error(`aether binary not found at ${binary}`)
    const dataDir = pathOf(config, 'dataDir', 'aether')
    mkdirSync(dataDir, { recursive: true })
    const args = buildArgs(config)
    const child = spawn(binary, args, { cwd: dataDir, stdio: ['ignore', 'pipe', 'pipe'], env: process.env })
    state.child = child
    state.args = [binary, ...args]
    state.exit = null
    state.startedAt = Date.now()
    pushLog(state, `spawned ${binary} ${args.join(' ')}`)
    child.stdout.on('data', chunk => pushLog(state, chunk))
    child.stderr.on('data', chunk => pushLog(state, chunk))
    child.on('error', error => pushLog(state, `spawn error: ${error.message}`))
    child.on('exit', (code, signal) => {
      pushLog(state, `aether exited (code=${code} signal=${signal})`)
      state.child = null
      state.exit = { code, signal, at: Date.now() }
      releaseProxies()
    })
    if (read(config, 'proxyDsh', true)) await installDshProxy()
    if (read(config, 'proxyShell', true)) installShellProxy()
    if (read(config, 'upstreamShim', false)) await startShim()
    return status()
  }

  /** Stop the tunnel and release its proxy wiring. */
  const stop = () => {
    releaseProxies()
    void stopShim()
    const child = state.child
    if (!child) return status()
    try {
      child.kill('SIGTERM')
    } catch {
      /* already gone */
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        /* already gone */
      }
    }, 5000)
    timer.unref?.()
    return status()
  }

  /** Stop, wait for the process to go, and start again. */
  const restart = async () => {
    stop()
    for (let attempt = 0; attempt < 25 && state.child !== null; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    return start()
  }

  /** Serve the card's status, log, and control actions. */
  const handleApi = async (req, res) => {
    const send = (code, payload) => {
      if (res.writableEnded) return
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(payload))
    }
    try {
      if (req.method === 'GET') {
        send(200, status())
        return
      }
      if (req.method !== 'POST') {
        send(405, { ok: false, error: 'method not allowed' })
        return
      }
      const origin = req.headers.origin
      const host = req.headers.host
      if (origin !== undefined && host !== undefined) {
        let originHost
        try {
          originHost = new URL(origin).host
        } catch {
          originHost = undefined
        }
        if (originHost !== host) {
          send(403, { ok: false, error: 'origin not allowed' })
          return
        }
      }
      let data
      try {
        data = JSON.parse(await readBody(req))
      } catch {
        send(400, { ok: false, error: 'invalid JSON body' })
        return
      }
      if (data?.action === 'start') await start()
      else if (data?.action === 'stop') stop()
      else if (data?.action === 'restart') await restart()
      else if (data?.action === 'shim-start') await startShim()
      else if (data?.action === 'shim-stop') await stopShim()
      else {
        send(400, { ok: false, error: 'unknown action' })
        return
      }
      send(200, status())
    } catch (error) {
      send(500, { ok: false, error: String(error?.message ?? error) })
    }
  }

  ctx.effect(() => () => {
    releaseProxies()
    void stopShim()
    const child = state.child
    state.child = null
    if (child) {
      try {
        child.kill('SIGKILL')
      } catch {
        /* already gone */
      }
    }
  }, 'aether: tunnel lifecycle')

  ctx.inject(['webServer'], (child) => {
    child.effect(() => child.webServer.register({
      kind: 'exact',
      path: API_PATH,
      handler: (req, res) => { void handleApi(req, res) },
    }), 'aether: settings API route')
  })

  if (read(config, 'autostart', false)) {
    void start().catch(error => pushLog(state, `autostart failed: ${error?.message ?? error}`))
  }
}
