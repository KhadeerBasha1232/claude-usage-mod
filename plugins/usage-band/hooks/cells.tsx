import { colorFor } from './format'

// The band as a row of cells on the desktop, each filled as far as its figure has
// got, like a battery. Every cell shows one detail, the one that matters most now;
// the rest is in the pane.

export type Cell = {
  key: string
  label: string
  short?: string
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
const LETTER = 0.88

const GAP = 0.5
const PAD = 0.75

function fit(cell: Cell, room: number) {
  const size = (label: string, detail = '') =>
    ([label, cell.value, detail].filter(Boolean).join(' ').length + (cell.onCompact ? 9 : 0)) * LETTER
  const labels = [cell.label, ...(cell.short != null ? [cell.short] : [])]
  // A shorter detail before a shorter label, and either before no detail.
  for (const details of [cell.details ?? [], ['']]) {
    for (const label of labels) {
      for (const detail of details) if (size(label, detail) <= room) return { label, detail }
    }
  }
  return undefined
}

// The row of cells, or undefined where even bare figures don't fit.
export function drawCells(els: any, cells: Cell[], columns: number) {
  const { Box, Text, Button } = els
  const room = (columns - GAP * (cells.length - 1)) / cells.length - 2 * PAD
  const fitted = cells.map(cell => ({ cell, text: fit(cell, room) }))
  if (fitted.some(f => !f.text)) return undefined

  return (
    <Box flexDirection="row" flexWrap="nowrap" width="100%" gap={GAP}>
      {fitted.map(({ cell, text }) => (
        <Box key={cell.key} {...OUTLINE} position="relative" overflow="hidden" flexGrow={1} flexShrink={1} width={`${Math.floor(100 / cells.length)}%`} backgroundColor={EMPTY}>
          {cell.pct != null
            ? <Box key="fill" position="absolute" top={0} bottom={0} left={0} width={`${Math.round(Math.max(0, Math.min(cell.pct, 100)))}%`} backgroundColor={TINT[colorFor(cell.pct)]} />
            : null}
          <Box key="text" position="relative" flexDirection="row" justifyContent="space-between" alignItems="center" width="100%" gap={GAP} paddingX={PAD}>
            <Box key="figure" flexDirection="row" gap={GAP} flexShrink={0}>
              {text!.label ? <Text color="text">{text!.label}</Text> : null}
              <Text color="text" bold tabular>{cell.value}</Text>
            </Box>
            {cell.onCompact && Button
              ? <Button key="compact" label="Compact" plain onPress={cell.onCompact} />
              : text!.detail
                ? <Text key="detail" color={cell.isWarning ? 'warning' : 'text'} bold={cell.isWarning} wrap="truncate-end">{text!.detail}</Text>
                : null}
          </Box>
        </Box>
      ))}
    </Box>
  )
}
