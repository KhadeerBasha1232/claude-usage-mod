import { colorFor } from './format'

// The band as a row of cells on the desktop, each filled as far as its figure has
// got, like a battery. Every cell shows one detail, the one that matters most now;
// the rest is in the pane.

export type Cell = {
  key: string
  label: string
  short?: string
  // The label says something of its own (the model), so it outlasts the details, and
  // goes only where the value alone fits.
  isLabelFirst?: boolean
  // Absent on the cell for the model and cost, which has nothing to fill.
  pct?: number
  value: string
  // Longest first; the first that fits is drawn, or none.
  details?: string[]
  isWarning?: boolean
  onCompact?: () => void
}

const TINT: Record<string, string> = { green: '#3fb95040', yellow: '#d2992259', red: '#f8514959' }
const EMPTY = '#8b949e24'
// An outline, so neighbouring cells don't read as one bar. It's also what makes the
// desktop round a Box, and pad it, which a cell this low has no room for.
const OUTLINE = { borderStyle: 'single', borderColor: '#8b949eb3', paddingX: 0, paddingY: 0 }

// The desktop's letters are narrower than the cells widths are counted in.
const LETTER = 0.96

const GAP = 0.5
const PAD = 0.75

type Fitted = { cell: Cell; label: string; detail?: string; hasButton?: boolean }

function fit(cell: Cell, room: number): Fitted | undefined {
  const fits = (label: string, more = 0) =>
    ([label, cell.value].filter(Boolean).join(' ').length + more) * LETTER <= room
  const labels = [cell.label, ...(cell.short != null ? [cell.short] : []), ...(cell.isLabelFirst ? [''] : [])]
  if (cell.onCompact) {
    for (const label of labels) if (fits(label, 9)) return { cell, label, hasButton: true }
  }
  // A shorter detail before a shorter label, and either before no detail.
  for (const label of labels) {
    for (const detail of cell.details ?? []) if (fits(label, 1 + detail.length)) return { cell, label, detail }
    if (cell.isLabelFirst && fits(label)) return { cell, label }
  }
  for (const label of labels) if (fits(label)) return { cell, label }
  return undefined
}

// The cells in as few rows as their bare figures fit in: one, or in a narrow window
// two, down to a cell a row. Narrower than that, the text is cut inside its cell.
function layOut(cells: Cell[], columns: number): Fitted[][] {
  for (let rows = 1; ; rows++) {
    const perRow = Math.ceil(cells.length / rows)
    const lines: Fitted[][] = []
    let isFitting = true
    for (let i = 0; i < cells.length; i += perRow) {
      const line = cells.slice(i, i + perRow)
      const room = (columns - GAP * (line.length - 1)) / line.length - 2 * PAD
      lines.push(line.map(cell => {
        const fitted = fit(cell, room)
        if (!fitted) isFitting = false
        return fitted ?? { cell, label: cell.isLabelFirst ? '' : cell.short ?? cell.label }
      }))
    }
    if (isFitting || perRow === 1) return lines
  }
}

export function drawCells(els: any, cells: Cell[], columns: number) {
  const { Box, Text, Button } = els
  // The desktop says 1 until it has measured the band.
  const lines = layOut(cells, columns > 1 ? columns : 200)

  return (
    <Box flexDirection="column" width="100%" gap="xs">
      {lines.map((line, i) => (
        <Box key={`row-${i}`} flexDirection="row" flexWrap="nowrap" width="100%" gap={GAP}>
          {line.map(({ cell, label, detail, hasButton }) => (
            <Box key={cell.key} {...OUTLINE} position="relative" overflow="hidden" flexGrow={1} flexShrink={1} minWidth={0} width={`${Math.floor(100 / line.length)}%`} backgroundColor={EMPTY}>
              {cell.pct != null
                ? <Box key="fill" position="absolute" top={0} bottom={0} left={0} width={`${Math.round(Math.max(0, Math.min(cell.pct, 100)))}%`} backgroundColor={TINT[colorFor(cell.pct)]} />
                : null}
              <Box key="text" position="relative" flexDirection="row" justifyContent="space-between" alignItems="center" width="100%" gap={GAP} paddingX={PAD}>
                <Box key="figure" flexDirection="row" gap={GAP} flexShrink={0}>
                  {label ? <Text color="text">{label}</Text> : null}
                  <Text color="text" bold tabular>{cell.value}</Text>
                </Box>
                {hasButton && Button
                  ? <Button key="compact" label="Compact" plain onPress={cell.onCompact} />
                  : detail
                    ? <Text key="detail" color={cell.isWarning ? 'warning' : 'text'} bold={cell.isWarning} wrap="truncate-end">{detail}</Text>
                    : null}
              </Box>
            </Box>
          ))}
        </Box>
      ))}
    </Box>
  )
}
