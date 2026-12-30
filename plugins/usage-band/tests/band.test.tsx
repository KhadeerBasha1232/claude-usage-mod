import { drawCells } from '../hooks/cells'
import { expect, mock, test } from 'claude-code/testing'

const BAND = {
  plugin: 'usage-band',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 200 } as any,
} as const

// Stands for what Claude Code itself draws beneath the band.
const ENGINE_DRAWS = ($: any, e: any) => {
  const { Text } = $.ui.resolve(e)
  return <Text>engine</Text>
}

test('engine limits show exact reset times, context, model and cost on one line', { options: { look: 'line' } }, async ($, on) => {
  const in2h = new Date(Date.now() + 2 * 3_600_000 + 60_000).toISOString()
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: 82000, window: 200000, percent: 41 },
      rateLimits: [
        { kind: 'seven_day', percentUsed: 27, resetsAt: new Date(Date.now() + 3 * 86_400_000).toISOString() },
        { kind: 'five_hour', percentUsed: 58, resetsAt: in2h },
      ],
      cost: { usd: 2.14 },
    },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('ui.render', ENGINE_DRAWS)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /^5h$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^58%$/ })).toBeDefined()
    // The 5-hour reset shows as a clock time, exact (no "~") when the engine gives it.
    const fiveHourTime = new Date(in2h).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    const resets = (await ui.findAll({ type: 'Text', text: /^resets / })).map(t => t.text)
    expect(resets.some(t => t.endsWith(fiveHourTime) && !t.includes('~'))).toBe(true)
    expect(await ui.find({ type: 'Text', text: /^Week$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^82k \/ 200k$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Opus 5\.5 · ≈\$2\.14$/ })).toBeDefined()
    // A divider between each of the three figures and before the model and cost.
    expect((await ui.findAll({ type: 'Text', text: /^│$/ })).length).toBe(3)
    await ui.unmount()
  }
})

test('falls back to the app usage file and estimates reset times', { options: { look: 'line' } }, async ($, on) => {
  const now = Date.now()
  on('session.usage', () => ({
    value: { startedAt: 0, context: { tokens: 141000, window: 1000000, percent: 14 }, rateLimits: [] },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('env.get', () => ({ value: 'C:\\AppData' }))
  on('fs.read', () => ({
    value: JSON.stringify({
      version: 2,
      samples: [
        { t: now - 40 * 60_000, u: { fh: 0, sd: 45 } }, // window starts here
        { t: now - 30 * 60_000, u: { fh: 4, sd: 45 } },
        { t: now - 2 * 60_000, u: { fh: 7, sd: 46 } },
      ],
    }),
  }))
  on('ui.render', ENGINE_DRAWS)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^7%$/ })).toBeDefined()
  // Window started 40 minutes ago, so it resets 4h 20m from now, marked as an estimate.
  const fiveHourTime = new Date(now - 40 * 60_000 + 5 * 3_600_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const resets = (await ui.findAll({ type: 'Text', text: /^resets / })).map(t => t.text)
  expect(resets.some(t => t.startsWith('resets ~') && t.endsWith(fiveHourTime))).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^46%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^141k \/ 1M$/ })).toBeDefined()
  await ui.unmount()
})

test('an expired 5-hour window reads 0% and waits for the next message', { options: { look: 'line' } }, async ($, on) => {
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('env.get', () => ({ value: 'C:\\AppData' }))
  on('fs.read', () => ({
    value: JSON.stringify({ version: 2, samples: [{ t: Date.now() - 6 * 3_600_000, u: { fh: 30, sd: 10 } }] }),
  }))
  on('ui.render', ENGINE_DRAWS)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^0%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /starts on your next message/ })).toBeDefined()
  await ui.unmount()
})

test('desktop draws SVG rings, the terminal draws pie glyphs', { options: { look: 'line' } }, async ($, on) => {
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: 160000, window: 1000000, percent: 16 },
      rateLimits: [{ kind: 'seven_day', percentUsed: 46, resetsAt: new Date(Date.now() + 86_400_000).toISOString() }],
    },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('ui.render', ENGINE_DRAWS)

  const desk = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await desk.find({ type: 'Svg' } as any)).toBeDefined()
  await desk.unmount()

  const term = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await term.find({ type: 'Text', text: /^◑$/ })).toBeDefined()
  expect(await term.find({ type: 'Text', text: /^◔$/ })).toBeDefined()
  await term.unmount()
})

test('finds the app usage file on macOS', { options: { look: 'line' } }, async ($, on) => {
  // Paths come back in the host's own form, so compare them with forward slashes.
  const isMac = (p: string) => p.split('\\').join('/').endsWith('/Users/k/Library/Application Support/Claude/plan-usage-history.json')
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('env.get', (_$, e: any) => ({ value: e.name === 'HOME' ? '/Users/k' : undefined }) as any)
  on('fs.exists', (_$, e: any) => ({ value: isMac(e.path) }) as any)
  on('fs.read', (_$, e: any) => ({
    value: isMac(e.path) ? JSON.stringify({ version: 2, samples: [{ t: Date.now() - 60_000, u: { fh: 0, sd: 33 } }] }) : '',
  }) as any)
  on('ui.render', ENGINE_DRAWS)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^33%$/ })).toBeDefined()
  await ui.unmount()
})

const APP_FILE = (samples: unknown[]) => ({ value: JSON.stringify({ version: 2, samples }) })

test('the weekly_reset option gives an exact weekly reset time', { options: { look: 'line', weekly_reset: 'Sat 14:30' } }, async ($, on) => {
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('env.get', () => ({ value: 'C:\AppData' }))
  on('fs.read', () => APP_FILE([{ t: Date.now() - 60_000, u: { fh: 0, sd: 46 } }]))
  on('ui.render', ENGINE_DRAWS)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const resets = (await ui.findAll({ type: 'Text', text: /^resets / })).map(t => t.text)
  const weekly = resets.find(t => /2:30/.test(t))
  expect(weekly).toBeDefined()
  expect(weekly).not.toMatch(/~/) // exact, so no "~"
  await ui.unmount()
})

test('without the option, the weekly reset is detected from the last drop', { options: { look: 'line' } }, async ($, on) => {
  const now = Date.now()
  const dropAt = now - 2 * 86_400_000 // reset two days ago, so the next is in ~5 days
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('env.get', () => ({ value: 'C:\AppData' }))
  on('fs.read', () =>
    APP_FILE([
      { t: dropAt - 3_600_000, u: { fh: 0, sd: 88 } },
      { t: dropAt, u: { fh: 0, sd: 1 } },
      { t: now - 60_000, u: { fh: 0, sd: 12 } },
    ]),
  )
  on('ui.render', ENGINE_DRAWS)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^12%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^resets ~\w{3} / /* estimated day and time */ })).toBeDefined()
  await ui.unmount()
})

test('a narrow band shortens labels but keeps every figure on one line', { options: { look: 'line' } }, async ($, on) => {
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: 340000, window: 1000000, percent: 34 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 16, resetsAt: new Date(Date.now() + 4 * 3_600_000).toISOString() },
        { kind: 'seven_day', percentUsed: 50, resetsAt: new Date(Date.now() + 86_400_000).toISOString() },
      ],
      cost: { usd: 11.15 },
    },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('ui.render', ENGINE_DRAWS)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 50 } })
  expect(await ui.find({ type: 'Text', text: /^16%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^34%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\$11\.15/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^340k\/1M$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Opus 5\.5·≈\$11\.15$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Wk$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Ctx$/ })).toBeDefined()
  // Both reset times are still there, just marked "↻".
  expect((await ui.findAll({ type: 'Text', text: /^↻ / })).length).toBe(2)
  await ui.unmount()
})

const APP_ONLY = (on: any, samples: unknown[]) => {
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('env.get', () => ({ value: 'C:\AppData' }))
  on('fs.read', () => APP_FILE(samples))
  on('ui.render', ENGINE_DRAWS)
}

test('a drop seen only after a long gap gives no weekly time rather than a wrong one', { options: { look: 'line' } }, async ($, on) => {
  const now = Date.now()
  APP_ONLY(on, [
    { t: now - 4 * 86_400_000, org: 'a', u: { fh: 0, sd: 60 } },
    { t: now - 2 * 86_400_000, org: 'a', u: { fh: 0, sd: 2 } }, // reset somewhere in these two days
    { t: now - 60_000, org: 'a', u: { fh: 0, sd: 9 } },
  ])

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^9%$/ })).toBeDefined()
  const resets = (await ui.findAll({ type: 'Text', text: /^resets / })).map(t => t.text)
  expect(resets).toEqual([]) // the 5-hour row says "starts on your next message" instead
  await ui.unmount()
})

test('several weekly resets are overlapped to pin the time down', { options: { look: 'line' } }, async ($, on) => {
  const WEEK = 7 * 86_400_000
  const reset = Date.now() - 2 * 86_400_000 // the true reset, two days ago
  APP_ONLY(on, [
    // Two weeks ago: seen within a wide 20-hour window, ending an hour after the reset.
    { t: reset - 2 * WEEK - 19 * 3_600_000, org: 'a', u: { fh: 0, sd: 70 } },
    { t: reset - 2 * WEEK + 3_600_000, org: 'a', u: { fh: 0, sd: 3 } },
    // Last week: another wide window, starting an hour before the reset.
    { t: reset - WEEK - 3_600_000, org: 'a', u: { fh: 0, sd: 80 } },
    { t: reset - WEEK + 30 * 3_600_000, org: 'a', u: { fh: 0, sd: 4 } },
    // This week: wide again, but together they leave a two-hour window.
    { t: reset - 10 * 3_600_000, org: 'a', u: { fh: 0, sd: 75 } },
    { t: reset + 10 * 3_600_000, org: 'a', u: { fh: 0, sd: 2 } },
    { t: Date.now() - 60_000, org: 'a', u: { fh: 0, sd: 11 } },
  ])

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const expected = new Date(reset + WEEK).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const resets = (await ui.findAll({ type: 'Text', text: /^resets ~/ })).map(t => t.text)
  expect(resets.some(t => t.endsWith(expected))).toBe(true)
  await ui.unmount()
})

test("another account's readings in the file are ignored", { options: { look: 'line' } }, async ($, on) => {
  const now = Date.now()
  APP_ONLY(on, [
    { t: now - 3 * 3_600_000, org: 'other', u: { fh: 0, sd: 90 } },
    { t: now - 2 * 3_600_000, org: 'mine', u: { fh: 0, sd: 20 } }, // not a reset: different account
    { t: now - 60_000, org: 'mine', u: { fh: 0, sd: 22 } },
  ])

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^22%$/ })).toBeDefined()
  expect((await ui.findAll({ type: 'Text', text: /^resets / })).length).toBe(0)
  await ui.unmount()
})

// A store every session on the machine shares, kept in memory for the test.
const STORE = (on: any) => {
  const store = new Map<string, unknown>()
  on('store.get', (_$: any, e: any) => ({ value: store.get(e.key) }) as any)
  on('store.set', (_$: any, e: any) => (store.set(e.key, e.value), { value: undefined }) as any)
  return store
}

test('exact figures from one session are reused in a session that has none', { options: { look: 'line' } }, async ($, on) => {
  const now = Date.now()
  const fiveHourReset = now + 3 * 3_600_000
  const weekReset = now + 2 * 86_400_000
  STORE(on)
  let engineHasLimits = true
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 1000000 },
      rateLimits: engineHasLimits
        ? [
            { kind: 'five_hour', percentUsed: 32, resetsAt: new Date(fiveHourReset).toISOString() },
            { kind: 'seven_day', percentUsed: 52, resetsAt: new Date(weekReset).toISOString() },
          ]
        : [],
    },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('env.get', () => ({ value: 'C:\AppData' }))
  // The app's own reading is older than the saved one, and its estimates are off.
  on('fs.read', () => APP_FILE([{ t: now - 3_600_000, org: 'a', u: { fh: 20, sd: 50 } }]))
  on('ui.render', ENGINE_DRAWS)

  const first = await $.ui.mount({ ...BAND, surface: 'desktop' }) // saves the exact figures
  await first.unmount()

  engineHasLimits = false
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^32%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^52%$/ })).toBeDefined()
  const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const resets = (await ui.findAll({ type: 'Text', text: /^resets / })).map(t => t.text)
  expect(resets.some(t => t.endsWith(time(fiveHourReset)) && !t.includes('~'))).toBe(true)
  expect(resets.some(t => t.endsWith(time(weekReset)) && !t.includes('~'))).toBe(true)
  await ui.unmount()
})

test('a saved weekly reset that has passed rolls on a week, and the old week reads 0%', { options: { look: 'line' } }, async ($, on) => {
  const now = Date.now()
  const store = STORE(on)
  const passedReset = now - 86_400_000 // reset a day ago
  store.set('rateLimits', {
    at: now - 2 * 86_400_000,
    limits: [{ kind: 'seven_day', percentUsed: 88, resetsAt: new Date(passedReset).toISOString() }],
  })
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('env.get', () => ({ value: 'C:\AppData' }))
  on('fs.read', () => APP_FILE([{ t: now - 3 * 86_400_000, org: 'a', u: { fh: 0, sd: 88 } }])) // also last week
  on('ui.render', ENGINE_DRAWS)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^0%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^88%$/ })).toBeUndefined()
  const next = new Date(passedReset + 7 * 86_400_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const resets = (await ui.findAll({ type: 'Text', text: /^resets / })).map(t => t.text)
  expect(resets.some(t => t.endsWith(next) && !t.includes('~'))).toBe(true)
  await ui.unmount()
})

const ENGINE = (on: any, value: object) => {
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [], ...value } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('ui.render', ENGINE_DRAWS)
}
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString()

test('a limit used faster than its window passes is marked with ⚠', { options: { look: 'line' } }, async ($, on) => {
  STORE(on)
  ENGINE(on, {
    rateLimits: [
      { kind: 'five_hour', percentUsed: 70, resetsAt: inHours(4) }, // 70% used, 20% of the window gone
      { kind: 'seven_day', percentUsed: 30, resetsAt: inHours(24) }, // 30% used, ~86% gone
    ],
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Text', text: /^⚠$/ })).length).toBe(1)
  await ui.unmount()
})

test('alerts pop up once at 80%, and again when the limit resets', { options: { look: 'line' } }, async ($, on) => {
  const memory = STORE(on)
  const toasts: string[] = []
  on('ui.toast', (_$: any, e: any) => (toasts.push(e.text), { value: undefined }) as any)
  let resetsAt = inHours(2)
  let pct = 83
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [{ kind: 'five_hour', percentUsed: pct, resetsAt }] },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('ui.render', ENGINE_DRAWS)

  for (let i = 0; i < 2; i++) (await $.ui.mount({ ...BAND, surface: 'desktop' })).unmount()
  expect(toasts.filter(t => t.startsWith('5-hour limit at 83%')).length).toBe(1) // once, not per redraw

  // The window passes: a new one starts and the alert says so.
  const alerts = memory.get('alerts') as any
  memory.set('alerts', { ...alerts, windows: { ...alerts.windows, five_hour: Date.now() - 60_000 } })
  resetsAt = inHours(5)
  pct = 1
  await (await $.ui.mount({ ...BAND, surface: 'desktop' })).unmount()
  expect(toasts).toContain('5-hour limit has reset')
})

test("an alert doesn't repeat when the reset time shifts by a minute", { options: { look: 'line' } }, async ($, on) => {
  STORE(on)
  const toasts: string[] = []
  on('ui.toast', (_$: any, e: any) => (toasts.push(e.text), { value: undefined }) as any)
  // Either side of half past the hour, where rounding to the hour changes.
  const halfPast = (Math.floor(Date.now() / 3_600_000) + 2.5) * 3_600_000
  let resetsAt = ''
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 83, resetsAt }] },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('ui.render', ENGINE_DRAWS)

  for (const shift of [-30_000, 30_000]) {
    resetsAt = new Date(halfPast + shift).toISOString()
    await (await $.ui.mount({ ...BAND, surface: 'desktop' })).unmount()
  }
  expect(toasts.filter(t => t.startsWith('5-hour limit at 83%')).length).toBe(1)
})

test('alerts can be turned off', { options: { look: 'line', alerts: false } }, async ($, on) => {
  STORE(on)
  const toasts: string[] = []
  on('ui.toast', (_$: any, e: any) => (toasts.push(e.text), { value: undefined }) as any)
  ENGINE(on, { rateLimits: [{ kind: 'five_hour', percentUsed: 97, resetsAt: inHours(1) }] })
  await (await $.ui.mount({ ...BAND, surface: 'desktop' })).unmount()
  expect(toasts).toEqual([])
})

test('a context over 70% full offers a Compact button that compacts', { options: { look: 'line' } }, async ($, on) => {
  STORE(on)
  let compacted = 0
  let percent = 72
  on('session.compact', () => (compacted++, { skip: 'test' }) as any)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: percent * 10000, window: 1000000, percent }, rateLimits: [] } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('ui.render', ENGINE_DRAWS)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    await ui.press({ key: 'compact' })
    await ui.unmount()
  }
  expect(compacted).toBe(2)

  // At exactly 70% it isn't offered yet.
  percent = 70
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ key: 'compact' } as any)).toBeUndefined()
  await ui.unmount()
})

test('desktop rings are plain images, so redraws do not make them flicker', { options: { look: 'line' } }, async ($, on) => {
  STORE(on)
  ENGINE(on, { rateLimits: [{ kind: 'seven_day', percentUsed: 52, resetsAt: inHours(30) }] })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const ring: any = await ui.find({ type: 'Svg' } as any)
  expect(ring).toBeDefined()
  expect(ring?.props?.isInteractive ?? ring?.isInteractive).toBeFalsy()
  expect(String(ring?.props?.alt ?? ring?.alt)).toContain('Weekly limit: 52% used')
  await ui.unmount()
})

// What an idle chat holds: its own last figures, however old.
test("an idle chat shows the newer figures another chat saved, and doesn't overwrite them", async ($, on) => {
  const store = STORE(on)
  store.set('alerts', { fired: [], windows: {} })
  store.set('rateLimits', { at: Date.now() - 60_000, limits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: inHours(3) }] })
  ENGINE(on, { rateLimits: [{ kind: 'five_hour', percentUsed: 91, resetsAt: inHours(-2) }] })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^12%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^91%$/ })).toBeUndefined()
  expect((store.get('rateLimits') as any).limits[0].percentUsed).toBe(12)
  await ui.unmount()
})

test('within one window the higher figure wins when their ages are unknown', async ($, on) => {
  const store = STORE(on)
  const resetsAt = inHours(3)
  store.set('rateLimits', { at: Date.now() - 60_000, limits: [{ kind: 'five_hour', percentUsed: 40, resetsAt }] })
  ENGINE(on, { rateLimits: [{ kind: 'five_hour', percentUsed: 25, resetsAt }] })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^40%$/ })).toBeDefined()
  await ui.unmount()
})

test("a 5-hour window that ended reads 0% and says it reset, even with nothing newer", async ($, on) => {
  const store = STORE(on)
  const toasts: string[] = []
  const notices: string[] = []
  on('ui.toast', (_$: any, e: any) => (toasts.push(e.text), { value: undefined }) as any)
  on('ui.notify', (_$: any, e: any) => (notices.push(e.text), { value: { isSent: true, channel: 'client' } }) as any)
  const ended = Date.now() - 60_000
  store.set('alerts', { fired: [`five_hour:${Math.round(ended / 3_600_000)}:95`], windows: { five_hour: ended } })
  ENGINE(on, { rateLimits: [{ kind: 'five_hour', percentUsed: 97, resetsAt: new Date(ended).toISOString() }] })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^0%$/ })).toBeDefined()
  expect(toasts).toEqual(['5-hour limit has reset'])
  expect(notices).toEqual(['5-hour limit has reset'])
  await ui.unmount()
})

test('95% sends a desktop notification, 80% only a pop-up', { options: { look: 'line' } }, async ($, on) => {
  STORE(on)
  const notices: string[] = []
  on('ui.toast', () => ({ value: undefined }) as any)
  on('ui.notify', (_$: any, e: any) => (notices.push(e.text), { value: { isSent: true, channel: 'client' } }) as any)
  ENGINE(on, {
    rateLimits: [
      { kind: 'five_hour', percentUsed: 96, resetsAt: inHours(1) },
      { kind: 'seven_day', percentUsed: 82, resetsAt: inHours(20) },
    ],
  })
  await (await $.ui.mount({ ...BAND, surface: 'desktop' })).unmount()
  expect(notices.length).toBe(1)
  expect(notices[0]).toContain('5-hour limit at 96%')
})

test("finds the usage file in the desktop app's new Windows folder, newest first", { options: { look: 'line' } }, async ($, on) => {
  const slash = (p: string) => p.split('\\').join('/')
  const isNew = (p: string) => slash(p).endsWith('/Local/Claude-Data/claude_x/plan-usage-history.json')
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('env.get', (_$: any, e: any) => ({ value: e.name === 'APPDATA' ? 'C:\\Roaming' : e.name === 'LOCALAPPDATA' ? 'C:\\Local' : undefined }) as any)
  on('fs.list', () => ({
    value: [
      { name: 'README.txt', kind: 'file', size: 1, mtimeMs: 1, isLink: false },
      { name: 'claude_x', kind: 'dir', size: 0, mtimeMs: 0, isLink: false },
    ],
  }) as any)
  on('fs.stat', (_$: any, e: any) => ({ value: { kind: 'file', size: 1, mtimeMs: isNew(e.path) ? 200 : 100, isLink: false } }) as any)
  on('fs.read', (_$: any, e: any) => APP_FILE([{ t: Date.now() - 60_000, u: { fh: 0, sd: isNew(e.path) ? 33 : 77 } }]) as any)
  on('ui.render', ENGINE_DRAWS)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^33%$/ })).toBeDefined()
  await ui.unmount()
})

const at = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

test('a limit that runs out before its reset says when', { options: { look: 'line' } }, async ($, on) => {
  STORE(on)
  // An hour in and 50% used: full in another hour, three hours before the reset.
  ENGINE(on, { rateLimits: [{ kind: 'five_hour', percentUsed: 50, resetsAt: inHours(4) }] })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const text = (await ui.find({ type: 'Text', text: /^full ~/ }))?.text
  expect([at(Date.now() + 3_600_000), at(Date.now() + 3_540_000)].some(t => text?.endsWith(t))).toBe(true)
  await ui.unmount()
})

test('the forecast follows the last hour, not the whole window', { options: { look: 'line' } }, async ($, on) => {
  const store = STORE(on)
  // 50% in the first two hours, then only 2% in the last: it lasts until the reset.
  store.set('history', { five_hour: [[Date.now() - 3_660_000, 50]] })
  ENGINE(on, { rateLimits: [{ kind: 'five_hour', percentUsed: 52, resetsAt: inHours(2) }] })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^full/ })).toBeUndefined()
  await ui.unmount()
})

test('the forecast can be turned off', { options: { look: 'line', forecast: false } }, async ($, on) => {
  STORE(on)
  ENGINE(on, { rateLimits: [{ kind: 'five_hour', percentUsed: 50, resetsAt: inHours(4) }] })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^full/ })).toBeUndefined()
  await ui.unmount()
})

test('the cache timer speaks up only near the end, and only for a large chat', { options: { look: 'line' } }, async ($, on) => {
  STORE(on)
  let promptCache: any
  on('session.usage', () => ({
    value: { startedAt: 0, context: { tokens: 164000, window: 1000000, percent: 16 }, rateLimits: [], promptCache },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('ui.render', ENGINE_DRAWS)
  const note = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const text = (await ui.find({ type: 'Text', text: /^cache/ }))?.text
    await ui.unmount()
    return text
  }
  const min = 60_000
  promptCache = { isWarm: true, ttl: '1h', expiresAt: Date.now() + 40 * min, recacheTokens: 164000 }
  expect(await note()).toBeUndefined()
  promptCache = { ...promptCache, expiresAt: Date.now() + 5 * min }
  expect(await note()).toBe(`cache until ${at(promptCache.expiresAt)}`)
  promptCache = { ...promptCache, isWarm: false, expiresAt: Date.now() - min }
  expect(await note()).toBe('cache expired')
  promptCache = { ...promptCache, recacheTokens: 9000 }
  expect(await note()).toBeUndefined()
})

test('the pane shows limits, history, weeks, context and replies on every surface', async ($, on) => {
  const store = STORE(on)
  const now = Date.now()
  store.set('history', {
    five_hour: [[now - 9 * 3_600_000, 20], [now - 8 * 3_600_000, 64], [now - 40 * 60_000, 30]],
    seven_day: [[now - 9 * 86_400_000, 88], [now - 3_600_000, 18]],
  })
  let usd = 1
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: {
        tokens: 82000, window: 200000, percent: 41,
        breakdown: { categories: [
          { name: 'Messages', tokens: 60000, kind: 'used', color: 'x', isDeferred: false },
          { name: 'Free space', tokens: 118000, kind: 'free', color: 'x', isDeferred: false },
        ] },
      },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 50, resetsAt: inHours(4) },
        { kind: 'seven_day', percentUsed: 20, resetsAt: inHours(100) },
      ],
      cost: { usd },
    },
  }) as any)
  on('turn.start', (_$: any, e: any) => ({ turnId: e.turnId }) as any)
  on('turn.complete', (_$: any, e: any) => ({ text: e.answer }) as any)
  on('ui.render', ENGINE_DRAWS)

  const turn = { turnId: 't1' }
  await $.turn.start({ text: 'hi', ...turn } as any)
  usd = 1.5
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer', ...turn } as any)

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({
      plugin: 'usage-band', component: 'Pane', requestId: 'usage-band', surface,
      props: { title: 'Usage', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
    } as any)
    const texts = (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join('\n')
    expect(texts).toContain('5-hour limit')
    expect(texts).toContain('At this pace, full about')
    expect(texts).toContain('Highest 64%')
    expect(texts).toContain('88%') // last week
    expect(texts).toContain('Messages')
    expect(texts).not.toContain('Free space')
    expect(texts).toContain('This session, ≈$1.50')
    expect(texts).toContain('≈$0.50') // the reply
    await ui.unmount()
  }
})

test('/usage-band opens the pane, or prints a summary where there is none', async ($, on) => {
  STORE(on)
  ENGINE(on, { rateLimits: [{ kind: 'seven_day', percentUsed: 20, resetsAt: inHours(100) }] })
  let isPlaced = true
  on('ui.open', () => ({ value: isPlaced ? { isPlaced } : { isPlaced, reason: 'no-surface' } }) as any)
  const run = async () => (await $.command.run({ command: 'usage-band', args: '' } as any)).text
  expect(await run()).toBe('Usage pane opened.')
  isPlaced = false
  expect(await run()).toContain('Weekly limit: 20% used · resets')
})

test('the week shows what can be used a day until the reset, except on its last day', { options: { look: 'line' } }, async ($, on) => {
  STORE(on)
  let hours = 20
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [{ kind: 'seven_day', percentUsed: 20, resetsAt: inHours(hours) }] },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('ui.render', ENGINE_DRAWS)
  let ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /\/day/ })).toBeUndefined()
  await ui.unmount()
  hours = 5 * 24 + 1
  ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^15%\/day left$/ })).toBeDefined()
  await ui.unmount()
})

// A chat with 164k tokens to cache again, and a person answering the question.
const BIG = (on: any, answer: string | undefined, cache: object = {}) => {
  const seen = { asked: 0, compacted: 0, entered: [] as string[], filled: [] as string[] }
  on('session.usage', () => ({
    value: {
      startedAt: 0, rateLimits: [], context: { tokens: 164000, window: 1000000, percent: 16 },
      promptCache: { isWarm: false, ttl: '1h', expiresAt: Date.now() - 60_000, recacheTokens: 164000, ...cache },
    },
  }))
  on('tool.call', { tool: 'AskUserQuestion' }, (_$: any, e: any) => {
    seen.asked++
    if (answer === undefined) return { deny: 'dismissed' }
    return { result: { questions: e.questions, answers: { [e.questions[0].question]: answer } } }
  })
  on('session.compact', () => (seen.compacted++, { messages: [{ role: 'user', text: 'summary', toolUses: [], toolResults: [] }] }) as any)
  on('prompt.submit', (_$: any, e: any) => (seen.entered.push(e.text), { text: e.text }) as any)
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }) as any)
  on('prompt.fill', (_$: any, e: any) => (seen.filled.push(e.text), { isFilled: true, text: e.text, cursor: 0 }) as any)
  return seen
}
const TYPED = { text: 'carry on', wait: false, origin: { kind: 'composer' } } as any

test('a big message into an expired cache is sent when the person says so', async ($, on) => {
  const seen = BIG(on, 'Send it')
  await $.prompt.submit(TYPED)
  expect(seen).toEqual({ asked: 1, compacted: 0, entered: ['carry on'], filled: [] })
})

test('it can compact first, with the message back in the box to send after', async ($, on) => {
  const clock = mock.clock(on, { now: Date.now() })
  const toasts: string[] = []
  on('ui.toast', (_$: any, e: any) => (toasts.push(e.text), { value: undefined }) as any)
  const seen = BIG(on, 'Compact first')
  const result = await $.prompt.submit(TYPED)
  expect(result.drop).toContain('Compacting first')
  expect(seen.compacted).toBe(0) // not while the message is held
  await clock.advance(400)
  expect(seen).toEqual({ asked: 1, compacted: 1, entered: [], filled: ['carry on'] })
  expect(toasts).toEqual(['Compacted: your message is ready to send'])
})

test('a message held back returns to the box, and sending it again goes through', async ($, on) => {
  const clock = mock.clock(on, { now: Date.now() })
  const seen = BIG(on, undefined, { expiresAt: Date.now() - 60_000 })
  const result = await $.prompt.submit(TYPED)
  expect(result.drop).toContain('back in the box')
  await clock.advance(400)
  expect(seen.filled).toEqual(['carry on'])
  expect(seen.entered).toEqual([])
  await $.prompt.submit(TYPED)
  expect(seen.asked).toBe(1)
  expect(seen.entered).toEqual(['carry on'])
})

for (const [name, cache, extra] of [
  ['a warm cache', { isWarm: true, expiresAt: Date.now() + 1_800_000 }, {}],
  ['a small chat', { recacheTokens: 60_000 }, {}],
  ['a slash command', {}, { command: { name: 'review' } }],
  ['a prompt nobody typed', {}, { origin: { kind: 'scheduled-trigger' } }],
] as const) {
  test(`no question for ${name}`, async ($, on) => {
    const seen = BIG(on, 'Send it', cache)
    await $.prompt.submit({ ...TYPED, ...extra })
    expect(seen.asked).toBe(0)
    expect(seen.entered).toEqual(['carry on'])
  })
}

test('the big-message warning can be turned off', { options: { big_message_warning: false } }, async ($, on) => {
  const seen = BIG(on, 'Send it')
  await $.prompt.submit(TYPED)
  expect(seen.asked).toBe(0)
  expect(seen.entered).toEqual(['carry on'])
})

const CELLS = { ...BAND, surface: 'desktop' } as const
const bodyColumns = (n: number) => ({ ...CELLS, props: { ...BAND.props, bodyColumns: n } })

test('on the desktop each figure is a cell filled as far as it has got', async ($, on) => {
  STORE(on)
  ENGINE(on, {
    context: { tokens: 279000, window: 1000000, percent: 28 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 12, resetsAt: inHours(2) },
      { kind: 'seven_day', percentUsed: 92, resetsAt: inHours(50) },
    ],
    cost: { usd: 4.83 },
  })
  const ui = await $.ui.mount(CELLS)
  const fills = (await ui.findAll({ key: 'fill' } as any)).map((f: any) => [f.props.width, f.props.backgroundColor])
  expect(fills).toEqual([['12%', '#3fb95040'], ['92%', '#f8514959'], ['28%', '#3fb95040']])
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts).toContain('279k of 1M')
  // Outlined, which on the desktop also rounds it, and in the full text color.
  const cell: any = await ui.find({ key: 'five_hour' } as any)
  expect([cell?.props.borderStyle, cell?.props.borderColor]).toEqual(['single', '#8b949eb3'])
  for (const label of [/^5h$/, /^Week$/, /^Context$/, /^279k of 1M$/]) {
    const text: any = await ui.find({ type: 'Text', text: label })
    expect(text?.props.color).toBe('text')
    expect(text?.props.dimColor).toBeFalsy()
  }
  expect(texts).toContain('≈$4.83')
  expect(texts.filter(t => /^resets /.test(t)).length).toBe(1)
  await ui.unmount()
})

test('a cell shows the forecast instead of the reset when it runs out first', async ($, on) => {
  STORE(on)
  ENGINE(on, { rateLimits: [{ kind: 'five_hour', percentUsed: 50, resetsAt: inHours(4) }] })
  const ui = await $.ui.mount(CELLS)
  const detail: any = await ui.find({ type: 'Text', text: /^full ~/ })
  expect(detail?.props.color).toBe('warning')
  expect(await ui.find({ type: 'Text', text: /^resets / })).toBeUndefined()
  await ui.unmount()
})

test('cells shorten as the window narrows, then wrap', async ($, on) => {
  STORE(on)
  ENGINE(on, {
    context: { tokens: 279000, window: 1000000, percent: 28 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 28, resetsAt: inHours(1) },
      { kind: 'seven_day', percentUsed: 21, resetsAt: inHours(100) },
    ],
    cost: { usd: 4.83 },
  })
  let ui = await $.ui.mount(bodyColumns(73))
  let texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts).toContain('Week')
  expect(texts).toContain('Context')
  expect(texts).toContain('Opus 5.5')
  expect(texts.some(t => /^\d+%\/day/.test(t))).toBe(true)
  expect(texts.some(t => t.startsWith('279k'))).toBe(true)
  await ui.unmount()

  // Rows, and what they hold, down to a width where only one cell fits in each.
  const rows = async (n: number) => {
    ui = await $.ui.mount(bodyColumns(n))
    const count = []
    for (let i = 0; await ui.find({ key: `row-${i}` } as any); i++) count.push(i)
    expect((await ui.findAll({ key: 'fill' } as any)).length).toBe(3)
    texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    for (const figure of ['5h', '28%', '21%', '≈$4.83']) expect(texts).toContain(figure)
    await ui.unmount()
    return count.length
  }
  expect(await rows(1)).toBe(1) // not measured yet
  expect(await rows(45)).toBe(1)
  expect(await rows(22)).toBe(2)
  expect(await rows(12)).toBe(4)
  expect(await rows(5)).toBe(4)
})

test('the line wraps between figures where even its shortest form is too wide', async ($, on) => {
  STORE(on)
  ENGINE(on, {
    context: { tokens: 279000, window: 1000000, percent: 28 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 28, resetsAt: inHours(1) }],
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, bodyColumns: 20 } })
  const wrapped = (await ui.findAll({ type: 'Box' })).filter((b: any) => b.props.flexWrap === 'wrap')
  expect(wrapped.length).toBe(1)
  expect(await ui.find({ type: 'Text', text: /^│$/ })).toBeUndefined()
  await ui.unmount()
})

test('the context cell offers Compact, and the terminal keeps the line', async ($, on) => {
  STORE(on)
  let compacted = 0
  on('session.compact', () => (compacted++, { skip: 'test' }) as any)
  ENGINE(on, { context: { tokens: 750000, window: 1000000, percent: 75 } })
  const desk = await $.ui.mount(CELLS)
  await desk.press({ key: 'compact' })
  expect(compacted).toBe(1)
  await desk.unmount()
  const term = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await term.find({ type: 'Text', text: /^◕$/ })).toBeDefined()
  expect(await term.find({ key: 'fill' } as any)).toBeUndefined()
  await term.unmount()
})

test('the band catches up by itself: its own figures mid-step, and another chat\'s', async ($, on) => {
  const clock = mock.clock(on, { now: Date.now() })
  const store = STORE(on)
  let redraws = 0
  let five = 20
  const resetsAt = inHours(1)
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [{ kind: 'five_hour', percentUsed: five, resetsAt }] },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('command.register', () => ({ value: { command: 'usage-band' } }) as any)
  on('session.start', (_$: any, e: any) => ({ cwd: e.cwd }))
  on('ui.invalidate', () => (redraws++, { value: undefined }) as any)
  on('ui.render', ENGINE_DRAWS)
  const shown = async () => {
    const ui = await $.ui.mount(CELLS)
    const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).find(t => /^\d+%/.test(t))
    await ui.unmount()
    return text
  }
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(5_000)
  await clock.advance(5_000)
  redraws = 0
  await clock.advance(5_000)
  expect(redraws).toBe(0) // nothing new, so no flicker

  five = 26
  await clock.advance(5_000)
  expect(redraws).toBe(1)
  expect(await shown()).toContain('26%')

  redraws = 0
  store.set('rateLimits', { at: Date.now() + 1000, limits: [{ kind: 'five_hour', percentUsed: 41, resetsAt, at: Date.now() + 1000 }] })
  await clock.advance(5_000)
  expect(redraws).toBe(1)
  expect(await shown()).toContain('41%')
})

test('the model outlasts the last reply\'s cost, then shortens, then goes', async ($, on) => {
  const cell = { key: 'cost', label: 'Opus 5.6', short: 'Opus', isLabelFirst: true, value: '≈$10.25', details: ['(+$0.63)'] }
  const texts = (columns: number) => {
    const found: string[] = []
    const walk = (n: any): void => {
      if (typeof n === 'string') found.push(n)
      else if (Array.isArray(n)) n.forEach(walk)
      else if (n) walk(n.children ?? n.props?.children)
    }
    walk(drawCells({ Box: 'Box', Text: 'Text' }, [cell], columns))
    return found
  }
  expect(texts(40)).toEqual(['Opus 5.6', '≈$10.25', '(+$0.63)'])
  expect(texts(18)).toEqual(['Opus 5.6', '≈$10.25']) // the desktop's usual width
  expect(texts(14)).toEqual(['Opus', '≈$10.25'])
  expect(texts(9)).toEqual(['≈$10.25'])
})
