import type { BoardPackage } from './boardPackage'
export type PlacementSide = 'front' | 'back'
export type PlacementBounds = BoardPackage['bounds']
export type PlacementRegion = PlacementBounds & { id: string; name: string; side: PlacementSide }
export type Placement = { cellSize: number; regions: PlacementRegion[] }
export const defaultPlacement = (): Placement => ({ cellSize: 5, regions: [] })
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
export const containsPlacement = (outer: PlacementBounds, inner: PlacementBounds) => inner.width > 0 && inner.height > 0 && inner.x >= outer.x - 1e-8 && inner.y >= outer.y - 1e-8 && inner.x + inner.width <= outer.x + outer.width + 1e-8 && inner.y + inner.height <= outer.y + outer.height + 1e-8
export const validatePlacement = (value: unknown, bounds: PlacementBounds): Placement => {
  const p = value as Placement
  if (!p || !finite(p.cellSize) || p.cellSize < .5 || p.cellSize > 1000 || !Array.isArray(p.regions) || p.regions.length > 100) throw new Error('Invalid placement guides.')
  const names = new Set<string>(), ids = new Set<string>()
  for (const region of p.regions) {
    if (!region || !['front', 'back'].includes(region.side) || typeof region.id !== 'string' || !region.id || ids.has(region.id) || typeof region.name !== 'string' || !region.name.trim() || region.name.length > 80 || /^[A-Z]+[1-9]\d*(?:\s*[:-]\s*[A-Z]+[1-9]\d*)?$/i.test(region.name.replace(/\s/g, '')) || !['x','y','width','height'].every(key => finite(region[key as keyof PlacementBounds])) || !containsPlacement(bounds, region)) throw new Error('Invalid placement region. Use a unique name and a rectangle inside the board bounds.')
    const name = `${region.side}:${region.name.trim().toLowerCase()}`
    if (names.has(name)) throw new Error('Region names must be unique on each side.')
    names.add(name); ids.add(region.id)
  }
  return p
}
export const placementColumn = (index: number): string => {
  let text = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) text = String.fromCharCode(65 + (n - 1) % 26) + text
  return text
}
export const placementGrid = (bounds: PlacementBounds, placement: Placement, side: PlacementSide) => {
  if (!['front','back'].includes(side)) throw new Error('Invalid board side.')
  // Limit both dimensions and total cells, while retaining a regular physical scale.
  let cellSize = placement.cellSize
  while (Math.ceil(bounds.width / cellSize) * Math.ceil(bounds.height / cellSize) > 400 || Math.max(Math.ceil(bounds.width / cellSize), Math.ceil(bounds.height / cellSize)) > 40) cellSize *= 2
  const columns = Math.ceil(bounds.width / cellSize), rows = Math.ceil(bounds.height / cellSize)
  const cells = Array.from({ length: columns * rows }, (_, index) => {
    const col = index % columns, row = Math.floor(index / columns)
    const width = Math.min(cellSize, bounds.width - col * cellSize), height = Math.min(cellSize, bounds.height - row * cellSize)
    const x = side === 'back' ? bounds.x + bounds.width - col * cellSize - width : bounds.x + col * cellSize
    const y = bounds.y + row * cellSize
    return { ref: `${placementColumn(col)}${row + 1}`, bounds: { x, y, width, height }, center: { x: x + width / 2, y: y + height / 2 } }
  })
  return { side, cellSize, bounds: { ...bounds }, columns, rows, cells, regions: placement.regions.filter(region => region.side === side).map(region => ({ ...region })), coordinateSystem: 'Millimetres in canonical PCB coordinates. Cell labels follow the viewed side: columns left to right, rows top to bottom. Back view reflects X; Y is unchanged. Partial edge cells use their actual centres. Artwork x/y is its canonical top-left, including on the back.' }
}
export const resolvePlacement = (bounds: PlacementBounds, placement: Placement, reference: string, side: PlacementSide, width: number, height: number): PlacementBounds => {
  if (!finite(width) || !finite(height) || width <= 0 || height <= 0 || typeof reference !== 'string') throw new Error('Invalid placement size or reference.')
  const grid = placementGrid(bounds, placement, side)
  const normalized = reference.trim().toUpperCase().replace(/\s/g, '')
  const range = normalized.match(/^([A-Z]+[1-9]\d*)[:-]([A-Z]+[1-9]\d*)$/)
  let target: PlacementBounds | undefined, containment = false
  if (range) {
    const a = grid.cells.find(cell => cell.ref === range[1]), b = grid.cells.find(cell => cell.ref === range[2])
    if (a && b) target = { x: Math.min(a.bounds.x, b.bounds.x), y: Math.min(a.bounds.y,b.bounds.y), width: Math.max(a.bounds.x+a.bounds.width,b.bounds.x+b.bounds.width)-Math.min(a.bounds.x,b.bounds.x), height: Math.max(a.bounds.y+a.bounds.height,b.bounds.y+b.bounds.height)-Math.min(a.bounds.y,b.bounds.y) }
    containment = true
  } else {
    target = grid.cells.find(cell => cell.ref === normalized)?.bounds
    if (!target) { target = grid.regions.find(region => region.name.trim().toLowerCase() === reference.trim().toLowerCase()); containment = true }
  }
  if (!target) throw new Error('Unknown placement cell, range, or region. Inspect the grid first.')
  const result = { x: target.x + (target.width-width)/2, y: target.y + (target.height-height)/2, width, height }
  if ((containment && !containsPlacement(target,result)) || !containsPlacement(bounds,result)) throw new Error('The graphic does not fit the target range, region, or board bounds.')
  return result
}
