// How the band and the pane write figures.

export function colorFor(pct: number) {
  if (pct >= 90) return 'red'
  if (pct >= 70) return 'yellow'
  return 'green'
}

const RING_HEX: Record<string, string> = { green: '#3fb950', yellow: '#d29922', red: '#f85149' }

// A small progress ring for the desktop, which draws SVG. It's drawn as a plain
// image: an interactive one reloads, and flickers, every time the band redraws.
export function ringSvg(pct: number) {
  const r = 5.5
  const c = 2 * Math.PI * r
  const on = (Math.max(0, Math.min(pct, 100)) / 100) * c
  const stroke = RING_HEX[colorFor(pct)]!
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14">` +
    `<circle cx="7" cy="7" r="${r}" fill="none" stroke="#8b949e" stroke-opacity="0.3" stroke-width="2"/>` +
    `<circle cx="7" cy="7" r="${r}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" ` +
    `stroke-dasharray="${on.toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 7 7)"/>` +
    `</svg>`
  )
}

// The terminal can't draw SVG, so it gets a pie glyph.
export function pieGlyph(pct: number) {
  if (pct < 12.5) return '○'
  if (pct < 37.5) return '◔'
  if (pct < 62.5) return '◑'
  if (pct < 87.5) return '◕'
  return '●'
}

export function compact(n: number) {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `${Math.round(n / 1000)}k`
  return `${n}`
}

export function prettyModel(id: string) {
  const m = id.replace(/\[.*\]$/, '').match(/claude-([a-z]+)-(\d+)(?:-(\d+))?/)
  if (!m?.[1]) return id
  const name = m[1].charAt(0).toUpperCase() + m[1].slice(1)
  return m[3] && m[3].length <= 2 ? `${name} ${m[2]}.${m[3]}` : `${name} ${m[2]}`
}

// A cost estimate, always marked as one: on a subscription it isn't a charge.
export function usd(amount: number) {
  return `≈$${amount.toFixed(2)}`
}
