import type { Reply } from '../types'
import { clock, FIVE_HOURS, HOUR, type Limit, NAMES, type Point } from './limits'
import { colorFor, compact, usd } from './format'

// The details pane: each limit with its forecast, the last day of 5-hour usage,
// the past weeks, what fills the context, and what recent replies cost.

export type PaneData = {
  now: number
  limits: Array<Limit & { fullAt?: number; perDay?: number; today?: number }>
  fiveHour: Point[]
  weeks: Array<{ start: number; peak: number }>
  context?: { tokens?: number; window: number; percent?: number; categories: Array<{ name: string; tokens: number }> }
  cache?: string
  replies: Reply[]
  cost?: number
}

const DAY = 24 * HOUR
const BLUE = '#338ced'
const BLOCKS = '▁▂▃▄▅▆▇█'

// The day's readings as separate runs: the line breaks where the limit reset (the
// figure fell) and where nothing was read for a whole window.
function runs(points: Point[], now: number) {
  const out: Point[][] = []
  for (const p of points.filter(([t]) => t > now - DAY && t <= now)) {
    const run = out[out.length - 1], last = run?.[run.length - 1]
    if (run && last && p[1] >= last[1] && p[0] - last[0] < FIVE_HOURS) run.push(p)
    else out.push([p])
  }
  return out
}

function dayChart(points: Point[], now: number) {
  const W = 480, H = 96, PAD = 5
  const x = (t: number) => (PAD + ((t - (now - DAY)) / DAY) * (W - 2 * PAD)).toFixed(1)
  const y = (pct: number) => (H - PAD - (Math.min(pct, 100) / 100) * (H - 2 * PAD)).toFixed(1)
  const grid = [0, 50, 100]
    .map(p => `<line x1="0" x2="${W}" y1="${y(p)}" y2="${y(p)}" stroke="#8b949e" stroke-opacity="0.3" stroke-width="1"/>`)
    .join('')
  const lines = runs(points, now)
    .map(run => {
      const [first] = run
      if (run.length === 1 && first) return `<circle cx="${x(first[0])}" cy="${y(first[1])}" r="4" fill="${BLUE}"/>`
      const d = run.map(([t, p]) => `${x(t)},${y(p)}`).join(' ')
      return `<polyline points="${d}" fill="none" stroke="${BLUE}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`
    })
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${grid}${lines}</svg>`
}

// The same day in text: the highest reading of each half hour, "·" for none.
function dayBlocks(points: Point[], now: number, columns: number) {
  const n = Math.max(12, Math.min(48, columns))
  const peaks: Array<number | undefined> = Array(n).fill(undefined)
  for (const [t, p] of points) {
    const i = Math.floor(((t - (now - DAY)) / DAY) * n)
    if (i >= 0 && i < n) peaks[i] = Math.max(peaks[i] ?? 0, p)
  }
  return peaks.map(p => (p == null ? '·' : BLOCKS[Math.min(7, Math.floor((p / 100) * 8))])).join('')
}

export function drawPane(els: any, e: any, data: PaneData) {
  const { Box, Text, Svg } = els
  const { now } = data
  const isTerminal = e.surface === 'terminal'
  const columns = e.props.bodyColumns ?? 60
  const day = data.fiveHour.filter(([t]) => t > now - DAY && t <= now)
  const peak = Math.max(0, ...day.map(p => p[1]))

  const bar = (key: string, pct: number, color: string) => (
    <Box key={key} width="100%" height={isTerminal ? 1 : 0.3} backgroundColor={isTerminal ? 'userMessageBackground' : 'promptBorder'}>
      <Box width={`${Math.round(Math.max(0, Math.min(pct, 100)))}%`} height="100%" backgroundColor={color} />
    </Box>
  )
  const row = (key: string, left: string, right: string, isBold = false) => (
    <Box key={key} flexDirection="row" justifyContent="space-between" gap={2}>
      <Text bold={isBold}>{left}</Text>
      <Text dimColor={!isBold} bold={isBold}>{right}</Text>
    </Box>
  )
  const section = (key: string, title: string, ...children: any[]) => (
    <Box key={key} flexDirection="column" gap={isTerminal ? 0 : 0.5}>
      <Text bold>{title}</Text>
      {children}
    </Box>
  )

  const categories = data.context?.categories ?? []
  const contextTotal = categories.reduce((sum, c) => sum + c.tokens, 0)
  const parts: any[] = []

  if (data.limits.length) {
    parts.push(
      section('limits', 'Plan limits', ...data.limits.map(l => (
        <Box key={l.key} flexDirection="column">
          {row('head', NAMES[l.key] ?? l.label, `${Math.round(l.pct)}%`, true)}
          {bar('bar', l.pct, colorFor(l.pct))}
          <Text key="reset" dimColor>
            {l.resetsAt != null
              ? `Resets ${l.isEstimate ? 'about ' : ''}${clock(l.resetsAt, now)}`
              : l.key === 'five_hour' ? 'Starts on your next message' : 'Reset time not known yet'}
          </Text>
          {l.perDay != null ? <Text key="budget" dimColor>{`About ${l.perDay}% a day lasts until then${l.today != null ? ` · ${Math.round(l.today)}% used today` : ''}`}</Text> : null}
          {l.fullAt != null ? <Text key="full" color="yellow">{`⚠ At this pace, full about ${clock(l.fullAt, now)}`}</Text> : null}
        </Box>
      ))),
    )
  }

  if (day.length) {
    const alt = `5-hour limit over the last 24 hours, highest reading ${Math.round(peak)}%`
    parts.push(
      section('day', '5-hour limit, last 24 hours',
        Svg && !isTerminal
          ? <Svg key="chart" source={dayChart(data.fiveHour, now)} alt={alt} />
          : <Text key="chart" color={BLUE}>{dayBlocks(data.fiveHour, now, columns)}</Text>,
        <Text key="scale" dimColor>{`Highest ${Math.round(peak)}%${isTerminal ? '' : ' · lines at 0, 50 and 100%'}`}</Text>,
      ),
    )
  }

  if (data.weeks.length) {
    parts.push(
      section('weeks', 'Weekly limit, highest reading per week', ...data.weeks.map((w, i) => (
        <Box key={`week-${i}`} flexDirection="column">
          {row('head', `Week of ${new Date(w.start).toLocaleDateString([], { month: 'short', day: 'numeric' })}`, `${Math.round(w.peak)}%`)}
          {bar('bar', w.peak, BLUE)}
        </Box>
      ))),
    )
  }

  if (data.context?.tokens != null) {
    const shown = [...categories].sort((a, b) => b.tokens - a.tokens).slice(0, 8)
    parts.push(
      section('context', `Context, ${compact(data.context.tokens)} of ${compact(data.context.window)} (${data.context.percent ?? 0}%)`,
        ...shown.map((c, i) => (
          <Box key={`cat-${i}`} flexDirection="column">
            {row('head', c.name, compact(c.tokens))}
            {bar('bar', (c.tokens / contextTotal) * 100, BLUE)}
          </Box>
        )),
        data.cache ? <Text key="cache" dimColor>{data.cache}</Text> : null,
      ),
    )
  }

  if (data.cost != null) {
    parts.push(
      section('cost', `This session, ${usd(data.cost)}`,
        ...data.replies.slice(-10).reverse().map((r, i) =>
          row(`reply-${i}`, clock(r.at, now), `${usd(r.cost)}${r.output != null ? ` · ${compact(r.output)} tokens written` : ''}`)),
        <Text key="note" dimColor>Estimated at API list prices. On a subscription, usage inside your plan isn't billed.</Text>,
      ),
    )
  }

  return (
    <Box flexDirection="column" gap={isTerminal ? 1 : 2} padding={1}>
      {parts.length ? parts : <Text dimColor>Usage appears after the first reply</Text>}
    </Box>
  )
}
