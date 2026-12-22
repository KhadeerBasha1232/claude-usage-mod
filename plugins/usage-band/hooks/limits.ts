// Where the usage figures come from: the app's own usage file, the exact figures
// Claude Code reports, the history the band keeps, and the forecast made from it.

export const HOUR = 3_600_000
export const FIVE_HOURS = 5 * HOUR
export const WEEK = 7 * 24 * HOUR
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

export type Limit = { key: string; label: string; pct: number; resetsAt?: number; isEstimate?: boolean; readAt?: number }
export type AppSample = { t: number; org?: string; u: { fh?: number; sd?: number } }

export function clock(at: number, now: number) {
  const d = new Date(at)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (d.toDateString() === new Date(now).toDateString()) return time
  return `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
}

// The next moment matching a weekly time such as "Sat 14:30", "saturday 2:30 pm"
// or "Sat 2pm", in local time; undefined when the text doesn't read as one.
function nextConfiguredReset(text: string, now: number) {
  const m = text.trim().toLowerCase().match(/^([a-z]{3})[a-z]*\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/)
  if (!m) return undefined
  const day = DAYS.indexOf(m[1] ?? '')
  let hour = Number(m[2])
  const minute = Number(m[3] ?? 0)
  if (day < 0 || minute > 59) return undefined
  if (m[4]) {
    if (hour < 1 || hour > 12) return undefined
    hour = (hour % 12) + (m[4] === 'pm' ? 12 : 0)
  } else if (hour > 23) {
    return undefined
  }
  const at = new Date(now)
  at.setHours(hour, minute, 0, 0)
  at.setDate(at.getDate() + ((day - at.getDay() + 7) % 7))
  if (at.getTime() <= now) at.setDate(at.getDate() + 7)
  return at.getTime()
}

// The weekly figure falls back to near zero when its window resets, somewhere
// between the reading before the drop and the one after. The app only samples
// while it's open, so that gap can be days: each drop gives a window the reset
// fell in, and since the reset repeats weekly, overlapping the windows of every
// drop narrows it down. A time is only given once that's within a few hours.
const DETECT_PRECISION = 3 * HOUR

function nextDetectedReset(samples: AppSample[], now: number) {
  const windows: Array<[number, number]> = []
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1]!.u.sd, cur = samples[i]!.u.sd
    if (prev != null && cur != null && prev - cur >= 5 && cur <= prev / 2) {
      windows.push([samples[i - 1]!.t, samples[i]!.t])
    }
  }
  if (!windows.length) return undefined

  // Start from the latest drop and narrow it with the earlier ones, each moved
  // forward by whole weeks; one that doesn't overlap is ignored.
  let [lo, hi] = windows[windows.length - 1]!
  for (const [l, h] of windows.slice(0, -1)) {
    const shift = Math.round((hi - h) / WEEK) * WEEK
    const nlo = Math.max(lo, l + shift), nhi = Math.min(hi, h + shift)
    if (nlo <= nhi) [lo, hi] = [nlo, nhi]
  }
  if (hi - lo > DETECT_PRECISION) return undefined

  const resetAt = (lo + hi) / 2
  return resetAt + Math.ceil((now - resetAt) / WEEK) * WEEK
}

// The current 5-hour window started where the latest run of non-zero readings
// began: after a zero reading, a drop, or a gap longer than a window.
function fiveHourStart(samples: AppSample[]) {
  let i = samples.length - 1
  if (!(samples[i]?.u.fh! > 0)) return undefined
  while (i > 0) {
    const prev = samples[i - 1]!, cur = samples[i]!
    const restarted = !(prev.u.fh! > 0) || prev.u.fh! > cur.u.fh! || cur.t - prev.t > FIVE_HOURS
    if (restarted) {
      // A zero reading shortly before is the closest we have to the first message.
      return !(prev.u.fh! > 0) && cur.t - prev.t < 30 * 60_000 ? prev.t : cur.t
    }
    i--
  }
  return samples[0]!.t
}

const USAGE_FILE = 'plan-usage-history.json'

// Where the desktop app keeps its usage samples. On Windows that is
// %LOCALAPPDATA%\Claude-Data\<app id>\ in current versions and
// %APPDATA%\Claude\ in older ones; ~/Library/Application Support/Claude on
// macOS, ~/.config/Claude on Linux. An update can leave an old copy behind, so
// the most recently written file wins.
async function usageFilePath($: any): Promise<string> {
  const appData = await $.env.get('APPDATA').catch(() => undefined)
  if (appData) {
    const legacy = `${appData}\\Claude\\${USAGE_FILE}`
    const paths = [legacy]
    const local = await $.env.get('LOCALAPPDATA').catch(() => undefined)
    if (local) {
      const root = `${local}\\Claude-Data`
      const entries: any[] = await $.fs.list(root).catch(() => [])
      for (const e of entries) if (e.kind === 'dir') paths.push(`${root}\\${e.name}\\${USAGE_FILE}`)
    }
    let best = legacy, bestAt = -1
    for (const path of paths) {
      const at = await $.fs.stat(path).then((s: any) => s.mtimeMs, () => -1)
      if (at > bestAt) [best, bestAt] = [path, at]
    }
    return best
  }
  const home = await $.env.get('HOME').catch(() => undefined)
  if (!home) throw new Error('no home directory')
  for (const dir of [`${home}/Library/Application Support/Claude`, `${home}/.config/Claude`]) {
    if (await $.fs.exists(`${dir}/${USAGE_FILE}`)) return `${dir}/${USAGE_FILE}`
  }
  throw new Error('no usage file')
}

export async function usageFileTime($: any): Promise<number> {
  try {
    return (await $.fs.stat(await usageFilePath($))).mtimeMs
  } catch {
    return 0
  }
}

// The app's readings for the current account: the file can hold several accounts'.
export async function appSamples($: any): Promise<AppSample[]> {
  try {
    const json = JSON.parse(await $.fs.read(await usageFilePath($)))
    const all: AppSample[] = (json.samples ?? []).filter((s: AppSample) => s && s.u)
    const org = all[all.length - 1]?.org
    return all.filter(s => s.org === org)
  } catch {
    return []
  }
}

export function appLimits(samples: AppSample[], now: number, weeklyReset: string): Limit[] {
  const last = samples[samples.length - 1]
  if (!last) return []
  const limits: Limit[] = []

  if (last.u.fh != null) {
    const start = fiveHourStart(samples)
    const resetsAt = start != null ? start + FIVE_HOURS : undefined
    const isExpired = resetsAt == null || resetsAt <= now
    limits.push({
      key: 'five_hour',
      label: '5h',
      pct: isExpired ? 0 : last.u.fh,
      resetsAt: isExpired ? undefined : resetsAt,
      isEstimate: true,
      readAt: last.t,
    })
  }

  if (last.u.sd != null) {
    const configured = weeklyReset ? nextConfiguredReset(weeklyReset, now) : undefined
    const resetsAt = configured ?? nextDetectedReset(samples, now)
    // A reading from before the last weekly reset belongs to the old week.
    const isStale = resetsAt != null && last.t < resetsAt - WEEK
    limits.push({
      key: 'seven_day',
      label: 'Week',
      pct: isStale ? 0 : last.u.sd,
      resetsAt,
      isEstimate: configured == null,
      readAt: last.t,
    })
  }

  return limits
}

// The newest exact figures any chat got from Claude Code, kept in the store every
// session on this machine shares: Claude Code only reports them in some sessions,
// and only after a reply, so the others borrow them. `at` on a limit is when it
// was read; figures saved by 3.7 and earlier only have the one on the whole.
export type Reading = { kind: string; percentUsed: number; resetsAt?: string; at?: number }
export type Saved = { at: number; limits: Reading[] }
export const SAVED_KEY = 'rateLimits'
export const PERIOD: Record<string, number> = { five_hour: FIVE_HOURS, seven_day: WEEK }
export const LABELS: Record<string, string> = { five_hour: '5h', seven_day: 'Week', spend_limit: 'Spend' }
export const NAMES: Record<string, string> = { five_hour: '5-hour limit', seven_day: 'Weekly limit', spend_limit: 'Spend limit' }
const ORDER = ['five_hour', 'seven_day', 'spend_limit']
const rank = (kind: string) => (ORDER.indexOf(kind) + 100) % 100

// Two reset times this close name the same window.
const SAME_WINDOW = HOUR / 2

// Puts this chat's own figures together with the shared ones, keeping the newer
// of each. A chat's figures are as old as its last reply, so an idle chat's can be
// hours behind. `ownAt` is when they were read, when that is known; when it isn't
// (the mod just loaded), the later window wins, and within one window the higher
// figure, since usage only grows until the reset.
export function mergeReadings(saved: Saved | undefined, own: Reading[], ownAt: number | undefined, now: number): { saved: Saved; isChanged: boolean } {
  const limits = [...(saved?.limits ?? [])]
  let isChanged = false
  for (const o of own) {
    const i = limits.findIndex(l => l.kind === o.kind)
    const s = limits[i]
    if (s) {
      const readAt = s.at ?? saved?.at ?? 0
      const shift = o.resetsAt && s.resetsAt ? Date.parse(o.resetsAt) - Date.parse(s.resetsAt) : 0
      const isNewer =
        Math.abs(shift) > SAME_WINDOW ? shift > 0 : ownAt != null ? ownAt > readAt : o.percentUsed > s.percentUsed
      if (!isNewer) continue
    }
    const next: Reading = { kind: o.kind, percentUsed: o.percentUsed, resetsAt: o.resetsAt, at: ownAt ?? now }
    if (s) limits[i] = next
    else limits.push(next)
    isChanged = true
  }
  return { saved: { at: isChanged ? now : saved?.at ?? 0, limits }, isChanged }
}

// Exact reset times win over estimated ones. The percentage is the newest reading
// of the current window: the saved one, or the app's if it's newer, or zero when
// the window has reset since either was taken.
export function withSaved(saved: Saved, app: Limit[], now: number): Limit[] {
  const kinds = [...new Set([...app.map(a => a.key), ...saved.limits.map(l => l.kind)])].sort((a, b) => rank(a) - rank(b))
  const out: Limit[] = []
  for (const kind of kinds) {
    const a = app.find(l => l.key === kind)
    const s = saved.limits.find(l => l.kind === kind)
    if (!s) {
      if (a) out.push(a)
      continue
    }
    const label = LABELS[kind] ?? kind
    const readAt = s.at ?? saved.at
    const reset = s.resetsAt ? Date.parse(s.resetsAt) : undefined
    if (reset == null) {
      out.push(a ?? { key: kind, label, pct: s.percentUsed, readAt })
      continue
    }
    if (reset <= now && kind !== 'seven_day') {
      // The window is over, and an exact reset says nothing about the next one:
      // only a reading the app took since then does.
      if (a?.readAt != null && a.readAt >= reset) out.push(a)
      else if (kind === 'five_hour') out.push({ key: kind, label, pct: 0 })
      continue
    }
    // A passed weekly reset moves on by whole weeks.
    const resetsAt = reset > now ? reset : reset + Math.ceil((now - reset) / WEEK) * WEEK
    const windowStart = resetsAt - (PERIOD[kind] ?? WEEK)
    const newest = [
      { pct: s.percentUsed, at: readAt },
      ...(a?.readAt != null ? [{ pct: a.pct, at: a.readAt }] : []),
    ]
      .filter(r => r.at >= windowStart)
      .sort((x, y) => y.at - x.at)[0]
    out.push({ key: kind, label, pct: newest?.pct ?? 0, resetsAt, readAt: newest?.at })
  }
  return out
}

// Exact readings over time, shared by every session: [when, percent] by limit.
export type Point = [number, number]
export type History = Record<string, Point[]>
export const HISTORY_KEY = 'history'
const FINE = 26 * HOUR // every reading for about a day, then one per 3 hours
const KEEP = 5 * WEEK

export function addToHistory(history: History, saved: Saved, now: number): History {
  const out: History = { ...history }
  for (const l of saved.limits) {
    if (PERIOD[l.kind] == null || l.at == null) continue
    const points = out[l.kind] ?? []
    const last = points[points.length - 1]
    // An unchanged figure is worth a point only every five minutes.
    if (last && (l.at <= last[0] || (l.percentUsed === last[1] && l.at - last[0] < 5 * 60_000))) continue
    const all: Point[] = [...points, [l.at, l.percentUsed]]
    out[l.kind] = all.filter(([t], i) => {
      if (now - t > KEEP) return false
      const next = all[i + 1]
      return now - t < FINE || !next || Math.floor(next[0] / (3 * HOUR)) !== Math.floor(t / (3 * HOUR))
    })
  }
  return out
}

// How far back each limit's pace is measured, the least time that says anything
// about it, and how long after the last reading a forecast still stands.
const PACE: Record<string, { back: number; least: number; fresh: number }> = {
  five_hour: { back: HOUR, least: 10 * 60_000, fresh: HOUR / 2 },
  seven_day: { back: 48 * HOUR, least: 12 * HOUR, fresh: 24 * HOUR },
}

// When the limit runs out if use goes on at its recent pace, and until when that
// can be shown; undefined when it lasts until the reset, or there's too little to
// go on. The window's start counts as a reading of zero.
export function forecast(l: Limit, points: Point[], now: number): { fullAt: number; until: number } | undefined {
  const pace = PACE[l.key], period = PERIOD[l.key]
  if (!pace || !period || l.resetsAt == null || l.readAt == null || l.pct < 10 || l.pct >= 100) return undefined
  const start = l.resetsAt - period, readAt = l.readAt
  let base: Point = [start, 0]
  for (const p of points) if (p[0] > start && p[0] <= readAt - pace.back && p[1] <= l.pct) base = p
  const span = readAt - base[0]
  if (span < pace.least || l.pct <= base[1]) return undefined
  const fullAt = readAt + ((100 - l.pct) * span) / (l.pct - base[1])
  const until = Math.min(fullAt, readAt + pace.fresh)
  return fullAt < l.resetsAt && now < until ? { fullAt, until } : undefined
}

// Using a limit faster than its window is passing: at least 20% used, and more
// than 15 points ahead of the share of the window that has gone by.
export function isAhead(l: Limit, now: number) {
  const period = PERIOD[l.key]
  if (l.resetsAt == null || period == null || l.pct < 20) return false
  const elapsed = Math.min(1, Math.max(0, 1 - (l.resetsAt - now) / period))
  return l.pct / 100 > elapsed + 0.15
}

// What's left of the weekly limit, spread evenly over the days to its reset, in
// whole percent a day, rounded down. Nothing on the last day: all of it is left for
// today.
export function dailyBudget(l: Limit, now: number): number | undefined {
  if (l.key !== 'seven_day' || l.resetsAt == null) return undefined
  const days = (l.resetsAt - now) / (24 * HOUR)
  return days > 1 ? Math.floor(Math.max(0, 100 - l.pct) / days) : undefined
}

// How much of the weekly limit went since midnight; undefined when the last reading
// before midnight is too old to say.
export function usedToday(l: Limit, points: Point[], now: number): number | undefined {
  if (l.key !== 'seven_day' || l.resetsAt == null) return undefined
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  const start = l.resetsAt - WEEK
  if (start >= midnight) return l.pct
  const before = points.filter(([t]) => t >= start && t <= midnight).at(-1)
  return before && midnight - before[0] < 12 * HOUR ? Math.max(0, l.pct - before[1]) : undefined
}

// The highest figure seen in each of the last weeks, newest first. Weeks are cut
// at the known reset time; one with no reading is left out.
export function weeklyPeaks(points: Point[], resetsAt: number, now: number, weeks = 5) {
  const out: Array<{ start: number; peak: number }> = []
  for (let i = 0; i < weeks; i++) {
    const end = resetsAt - i * WEEK, start = end - WEEK
    const inWeek = points.filter(([t]) => t >= start && t < end && t <= now).map(p => p[1])
    if (inWeek.length) out.push({ start, peak: Math.max(...inWeek) })
  }
  return out
}

// The band's history and the app's samples as one line of points.
export function allPoints(history: History, samples: AppSample[], kind: 'five_hour' | 'seven_day'): Point[] {
  const field = kind === 'five_hour' ? 'fh' : 'sd'
  const app = samples.flatMap((s): Point[] => (s.u[field] != null ? [[s.t, s.u[field]!]] : []))
  return [...app, ...(history[kind] ?? [])].sort((a, b) => a[0] - b[0])
}
