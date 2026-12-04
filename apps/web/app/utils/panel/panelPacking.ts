import { layoutPanel, placedBounds, PANEL_RAIL, VCUT_STRIP_WIDTH, type PanelPlacement, type PanelSettings, type PanelSourceLayout } from './panelLayout.ts'

type Rect = { x: number; y: number; width: number; height: number }
const EPS = 0.000001
const contains = (a: Rect, b: Rect) => a.x <= b.x + EPS && a.y <= b.y + EPS && a.x + a.width >= b.x + b.width - EPS && a.y + a.height >= b.y + b.height - EPS
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width - EPS && b.x < a.x + a.width - EPS && a.y < b.y + b.height - EPS && b.y < a.y + a.height - EPS

/** Full-length scoring can support an edge only if it clears every other PCB. */
const scoredSupports = (rect: Rect, rectangles: Rect[]) => [
  [0, rect.x], [0, rect.x + rect.width], [1, rect.y], [1, rect.y + rect.height],
].filter(([axis, value]) => rectangles.every(other => axis === 0
  ? value! <= other.x + EPS || value! >= other.x + other.width - EPS
  : value! <= other.y + EPS || value! >= other.y + other.height - EPS)).length

/** Bounded MaxRects search. Preserve each board's orientation and copy identity. */
export const packPanel = (sources: PanelSourceLayout[], settings: Omit<PanelSettings, 'columns'>): PanelPlacement[] => {
  if (sources.some(({ bounds }) => ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0)) throw new Error('Boards need finite, positive dimensions for packing.')
  const column = layoutPanel(sources, { ...settings, columns: 1 }) // Shared input limits.
  const gap = settings.separation === 'vcuts' ? VCUT_STRIP_WIDTH : settings.gap
  const margin = (settings.railWidth ?? PANEL_RAIL) + (settings.separation === 'vcuts' ? 0 : gap)
  const items = sources.flatMap((source, index) => Array.from({ length: source.quantity }, () => ({ source: index, width: source.bounds.width + gap, height: source.bounds.height + gap })))
    .map((item, index) => ({ ...item, index }))
  const orders = [
    [...items].sort((a, b) => b.width * b.height - a.width * a.height || b.height - a.height || a.index - b.index),
    [...items].sort((a, b) => b.height - a.height || b.width - a.width || a.index - b.index),
    [...items].sort((a, b) => b.width - a.width || b.height - a.height || a.index - b.index),
  ]
  const minimum = Math.max(...items.map(item => item.width)), maximum = items.reduce((sum, item) => sum + item.width, 0)
  const height = items.reduce((sum, item) => sum + item.height, 0)
  const widths = new Set<number>([minimum, maximum])
  for (let i = 0; i <= 64; i++) widths.add(minimum + (maximum - minimum) * i / 64)
  for (const order of orders) {
    let width = 0
    for (const item of order) { width += item.width; if (width >= minimum) widths.add(width) }
  }
  const ranked = (placements: PanelPlacement[]) => {
    const bounds = placements.map(p => placedBounds(sources[p.source]!.bounds, p))
    const width = Math.max(...bounds.map(b => b.x + b.width)) + margin
    const height = Math.max(...bounds.map(b => b.y + b.height)) + margin
    return { area: width * height, longest: Math.max(width, height), placements }
  }
  // MaxRects may stack even in its widest bin. Always evaluate these valid
  // strip layouts explicitly so the heuristic cannot reject a feasible panel.
  let best = [ranked(column), ranked(layoutPanel(sources, { ...settings, columns: items.length }))]
    .sort((a, b) => a.area - b.area || a.longest - b.longest)[0]!
  for (const width of widths) for (const order of orders) {
    let free: Rect[] = [{ x: 0, y: 0, width, height }]
    const rectangles: Rect[] = []
    let fits = true
    for (const item of order) {
      const choices = free.filter(rect => rect.width + EPS >= item.width && rect.height + EPS >= item.height)
        .sort((a, b) => Math.min(a.width - item.width, a.height - item.height) - Math.min(b.width - item.width, b.height - item.height) || a.y - b.y || a.x - b.x)
      const space = choices[0]
      if (!space) { fits = false; break }
      const placed = { x: space.x, y: space.y, width: item.width, height: item.height }
      rectangles[item.index] = placed
      free = free.flatMap(rect => {
        if (!overlaps(rect, placed)) return [rect]
        const pieces: Rect[] = []
        if (placed.x > rect.x + EPS) pieces.push({ ...rect, width: placed.x - rect.x })
        if (placed.y > rect.y + EPS) pieces.push({ ...rect, height: placed.y - rect.y })
        if (placed.x + placed.width < rect.x + rect.width - EPS) pieces.push({ ...rect, x: placed.x + placed.width, width: rect.x + rect.width - placed.x - placed.width })
        if (placed.y + placed.height < rect.y + rect.height - EPS) pieces.push({ ...rect, y: placed.y + placed.height, height: rect.y + rect.height - placed.y - placed.height })
        return pieces
      }).filter((rect, index, all) => !all.some((other, j) => j !== index && contains(other, rect) && (!contains(rect, other) || j < index)))
    }
    if (!fits) continue
    const boards = rectangles.map(rect => ({ ...rect, width: rect.width - gap, height: rect.height - gap }))
    if (settings.separation === 'vcuts' && boards.some(rect => scoredSupports(rect, boards) < 2)) continue
    const w = Math.max(...boards.map(rect => rect.x + rect.width)) + 2 * margin
    const h = Math.max(...boards.map(rect => rect.y + rect.height)) + 2 * margin
    const area = w * h, longest = Math.max(w, h)
    if (area > best.area + EPS || Math.abs(area - best.area) < EPS && longest >= best.longest - EPS) continue
    best = { area, longest, placements: items.map(item => ({ source: item.source, x: boards[item.index]!.x + margin - sources[item.source]!.bounds.x, y: boards[item.index]!.y + margin - sources[item.source]!.bounds.y, rotation: 0 })) }
  }
  return best.placements
}
