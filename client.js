/**
 * Browser half of @local/dsh-aether.
 *
 * Registers the settings card for this bundle's Host row into the Plugins
 * page's `plugins.row.config` slot, under the row key
 * `<package name>#<row id>`. The card edits the tunnel configuration through
 * the Host-owned form and drives the supervised process through the Host's
 * same-origin `/aether/api` route, showing its status and recent log lines.
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-aether',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    /** Locale namespace of this card. */
    const NS = 'aether'
    /** Row key the Plugins page looks up: bundle package name plus row id. */
    const ROW_KEY = '@local/dsh-aether#aether'
    /** Same-origin route the Host half registers. */
    const API = '/aether/api'

    const EN = {
      title: 'Aether tunnel',
      summary: 'Userspace MASQUE/WARP tunnel with local proxies for DSH and the shell.',
      description: 'Supervises an Aether process, routes outbound DSH requests and shell commands through its local proxy, and keeps the recent log here.',
      status: 'Status',
      running: 'running',
      stopped: 'stopped',
      pid: 'pid',
      exit: 'last exit',
      never: 'never started',
      httpProxy: 'HTTP proxy',
      socksProxy: 'SOCKS proxy',
      dshProxied: 'DSH requests',
      shellProxied: 'shell commands',
      on: 'on',
      off: 'off',
      logs: 'Recent log',
      noLogs: 'No log lines yet.',
      start: 'Start',
      stop: 'Stop',
      restart: 'Restart',
      settings: 'Tunnel settings',
      transport: 'MASQUE carrier',
      transportHint: 'HTTP/2 over TCP 443 usually passes networks that drop QUIC; HTTP/3 is the default carrier.',
      protocol: 'Protocol',
      scanMode: 'Scan mode',
      ipMode: 'Address family',
      noize: 'Obfuscation profile',
      noizeHint: 'Empty keeps the protocol default; gfw or aggressive helps on strict networks.',
      extraArgs: 'Extra arguments',
      extraArgsHint: 'Appended to the command line, split on whitespace.',
      socksPort: 'SOCKS port',
      httpPort: 'HTTP proxy port',
      proxyDsh: 'Route DSH requests through the tunnel',
      proxyShell: 'Give shell commands the proxy environment',
      upstreamShim: 'upstream-shim',
      upstreamShimHint: 'http://127.0.0.1:8790',
      autostart: 'Start when the plugin loads',
      binaryPath: 'Aether binary',
      binaryPathHint: 'Empty uses <DSH home>/aether/aether.',
      dataDir: 'Data directory',
      dataDirHint: 'Empty uses <DSH home>/aether; identity files live here.',
      save: 'Save',
      discard: 'Discard',
      saved: 'Saved.',
      rejected: 'The Host rejected the change.',
      failed: 'Could not reach the Host.',
      actionDone: 'Done.',
      noForm: 'This entry is not served by the settings service.',
      portInvalid: 'A port is not a number between 1 and 65535.',
      advanced: 'Advanced',
    }

    const FA = {
      title: 'تونل Aether',
      summary: 'تونل userspace MASQUE/WARP با پروکسی محلی برای DSH و شل.',
      description: 'یک پروسه Aether را مدیریت می‌کند، درخواست‌های خروجی DSH و دستورات شل را از پروکسی محلی آن رد می‌کند و لاگ اخیر را اینجا نگه می‌دارد.',
      status: 'وضعیت',
      running: 'در حال اجرا',
      stopped: 'متوقف',
      pid: 'pid',
      exit: 'آخرین خروج',
      never: 'هنوز اجرا نشده',
      httpProxy: 'پروکسی HTTP',
      socksProxy: 'پروکسی SOCKS',
      dshProxied: 'درخواست‌های DSH',
      shellProxied: 'دستورات شل',
      on: 'فعال',
      off: 'غیرفعال',
      logs: 'لاگ اخیر',
      noLogs: 'هنوز لاگی نیست.',
      start: 'شروع',
      stop: 'توقف',
      restart: 'ری‌استارت',
      settings: 'تنظیمات تونل',
      transport: 'حامل MASQUE',
      transportHint: 'HTTP/2 روی TCP 443 معمولاً از شبکه‌هایی که QUIC را می‌اندازند رد می‌شود؛ HTTP/3 حامل پیش‌فرض است.',
      protocol: 'پروتکل',
      scanMode: 'حالت اسکن',
      ipMode: 'خانواده آدرس',
      noize: 'پروفایل مبهم‌سازی',
      noizeHint: 'خالی یعنی پیش‌فرض پروتکل؛ gfw یا aggressive روی شبکه‌های سخت‌گیر کمک می‌کند.',
      extraArgs: 'آرگومان‌های اضافه',
      extraArgsHint: 'به خط فرمان اضافه می‌شوند، جدا شده با فاصله.',
      socksPort: 'پورت SOCKS',
      httpPort: 'پورت پروکسی HTTP',
      proxyDsh: 'درخواست‌های DSH از تونل رد شوند',
      proxyShell: 'دستورات شل محیط پروکسی بگیرند',
      upstreamShim: 'upstream-shim',
      upstreamShimHint: 'http://127.0.0.1:8790',
      autostart: 'هنگام بارگذاری پلاگین شروع شود',
      binaryPath: 'باینری Aether',
      binaryPathHint: 'خالی یعنی <DSH home>/aether/aether.',
      dataDir: 'پوشه‌ی داده',
      dataDirHint: 'خالی یعنی <DSH home>/aether؛ فایل‌های هویت آنجا هستند.',
      save: 'ذخیره',
      discard: 'لغو تغییرات',
      saved: 'ذخیره شد.',
      rejected: 'میزبان تغییر را نپذیرفت.',
      failed: 'ارتباط با میزبان برقرار نشد.',
      actionDone: 'انجام شد.',
      noForm: 'این ورودی توسط سرویس تنظیمات سرو نمی‌شود.',
      portInvalid: 'یک پورت عددی بین ۱ تا ۶۵۵۳۵ نیست.',
      advanced: 'پیشرفته',
    }

    const box = { border: '1px solid rgba(127,127,127,.35)', borderRadius: 10, padding: '12px 14px', marginBottom: 12 }
    const titleStyle = { margin: '0 0 4px', fontSize: 14, fontWeight: 600 }
    const hint = { margin: '0 0 10px', fontSize: 12, opacity: 0.7, lineHeight: 1.6 }
    const row = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }
    const input = { font: 'inherit', padding: '6px 8px', borderRadius: 8, border: '1px solid rgba(127,127,127,.4)', background: 'transparent', color: 'inherit', minWidth: 0, flex: '1 1 180px' }
    const button = { font: 'inherit', padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(127,127,127,.4)', background: 'transparent', color: 'inherit', cursor: 'pointer' }
    const primary = { ...button, background: 'var(--dsw-alias-button-primary-background, #3b6cf6)', color: '#fff', borderColor: 'transparent' }
    const pill = on => ({ fontSize: 11, padding: '1px 8px', borderRadius: 999, border: '1px solid rgba(127,127,127,.4)', opacity: on ? 1 : 0.6 })
    const logBox = { maxHeight: 220, overflow: 'auto', fontFamily: 'var(--ds-font-family-code, ui-monospace, monospace)', fontSize: 11, lineHeight: 1.5, background: 'rgba(127,127,127,.08)', borderRadius: 8, padding: '8px 10px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0 }

    /** One labelled control. */
    function Field(props) {
      return h('label', { style: { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 } },
        h('span', { style: { fontSize: 12, opacity: 0.75 } }, props.label),
        props.children,
        props.hint ? h('span', { style: { fontSize: 11, opacity: 0.6 } }, props.hint) : null)
    }

    /** One native select over value/label pairs. */
    function Select(props) {
      return h('select', {
        style: input,
        value: props.value,
        onChange: event => props.onChange(event.target.value),
      }, props.options.map(([value, label]) => h('option', { key: value, value }, label)))
    }

    /** The row's settings card. */
    function AetherCard(props) {
      const { view, form } = props
      const t = typeof props.t === 'function' ? props.t : key => EN[key] ?? key
      const snapshot = form?.state
      const revision = snapshot?.revision
      const value = snapshot?.value ?? {}
      const [draft, setDraft] = useState(null)
      const [status, setStatus] = useState(null)
      const [notice, setNotice] = useState(null)
      const [busy, setBusy] = useState(false)

      useEffect(() => { setDraft(null) }, [revision])

      useEffect(() => {
        let alive = true
        const tick = async () => {
          try {
            const response = await fetch(API, { headers: { accept: 'application/json' } })
            const body = await response.json()
            if (alive && body?.ok) setStatus(body)
          } catch {
            /* the card still edits configuration without the status read */
          }
        }
        tick()
        const timer = setInterval(tick, 2500)
        return () => { alive = false; clearInterval(timer) }
      }, [])

      if (view === 'summary') return h('span', null, t('summary'))
      if (!form) return h('p', { style: hint }, t('noForm'))

      const field = (name, fallback) => draft?.[name] ?? value[name] ?? fallback
      const edit = (name, next) => setDraft(current => ({ ...(current || {}), [name]: next }))
      const dirty = draft !== null && Object.keys(draft).length > 0

      const save = async () => {
        const ops = Object.entries(draft || {}).map(([name, next]) => ({ op: 'set', path: [name], value: next }))
        try {
          const accepted = await form.mutate(ops)
          setNotice(accepted ? t('saved') : t('rejected'))
          if (accepted) setDraft(null)
        } catch {
          setNotice(t('failed'))
        }
      }

      const act = async (action) => {
        setBusy(true)
        try {
          const response = await fetch(API, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action }),
          })
          const body = await response.json().catch(() => ({}))
          if (body?.ok) setStatus(body)
          setNotice(body?.ok ? t('actionDone') : (body?.error || t('failed')))
        } catch {
          setNotice(t('failed'))
        } finally {
          setBusy(false)
        }
      }

      const number = (name, fallback) => {
        const raw = field(name, fallback)
        return h('input', {
          style: input,
          type: 'number',
          min: 1,
          max: 65535,
          value: String(raw),
          onChange: event => {
            const parsed = Number(event.target.value)
            edit(name, Number.isFinite(parsed) ? parsed : event.target.value)
          },
        })
      }

      const running = Boolean(status?.running)
      const lastLogs = (status?.logs || []).slice(-40).map(entry => entry.line).join('\n')

      return h('div', null,
        h('p', { style: hint }, t('description')),

        h('section', { style: box },
          h('h4', { style: titleStyle }, t('status')),
          h('div', { style: row },
            h('span', { style: pill(running) }, running ? `${t('running')} · ${t('pid')} ${status.pid}` : t('stopped')),
            status?.exit ? h('span', { style: { fontSize: 11, opacity: 0.7 } }, `${t('exit')}: ${status.exit.code ?? status.exit.signal}`) : null,
            status ? h('span', { style: { fontSize: 11, opacity: 0.7 } }, `${t('httpProxy')}: ${status.proxy.http}`) : null),
          h('div', { style: row },
            h('button', { style: primary, disabled: busy || running, onClick: () => act('start') }, t('start')),
            h('button', { style: button, disabled: busy || !running, onClick: () => act('stop') }, t('stop')),
            h('button', { style: button, disabled: busy, onClick: () => act('restart') }, t('restart')),
            h('span', { style: { fontSize: 11, opacity: 0.7 } },
              `${t('dshProxied')}: ${status?.dshProxied ? t('on') : t('off')} · ${t('shellProxied')}: ${status?.shellProxied ? t('on') : t('off')}`)),
          h('h4', { style: { ...titleStyle, marginTop: 12 } }, t('logs')),
          h('pre', { style: logBox }, lastLogs || t('noLogs'))),

        h('section', { style: box },
          h('h4', { style: titleStyle }, t('settings')),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0 12px' } },
            h(Field, { label: t('transport'), hint: t('transportHint') },
              h(Select, {
                value: String(field('transport', 'h2')),
                onChange: next => edit('transport', next),
                options: [['h2', 'HTTP/2 (TCP 443)'], ['h3', 'HTTP/3 (QUIC)']],
              })),
            h(Field, { label: t('protocol') },
              h(Select, {
                value: String(field('protocol', 'masque')),
                onChange: next => edit('protocol', next),
                options: [['masque', 'MASQUE'], ['wg', 'WireGuard'], ['gool', 'WireGuard over MASQUE'], ['mim', 'MASQUE in MASQUE']],
              })),
            h(Field, { label: t('scanMode') },
              h(Select, {
                value: String(field('scanMode', 'balanced')),
                onChange: next => edit('scanMode', next),
                options: [['turbo', 'Turbo'], ['balanced', 'Balanced'], ['thorough', 'Thorough'], ['verified', 'Verified'], ['ironclad', 'Ironclad']],
              })),
            h(Field, { label: t('ipMode') },
              h(Select, {
                value: String(field('ipMode', '4')),
                onChange: next => edit('ipMode', next),
                options: [['4', 'IPv4'], ['6', 'IPv6'], ['dual', 'Dual']],
              })),
            h(Field, { label: t('noize'), hint: t('noizeHint') },
              h('input', { style: input, dir: 'ltr', value: String(field('noize', '')), onChange: event => edit('noize', event.target.value) })),
            h(Field, { label: t('extraArgs'), hint: t('extraArgsHint') },
              h('input', { style: input, dir: 'ltr', value: String(field('extraArgs', '')), onChange: event => edit('extraArgs', event.target.value) })),
            h(Field, { label: t('socksPort') }, number('socksPort', 1819)),
            h(Field, { label: t('httpPort') }, number('httpPort', 1820))),
          h('div', { style: row },
            h('label', { style: { ...row, marginBottom: 0, cursor: 'pointer' } },
              h('input', { type: 'checkbox', checked: Boolean(field('proxyDsh', true)), onChange: event => edit('proxyDsh', event.target.checked) }),
              t('proxyDsh')),
            h('label', { style: { ...row, marginBottom: 0, cursor: 'pointer' } },
              h('input', { type: 'checkbox', checked: Boolean(field('proxyShell', true)), onChange: event => edit('proxyShell', event.target.checked) }),
              t('proxyShell')),
            h('label', { style: { ...row, marginBottom: 0, cursor: 'pointer' } },
              h('input', { type: 'checkbox', checked: Boolean(field('autostart', false)), onChange: event => edit('autostart', event.target.checked) }),
              t('autostart'))),
          h('label', { style: { ...row, marginBottom: 0, cursor: 'pointer' } },
            h('input', {
              type: 'checkbox',
              checked: Boolean(field('upstreamShim', false)),
              onChange: event => {
                edit('upstreamShim', event.target.checked)
                void act(event.target.checked ? 'shim-start' : 'shim-stop')
              },
            }),
            t('upstreamShim')),
          h('p', { style: { ...hint, marginTop: -4, marginBottom: 8 } }, t('upstreamShimHint')),
          h('details', null,
            h('summary', { style: { ...hint, cursor: 'pointer' } }, t('advanced')),
            h(Field, { label: t('binaryPath'), hint: t('binaryPathHint') },
              h('input', { style: input, dir: 'ltr', value: String(field('binaryPath', '')), onChange: event => edit('binaryPath', event.target.value) })),
            h(Field, { label: t('dataDir'), hint: t('dataDirHint') },
              h('input', { style: input, dir: 'ltr', value: String(field('dataDir', '')), onChange: event => edit('dataDir', event.target.value) })))),

        h('div', { style: row },
          h('button', { style: primary, disabled: !dirty, onClick: save }, t('save')),
          h('button', { style: button, disabled: !dirty, onClick: () => setDraft(null) }, t('discard'))),
        notice ? h('p', { style: { fontSize: 12, marginTop: 8 } }, notice) : null)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: EN, fa: FA }), 'aether: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: ROW_KEY,
          locale: NS,
          label: () => t('title'),
        }, AetherCard))
      },
    }
  },
})
