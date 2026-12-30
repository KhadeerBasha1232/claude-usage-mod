import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Reply } from '../types'
import { type Cell, drawCells } from './cells'
import { colorFor, compact, pieGlyph, prettyModel, ringSvg, usd } from './format'
import {
  addToHistory, allPoints, appLimits, appSamples, clock, dailyBudget, forecast, HISTORY_KEY, HOUR, isAhead, mergeReadings, NAMES, PERIOD,
  SAVED_KEY, usageFileTime, usedToday, weeklyPeaks, withSaved,
} from './limits'
import type { AppSample, History, Limit, Saved } from './limits'
import { drawPane } from './pane'

// One line above the prompt with every usage figure:
//
//   ◔ 5h 7% resets 1:19 PM  │  ◑ Week 46% resets Sat 2:30 PM  │  ○ Context 16% 164k / 1M  │  Opus 5.5 · ≈$2.14
//
// or, on the desktop, a row of cells that fill up (cells.tsx); and, with /usage-band,
// a pane with the details. The line's rings are SVG on the desktop and pie glyphs
// in the terminal. limits.ts says where the figures come from.

const PANE = 'usage-band'
const replies = atom({ plugin: 'usage-band', key: 'replies' } as const, [], { shape: 'replies-1' })

// Pop-ups when a limit crosses 80% and 95%, and when one resets. Each fires once
// per window, remembered in the store every session shares so two open chats
// don't both show it. The ones worth leaving another app for, 95% and the reset of
// a limit that had an alert, are desktop notifications too.
type Alerts = { fired: string[]; windows: Record<string, number> }
const ALERTS_KEY = 'alerts'
const THRESHOLDS = [95, 80]

async function raiseAlerts($: any, limits: Limit[], now: number, canNotify: boolean) {
  const state = ((await $.store.get(ALERTS_KEY).catch(() => undefined)) ?? { fired: [], windows: {} }) as Alerts
  const notify = async (key: string, text: string) => {
    // Claude Code versions before notifications have no such call.
    if (canNotify) await $.ui.notify(text, { title: 'Claude usage', key })
  }
  let changed = false
  for (const l of limits) {
    if (PERIOD[l.key] == null) continue
    const name = NAMES[l.key] ?? l.label
    const windowId = (at: number) => `${l.key}:${Math.round(at / HOUR)}:`

    // The window we last saw is over: it has reset, whether or not a new one began.
    const prev = state.windows[l.key]
    if (prev != null && prev <= now && (l.resetsAt == null || l.resetsAt > prev + HOUR / 2)) {
      $.ui.toast(`${name} has reset`)
      if (state.fired.some(id => id.startsWith(windowId(prev)))) await notify(`${l.key}-reset`, `${name} has reset`).catch(() => {})
      delete state.windows[l.key]
      changed = true
    }
    if (l.resetsAt == null) continue
    const seen = state.windows[l.key]
    if (seen == null || Math.abs(seen - l.resetsAt) > HOUR / 2) {
      state.windows[l.key] = l.resetsAt
      changed = true
    }

    // Name the window by the reset time first seen for it, so small shifts in an estimate don't re-fire.
    const crossed = THRESHOLDS.find(t => l.pct >= t)
    const id = crossed && `${windowId(state.windows[l.key]!)}${crossed}`
    if (id && !state.fired.includes(id)) {
      const text = `${name} at ${Math.round(l.pct)}% · resets ${clock(l.resetsAt, now)}`
      $.ui.toast(text, { timeoutMs: 8000 })
      if (crossed === 95) await notify(`${l.key}-full`, text).catch(() => {})
      state.fired = [...state.fired, id].slice(-40)
      changed = true
    }
  }
  if (changed) await $.store.set(ALERTS_KEY, state).catch(() => {})
}

// The prompt cache keeps the conversation cheap to send again until it expires.
// Only worth a word when there's a lot to lose, close to the end or after it.
const CACHE_WORTH = 50_000
// How much a chat must have to cache again before sending into it is held to ask.
const BIG_MESSAGE = 100_000
const SEND = 'Send it'
const COMPACT = 'Compact first'
const KEEP = "Don't send yet"
type Cache = { phase: 'soon' | 'expired'; at: number; tokens: number; ttl: string }

function cacheState(usage: any, now: number): Cache | undefined {
  const c = usage.promptCache
  const tokens = c?.recacheTokens ?? 0
  if (c?.expiresAt == null || tokens < CACHE_WORTH) return undefined
  if (c.expiresAt <= now) return { phase: 'expired', at: c.expiresAt, tokens, ttl: c.ttl }
  const lead = (c.ttl === '1h' ? 10 : 1) * 60_000
  return c.expiresAt - now <= lead ? { phase: 'soon', at: c.expiresAt, tokens, ttl: c.ttl } : undefined
}

type Current = { usage: any; now: number; limits: Array<Limit & { fullAt?: number; perDay?: number }>; samples: AppSample[]; history: History; cache?: Cache }

// What the hooks remember between calls, with the settings they read.
type Memory = {
  weeklyReset: string
  showAlerts: boolean
  canNotify: boolean
  showForecast: boolean
  showCache: boolean
  showBudget: boolean
  // This chat's own limits as last seen, and when they were read: known only once
  // they change or a response has just come, since they may have been old when the
  // mod loaded.
  own?: string
  ownAt?: number
  hasNewResponse: boolean
  // The next moment the band changes by itself: a reset, or a forecast lapsing.
  nextChangeAt: number
  isTurnRunning: boolean
  toldCache: number
  queue: Promise<unknown>
}

async function readCurrent($: any, m: Memory): Promise<Current> {
  const now = Date.now()
  const usage = await $.session.usage()
  const limitsNow = usage.rateLimits ?? []
  const seen = JSON.stringify(limitsNow)
  const isNew = m.own !== undefined && seen !== m.own
  if (isNew || (m.hasNewResponse && limitsNow.length && now - (m.ownAt ?? 0) > 60_000)) m.ownAt = now
  m.own = seen
  m.hasNewResponse = false

  const stored = (await $.store.get(SAVED_KEY).catch(() => undefined)) as Saved | undefined
  const { saved, isChanged } = mergeReadings(stored, limitsNow, m.ownAt, now)
  let history = ((await $.store.get(HISTORY_KEY).catch(() => undefined)) ?? {}) as History
  if (isChanged) {
    history = addToHistory(history, saved, now)
    await $.store.set(SAVED_KEY, saved).catch(() => {})
    await $.store.set(HISTORY_KEY, history).catch(() => {})
  }

  const samples = await appSamples($)
  // The daily budget drifts with time alone: look again at least every hour.
  const changes: number[] = [now + HOUR]
  const limits = withSaved(saved, appLimits(samples, now, m.weeklyReset), now).map(l => {
    if (l.resetsAt != null) changes.push(l.resetsAt)
    const f = m.showForecast ? forecast(l, history[l.key] ?? [], now) : undefined
    if (f) changes.push(f.until)
    return { ...l, fullAt: f?.fullAt, perDay: m.showBudget ? dailyBudget(l, now) : undefined }
  })
  m.nextChangeAt = Math.min(Infinity, ...changes.filter(t => t > now))
  if (m.showAlerts) await raiseAlerts($, limits, now, m.canNotify)

  return { usage, now, limits, samples, history, cache: m.showCache && !m.isTurnRunning ? cacheState(usage, now) : undefined }
}

// One at a time, so two redraws close together don't both raise an alert.
function current($: any, m: Memory): Promise<Current> {
  const run = m.queue.then(() => readCurrent($, m))
  m.queue = run.catch(() => {})
  return run
}

async function signature($: any, m: Memory) {
  const now = Date.now()
  const saved = ((await $.store.get(SAVED_KEY).catch(() => undefined)) as Saved | undefined)?.at ?? 0
  const usage = await $.session.usage()
  const cache = m.showCache && !m.isTurnRunning ? cacheState(usage, now) : undefined
  // A five-minute cache runs out after nearly every reply: only the long one gets a pop-up.
  if (cache?.phase === 'soon' && cache.ttl === '1h' && cache.at !== m.toldCache) {
    m.toldCache = cache.at
    $.ui.toast(`Prompt cache expires at ${clock(cache.at, now)}: after that, your next message caches ${compact(cache.tokens)} tokens again`, { timeoutMs: 8000 })
  }
  // This chat's own figures move during a turn, between the events below.
  const own = JSON.stringify([usage.rateLimits, usage.context?.tokens, usage.cost?.usd.toFixed(2)])
  return `${await usageFileTime($)}:${saved}:${now >= m.nextChangeAt}:${cache?.phase}:${cache?.at}:${own}`
}

export const register: Register = (on, options) => {
  // Every extra is on unless its option is set to false.
  const isOn = (name: string) => (options as any)?.[name] !== false
  const showPace = isOn('pace')
  const showCompact = isOn('compact_button')
  const showReplyCost = isOn('reply_cost')
  const hasCells = (options as any)?.look !== 'line'
  const warnBig = isOn('big_message_warning')
  const m: Memory = {
    weeklyReset: String((options as any)?.weekly_reset ?? ''),
    showAlerts: isOn('alerts'),
    canNotify: isOn('notifications'),
    showForecast: isOn('forecast'),
    showCache: isOn('cache_timer'),
    showBudget: isOn('weekly_budget'),
    hasNewResponse: false,
    nextChangeAt: Infinity,
    isTurnRunning: false,
    toldCache: 0,
    queue: Promise.resolve(),
  }

  // What the session had cost when the current reply started.
  let turnStartCost: number | undefined

  on('turn.start', async ($, e, next) => {
    // A subagent's run is part of the reply that started it.
    if ((e as any).agentId == null) {
      m.isTurnRunning = true
      turnStartCost = (await $.session.usage()).cost?.usd
      $.ui.invalidate('ui.render')
    }
    return next(e)
  })

  // Sending into a large chat whose cache has expired uses far more of the limits
  // than usual, so ask first. Only what the person sends themselves is held, and
  // only once per expiry: whatever goes wrong here, sending again goes through.
  let askedFor = 0

  on('prompt.submit', async ($, e, next) => {
    const isTyped = e.origin.kind === 'composer' || e.origin.kind === 'bridge'
    if (!warnBig || !isTyped || e.command || e.isMeta || e.turnId || m.isTurnRunning) return next(e)
    const cache = cacheState(await $.session.usage(), Date.now())
    if (cache?.phase !== 'expired' || cache.tokens < BIG_MESSAGE || cache.at === askedFor) return next(e)
    askedFor = cache.at

    const size = compact(cache.tokens)
    const answer = await $.ui.ask(
      `This chat's cache has expired, so this message processes all ${size} tokens again and uses more of your limits than usual. Send it?`,
      { header: 'Big message', options: [SEND, COMPACT, KEEP] },
    ).catch(() => KEEP)
    if (answer === SEND) return next(e)

    // Once this hook has let go of the message, put its words back in the box, ahead
    // of anything typed since. Compacting has to wait until then too: Claude Code
    // refuses it while a message is held.
    const putBack = async () => {
      const { text } = await $.prompt.read()
      const filled = await $.prompt.fill({ text: text ? `${e.text}\n${text}` : e.text })
      if (!filled.isFilled) $.ui.log(`Your unsent message: ${e.text}`)
    }
    $.clock.after(300, async () => {
      await putBack().catch(() => $.ui.log(`Your unsent message: ${e.text}`))
      if (answer !== COMPACT) return
      const isCompacted = await $.session.compact().then(r => r.skip == null, () => false)
      $.ui.toast(isCompacted ? 'Compacted: your message is ready to send' : "Couldn't compact. Your message is still in the box", { timeoutMs: 8000 })
    })
    const lost = e.attachments?.length ? ' Add its attachments again.' : ''
    return { drop: answer === COMPACT ? `Compacting first. Your message is back in the box to send after.${lost}` : `Not sent. Your message is back in the box: send it again to go ahead.${lost}` }
  }).catch(($, e, next) => next(e))

  // Check every 5 seconds whether anything the band shows has
  // changed, and redraw only then: a redraw rebuilds the rings, which flickers
  // on the desktop. What can change without an event: this chat's own figures in the
  // middle of a long step, the app's usage file, the exact figures another chat
  // saved, the prompt cache, and time passing.
  let lastSignature = ''

  on('session.start', async ($, e, next) => {
    try {
      await $.command.register({ name: 'usage-band', description: 'Show your plan usage, history, context and costs in a pane', immediate: true })
    } catch {}
    try {
      m.own = JSON.stringify((await $.session.usage()).rateLimits ?? [])
    } catch {}
    lastSignature = await signature($, m).catch(() => '')
    $.clock.every(5_000, async () => {
      if ((await signature($, m)) === lastSignature) return
      // Read here too, so alerts still come while the band isn't being drawn.
      await current($, m).catch(() => {})
      lastSignature = await signature($, m)
      $.ui.invalidate('ui.render')
    })
    return next(e)
  })

  // Pushed by the engine after each turn and whenever a limit moves a point.
  on('session.measure', async ($, e, next) => {
    $.ui.invalidate('ui.render')
    return next(e)
  })

  // Mid-turn, each tool call follows a fresh model response, so the context
  // figure has moved: redraw then too instead of waiting for the turn to end, and
  // before the call runs, since one can take minutes.
  on('tool.call', async ($, e, next) => {
    m.hasNewResponse = true
    $.ui.invalidate('ui.render')
    const result = await next(e)
    $.ui.invalidate('ui.render')
    return result
  })

  on('turn.complete', async ($, e, next) => {
    if ((e as any).agentId == null) {
      m.isTurnRunning = false
      m.hasNewResponse = e.reason === 'answer'
      const cost = (await $.session.usage()).cost?.usd
      if (cost != null && turnStartCost != null && cost > turnStartCost) {
        const reply: Reply = { at: Date.now(), cost: cost - turnStartCost, output: e.usage?.output_tokens }
        await update($, replies, list => [...list, reply].slice(-50)).catch(() => {})
      }
    }
    $.ui.invalidate('ui.render')
    return next(e)
  })

  on('command.run', { command: 'usage-band' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: 'Usage' }).catch(() => undefined)
    const { limits, usage, now } = await current($, m)
    const lines = limits.map(l => [
      `${NAMES[l.key] ?? l.label}: ${Math.round(l.pct)}% used`,
      l.resetsAt != null ? `resets ${l.isEstimate ? 'about ' : ''}${clock(l.resetsAt, now)}` : '',
      l.perDay != null ? `about ${l.perDay}% a day lasts until then` : '',
      l.fullAt != null ? `at this pace, full about ${clock(l.fullAt, now)}` : '',
    ].filter(Boolean).join(' · '))
    if (usage.context?.percent != null) lines.push(`Context: ${usage.context.percent}% full`)
    if (usage.cost?.usd != null) lines.push(`This session: ${usd(usage.cost.usd)}`)
    // The summary is for the person, so it stays out of the model's context.
    return { text: opened?.isPlaced ? 'Usage pane opened.' : lines.join('\n') || 'Usage appears after the first reply.', isTextDisplayOnly: true }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { now, limits, samples, history, usage, cache } = await current($, m)
    const breakdown = (await $.session.usage({ breakdown: 'summary' }).catch(() => undefined))?.context.breakdown
    const weekly = limits.find(l => l.key === 'seven_day')
    // The history ends with the reading the limits above show.
    const points = (kind: 'five_hour' | 'seven_day') => {
      const l = limits.find(l => l.key === kind)
      return [...allPoints(history, samples, kind), ...(l?.readAt != null ? [[l.readAt, l.pct] as [number, number]] : [])]
        .sort((x, y) => x[0] - y[0])
    }
    const expiresAt = usage.promptCache?.expiresAt
    return drawPane($.ui.resolve(e), e, {
      now,
      limits: limits.map(l => ({ ...l, today: usedToday(l, points('seven_day'), now) })),
      fiveHour: points('five_hour'),
      weeks: weekly?.resetsAt != null ? weeklyPeaks(points('seven_day'), weekly.resetsAt, now) : [],
      context: {
        ...usage.context,
        categories: (breakdown?.categories ?? []).filter(c => c.kind === 'used' && c.tokens > 0),
      },
      cache: cache?.phase === 'expired'
        ? `Prompt cache expired: your next message caches ${compact(cache.tokens)} tokens again`
        : expiresAt != null && expiresAt > now ? `Prompt cache lasts until ${clock(expiresAt, now)} unless you send something` : undefined,
      replies: await read($, replies),
      cost: usage.cost?.usd,
    })
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // A survey owns the band while it's up.
    if (e.props.hasSurvey) return next(e)

    const { now, usage, limits, cache } = await current($, m)
    const lastReplyCost = (await read($, replies).catch(() => [])).at(-1)?.cost
    const ctx = usage.context
    const cost = usage.cost?.usd
    let model = ""
    try {
      model = prettyModel(await $.session.model())
    } catch {}

    type Segment = { key: string; label: string; pct: number; details: string[]; ahead?: boolean; notes?: string[]; budget?: string[]; tooltip: string } // tooltip: the ring's screen-reader label
    const segments: Segment[] = []

    for (const l of limits) {
      const tilde = l.isEstimate ? "~" : ""
      let details: string[] = []
      if (l.resetsAt != null) {
        // The time it resets at: just the time today, with the day when it's later.
        details = [`resets ${tilde}${clock(l.resetsAt, now)}`, `↻ ${tilde}${clock(l.resetsAt, now)}`]
      } else if (l.key === "five_hour") {
        details = ["starts on your next message", "next message"]
      }
      const ahead = showPace && (isAhead(l, now) || l.fullAt != null)
      const notes = l.fullAt != null ? [`full ~${clock(l.fullAt, now)}`] : undefined
      const budget = l.perDay != null ? [`${l.perDay}%/day left`, `${l.perDay}%/day`] : undefined
      const tooltip = [
        `${NAMES[l.key] ?? l.label}: ${Math.round(l.pct)}% used`,
        l.resetsAt != null ? `resets ${l.isEstimate ? "about " : ""}${clock(l.resetsAt, now)}` : "",
        l.fullAt != null ? `at this pace, full about ${clock(l.fullAt, now)}` : ahead ? "using it faster than the window is passing" : "",
      ].filter(Boolean).join(" · ")
      segments.push({ key: l.key, label: l.label, pct: l.pct, details, ahead, notes, budget, tooltip })
    }

    if (ctx?.percent != null) {
      const tokens = ctx.tokens != null ? `${compact(ctx.tokens)} / ${compact(ctx.window)}` : ""
      const cacheNotes = !cache ? undefined
        : cache.phase === "expired" ? ["cache expired", "cold"]
        : [`cache until ${clock(cache.at, now)}`, `cache ${clock(cache.at, now)}`]
      const tooltip = `Context window: ${ctx.percent}% full${ctx.tokens != null ? ` · ${ctx.tokens.toLocaleString()} of ${ctx.window.toLocaleString()} tokens` : ""}`
      segments.push({ key: "context", label: "Context", pct: ctx.percent, details: tokens ? [tokens] : [], notes: cacheNotes, tooltip })
    }
    // Offer to compact once the context is nearly full.
    const offerCompact = showCompact && (ctx?.percent ?? 0) > 70

    const els = $.ui.resolve(e) as any
    const { Box, Text } = els

    if (!segments.length) {
      return (
        <Box paddingX={1} width="100%" justifyContent="center">
          <Text dimColor>Usage appears after the first reply</Text>
        </Box>
      )
    }

    const replyCost = showReplyCost && lastReplyCost != null && lastReplyCost >= 0.005 ? ` (+$${lastReplyCost.toFixed(2)})` : ""
    const SHORT_LABELS: Record<string, string> = { Week: "Wk", Context: "Ctx" }
    if (hasCells && e.surface === "desktop") {
      const cells: Cell[] = limits.map(l => {
        const at = l.resetsAt != null ? `${l.isEstimate ? "~" : ""}${clock(l.resetsAt, now)}` : undefined
        const value = `${Math.round(l.pct)}%${showPace && l.fullAt == null && isAhead(l, now) ? " ⚠" : ""}`
        // Running out first, then the daily share while there's enough left to spread.
        const details = l.fullAt != null ? [`full ~${clock(l.fullAt, now)}`, `full ~${clock(l.fullAt, now).replace(/\s?[ap]\.?m\.?$/i, "")}`, "⚠"]
          : l.perDay != null && l.pct < 90 ? [`${l.perDay}%/day left`, `${l.perDay}%/day`]
          : at ? [`resets ${at}`, at]
          : l.key === "five_hour" ? ["next message"] : []
        return { key: l.key, label: l.label, short: SHORT_LABELS[l.label], pct: l.pct, value, details, isWarning: l.fullAt != null }
      })
      if (ctx?.percent != null) {
        cells.push({
          key: "context", label: "Context", short: SHORT_LABELS.Context, pct: ctx.percent, value: `${ctx.percent}%`,
          details: cache?.phase === "expired" ? ["cache expired", "cold"]
            : cache ? [`cache until ${clock(cache.at, now)}`, `cache ${clock(cache.at, now)}`]
            : ctx.tokens != null ? [`${compact(ctx.tokens)} of ${compact(ctx.window)}`, compact(ctx.tokens)] : [],
          isWarning: cache != null,
          onCompact: offerCompact ? () => { $.session.compact().catch(() => {}) } : undefined,
        })
      }
      if (cost != null) cells.push({ key: "cost", label: model, short: model.split(" ")[0], isLabelFirst: true, value: usd(cost), details: replyCost ? [replyCost.trim()] : [] })
      return drawCells(els, cells, e.props.bodyColumns ?? 200)
    }

    // Show everything, always, on one line. To fit a narrow window, write
    // "resets" as "↻" (the time stays), then tighten the spacing, then shorten
    // the labels ("Wk", "Ctx") and the token count; every figure stays. Where even
    // that is too wide, wrap between figures, without the dividers.
    const costText = cost != null ? `${usd(cost)}${replyCost}` : ""
    type Plan = { detail: number; gap: number; short: boolean }
    const labelFor = (s: Segment, p: Plan) => (p.short ? SHORT_LABELS[s.label] ?? s.label : s.label)
    const detailFor = (s: Segment, p: Plan) =>
      s.key === "context" ? (p.short ? s.details[0]?.replace(/ \/ /, "/") : s.details[0]) : s.details[p.detail]
    const noteFor = (s: Segment, p: Plan) => (p.detail ? s.notes?.[1] : undefined) ?? s.notes?.[0]
    const budgetFor = (s: Segment, p: Plan) => s.budget?.[p.detail]
    const tailFor = (p: Plan) => [model, costText].filter(Boolean).join(p.short ? "·" : " · ")
    const width = (p: Plan) => {
      const sepWidth = 1 + 2 * p.gap
      const segs = segments.reduce((sum, s, i) => {
        const detail = detailFor(s, p) ?? "", note = noteFor(s, p) ?? "", budget = budgetFor(s, p) ?? ""
        return sum + (i ? sepWidth : 0) + 2 + labelFor(s, p).length + 1 + `${Math.round(s.pct)}%`.length + (s.ahead ? 2 : 0) + (detail ? 1 + detail.length : 0) + (note ? 1 + note.length : 0) + (budget ? 1 + budget.length : 0)
      }, 0)
      const tail = tailFor(p)
      return segs + (offerCompact ? "Compact".length + 1 : 0) + (tail ? sepWidth + tail.length : 0) + 2
    }
    const cols = e.props.bodyColumns ?? 200
    const plans: Plan[] = [
      { detail: 0, gap: 2, short: false },
      { detail: 1, gap: 2, short: false },
      { detail: 1, gap: 1, short: false },
      { detail: 1, gap: 1, short: true },
    ]
    const fitting = plans.find(p => width(p) <= cols)
    const plan = fitting ?? plans[plans.length - 1]!
    const GAP = plan.gap
    const tail = tailFor(plan)

    const Svg = e.surface === "desktop" ? els.Svg : undefined
    // A quiet grey divider; dimColor alone tints oddly on some surfaces.
    const sep = (key: string) => <Text key={key} color="#6e7681">│</Text>

    const { Button } = els
    const parts: any[] = []
    segments.forEach((s, i) => {
      const color = colorFor(s.pct)
      const detail = detailFor(s, plan), note = noteFor(s, plan), budget = budgetFor(s, plan)
      const ring = Svg
        ? <Svg key="ring" source={ringSvg(s.pct)} alt={s.tooltip} width={12} height={12} />
        : <Text key="ring" color={color}>{pieGlyph(s.pct)}</Text>
      if (i && fitting) parts.push(sep(`sep-${s.key}`))
      parts.push(
        <Box key={s.key} flexDirection="row" gap={1} flexShrink={0} alignItems="center">
          {ring}
          <Text dimColor>{labelFor(s, plan)}</Text>
          <Text color={color} bold>{`${Math.round(s.pct)}%`}</Text>
          {s.ahead ? <Text key="ahead" color="yellow">⚠</Text> : null}
          {note ? <Text key="note" color="yellow">{note}</Text> : null}
          {detail ? <Text dimColor>{detail}</Text> : null}
          {budget ? <Text key="budget" dimColor>{budget}</Text> : null}
          {s.key === "context" && offerCompact && Button
            ? <Button key="compact" label="Compact" plain onPress={() => { $.session.compact().catch(() => {}) }} />
            : null}
        </Box>,
      )
    })
    if (tail) {
      if (fitting) parts.push(sep("sep-tail"))
      parts.push(<Text key="tail" dimColor>{tail}</Text>)
    }

    return (
      <Box flexDirection="row" flexWrap={fitting ? "nowrap" : "wrap"} justifyContent="center" alignItems="center" width="100%" columnGap={fitting ? GAP : 2} rowGap={0} paddingX={1}>
        {parts}
      </Box>
    )
  })
}
