import ClipperLib from 'clipper-lib'
import { ShapeUtils } from 'three/src/extras/ShapeUtils.js'
import { Vector2 } from 'three/src/math/Vector2.js'
import type { Artwork } from './artwork'
import type { BoardPackage, CopperZone } from './boardPackage'

export type GoldRegion = { path: string; bounds: { x: number; y: number; width: number; height: number } }
export type GoldExportRegions = { copper: Point[][]; mask: Point[][] }
type Point = { X: number; Y: number }
const SCALE = 100000
const CLEARANCE_MM = 0.25
const COPPER_MARGIN_MM = 0.1
export const COPPER_PREVIEW_COLOR = '#bd7353'
const toPoint = (x: number, y: number): Point => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) })

// Board-package geometry and Live Paint regions are closed M/L/Z polygons.
// Reject anything else rather than approximating manufacturing geometry.
export const polygonRings = (path: string): Point[][] => {
  const rings: Point[][] = []
  const token = /[MmLlZz]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi
  const tokens = path.match(token) ?? []
  if (path.replace(token, '').replace(/[\s,]/g, '')) throw new Error('ENIG requires polygon geometry.')
  let command = '', current = { x: 0, y: 0 }, ring: Point[] = []
  for (let index = 0; index < tokens.length;) {
    const next = tokens[index]!
    if (/^[MmLlZz]$/.test(next)) { command = next; index++ }
    if (/^z$/i.test(command)) {
      if (ring.length < 3) throw new Error('ENIG requires a closed polygon region.')
      rings.push(ring)
      current = { x: ring[0]!.X / SCALE, y: ring[0]!.Y / SCALE }
      ring = []; command = ''
      continue
    }
    if (!/^[MmLl]$/.test(command) || index + 1 >= tokens.length || /^[MmLlZz]$/.test(tokens[index]!)) throw new Error('ENIG requires a closed polygon region.')
    const x = Number(tokens[index++]!), y = Number(tokens[index++]!)
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('ENIG has invalid coordinates.')
    const relative = command === command.toLowerCase()
    current = { x: x + (relative ? current.x : 0), y: y + (relative ? current.y : 0) }
    if (/^m$/i.test(command)) { ring = []; command = relative ? 'l' : 'L' }
    ring.push(toPoint(current.x, current.y))
  }
  if (ring.length) throw new Error('ENIG requires a closed polygon region.')
  if (!rings.length) throw new Error('ENIG requires a simple vector region.')
  return rings
}

export const goldItemRings = (item: Artwork): Point[][] => {
  if (!item.gold) return []
  const { bounds, path } = item.gold
  const sourceCenterX = bounds.x + bounds.width / 2
  const sourceCenterY = bounds.y + bounds.height / 2
  const targetCenterX = item.x + item.width / 2
  const targetCenterY = item.y + item.height / 2
  const scale = Math.min(item.width / bounds.width, item.height / bounds.height)
  const angle = item.rotation * Math.PI / 180
  const cos = Math.cos(angle), sin = Math.sin(angle)
  return polygonRings(path).map((ring) => ring.map(({ X, Y }) => {
    const x = (X / SCALE - sourceCenterX) * scale
    const y = (Y / SCALE - sourceCenterY) * scale
    return toPoint(targetCenterX + x * cos - y * sin, targetCenterY + x * sin + y * cos)
  }))
}

const clip = (subject: Point[][], other: Point[][], operation: number): Point[][] => {
  const clipper = new ClipperLib.Clipper()
  clipper.AddPaths(subject, ClipperLib.PolyType.ptSubject, true)
  clipper.AddPaths(other, ClipperLib.PolyType.ptClip, true)
  const result: Point[][] = []
  clipper.Execute(operation, result, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd)
  return result
}
const unionCopper = (shapes: Point[][][]): Point[][] => {
  const clipper = new ClipperLib.Clipper()
  for (const shape of shapes) {
    for (const { outer, holes } of goldContours(shape)) {
      clipper.AddPaths([outer, ...holes], ClipperLib.PolyType.ptSubject, true)
    }
  }
  const result: Point[][] = []
  clipper.Execute(ClipperLib.ClipType.ctUnion, result, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero)
  return result
}
const expand = (rings: Point[][], distance: number): Point[][] => {
  if (!rings.length) return []
  const offset = new ClipperLib.ClipperOffset(2, 0.0005 * SCALE)
  offset.AddPaths(rings, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon)
  const result: Point[][] = []
  offset.Execute(result, distance * SCALE)
  return result
}
const area = (rings: Point[][]) => rings.reduce((sum, ring) => sum + Math.abs(ClipperLib.Clipper.Area(ring)), 0)

const goldContours = (rings: Point[][]): ClipperLib.ExPolygons => {
  const clipper = new ClipperLib.Clipper()
  clipper.AddPaths(rings, ClipperLib.PolyType.ptSubject, true)
  const tree = new ClipperLib.PolyTree()
  clipper.Execute(ClipperLib.ClipType.ctUnion, tree, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd)
  return ClipperLib.JS.PolyTreeToExPolygons(tree)
}

const copperWindowFits = (rings: Point[][], copper: Point[][]) =>
  copper.length > 0 && area(clip(
    expand(goldContours(rings).flatMap(({ outer, holes }) => [outer, ...holes]), COPPER_MARGIN_MM),
    copper,
    ClipperLib.ClipType.ctDifference
  )) <= 1

export const createCopperWindowCheck = (paths: string[]) => {
  const copper = unionCopper(paths.filter(Boolean).map(polygonRings))
  const checked = new Map<string, boolean>()
  return (path: string) => {
    if (!checked.has(path)) checked.set(path, copperWindowFits(polygonRings(path), copper))
    return checked.get(path)!
  }
}

// Gerber clear polarity would erase native copper and mask inside a cutout.
// Triangulate the filled area into dark-only regions so the opening is untouched.
const solidGoldRegions = (polygons: ClipperLib.ExPolygons): Point[][] => polygons.flatMap(({ outer, holes }) => {
  if (!holes.length) return [outer]
  const all = [...outer, ...holes.flat()]
  const vertices = (ring: Point[]) => ring.map(({ X, Y }) => new Vector2(X / SCALE, Y / SCALE))
  const faces = ShapeUtils.triangulateShape(vertices(outer), holes.map(vertices))
  if (faces.length > 16384) throw new Error('This ENIG cutout is too complex to export safely.')
  const triangles = faces.map(face => face.map(index => all[index]!))
  const expected = Math.abs(ClipperLib.Clipper.Area(outer)) - area(holes)
  const actual = area(triangles)
  if (!triangles.length || Math.abs(actual - expected) > Math.max(10000, expected * 0.00001)) {
    throw new Error('This ENIG cutout could not be converted to safe copper geometry.')
  }
  return triangles
})

const visibleOpenings = (artwork: Artwork[], side: string) => {
  const byId = new Map(artwork.map((item) => [item.id, item]))
  const visible = (item: Artwork): boolean => {
    const seen = new Set<string>()
    let current: Artwork | undefined = item
    while (current && !seen.has(current.id)) {
      if (!current.visible) return false
      seen.add(current.id)
      current = current.parentId ? byId.get(current.parentId) : undefined
    }
    return true
  }
  return artwork.filter((item) => item.side === side && item.gold && visible(item))
}
export const validateGoldRegions = (board: BoardPackage, artwork: Artwork[], side: string) => {
  const gold = visibleOpenings(artwork, side)
  if (!gold.length) return { copper: [], mask: [] }
  if (!Array.isArray(board.layers[`${side}-copper`]) || !Array.isArray(board.layers[`${side}-mask`])) {
    throw new Error('ENIG requires copper and solder-mask geometry from a current board import.')
  }
  const outline = polygonRings(board.outline)
  const drills = [board.holes, ...(board.layers[`${side}-blind-drill`] ?? [])].filter(Boolean).map(polygonRings)
  const copper = (board.layers[`${side}-copper`] ?? []).map(polygonRings)
  const mask = (board.layers[`${side}-mask`] ?? []).map(polygonRings)
  const copperSurface = gold.some(item => item.gold?.copperOnly) ? unionCopper(copper) : []
  const placed: Point[][] = []
  const result: GoldExportRegions = { copper: [], mask: [] }
  for (const item of gold) {
    const copperOnly = item.gold?.copperOnly
    const zoneId = item.gold?.zoneId
    const material = copperOnly ? 'Exposed copper' : item.gold?.copperTone ? 'Copper' : 'ENIG'
    const rings = goldItemRings(item)
    const polygons = goldContours(rings)
    if (polygons.length !== 1 || !polygons[0]?.outer.length) {
      throw new Error(`${material} layer “${item.name}” needs one enclosed region.`)
    }
    const contours = [polygons[0].outer, ...polygons[0].holes]
    const clearance = expand(contours, CLEARANCE_MM)
    if (area(clip(clearance, outline, ClipperLib.ClipType.ctDifference)) > 1 ||
        drills.some(rings => area(clip(clearance, rings, ClipperLib.ClipType.ctIntersection)) > 1) ||
        mask.some((rings) => rings.length && area(clip(clearance, rings, ClipperLib.ClipType.ctIntersection)) > 1) ||
        area(clip(clearance, placed, ClipperLib.ClipType.ctIntersection)) > 1) {
      throw new Error(`${material} layer “${item.name}” is within ${CLEARANCE_MM} mm of a board edge, hole, mask opening, or another exposed region.`)
    }
    if (zoneId) {
      const zone = board.copperZones?.find(zone => zone.side === side && zone.id === zoneId)
      if (!zone || area(clip(contours, polygonRings(zone.path), ClipperLib.ClipType.ctDifference)) > 1) {
        throw new Error(`The filled copper zone for “${item.name}” changed. Reapply the opening in Live Paint.`)
      }
    }
    const nearbyCopper = copper.flatMap((rings, index) => rings.length && area(clip(clearance, rings, ClipperLib.ClipType.ctIntersection)) > 1 ? [index] : [])
    const overlappingCopper = nearbyCopper.filter(index => area(clip(contours, copper[index]!, ClipperLib.ClipType.ctIntersection)) > 1)
    const coveringCopper = overlappingCopper.find(index => area(clip(contours, copper[index]!, ClipperLib.ClipType.ctDifference)) <= 1)
    const exposeExisting = coveringCopper !== undefined && overlappingCopper.length === 1
    if (copperOnly && !copperWindowFits(contours, copperSurface)) {
      throw new Error(`Exposed copper layer “${item.name}” must sit over existing copper with at least ${COPPER_MARGIN_MM} mm of copper around it.`)
    }
    if (!copperOnly && !exposeExisting && nearbyCopper.length) {
      throw new Error(`${material} layer “${item.name}” is within ${CLEARANCE_MM} mm of existing copper. Paint wholly over one continuous copper region or in clear space.`)
    }
    placed.push(...contours)
    const solid = solidGoldRegions(polygons)
    result.mask.push(...solid)
    if (!copperOnly && !exposeExisting) result.copper.push(...solid)
  }
  return result
}

export const goldPath = (rings: Point[][]) => rings.map((ring) => `M${ring.map(({ X, Y }) => `${X / SCALE},${Y / SCALE}`).join(' L')} Z`).join(' ')

// Keep the hover and placement slightly inside the export thresholds. Coordinate
// rounding and polygon offsets must not turn an offered region into an invalid one.
export const zoneOpenings = (board: BoardPackage, artwork: Artwork[], zone: Pick<CopperZone, 'side' | 'path'>): GoldRegion[] => {
  const allowance = 0.01
  const { side } = zone
  const normalized = (path: string) => goldContours(polygonRings(path)).flatMap(({ outer, holes }) => [outer, ...holes])
  const outline = expand(normalized(board.outline), -CLEARANCE_MM - allowance)
  const zoneInterior = expand(normalized(zone.path), -COPPER_MARGIN_MM - allowance)
  const nativeCopper = expand(
    unionCopper((board.layers[`${side}-copper`] ?? []).filter(Boolean).map(polygonRings)),
    -COPPER_MARGIN_MM - allowance
  )
  let region = clip(clip(zoneInterior, nativeCopper, ClipperLib.ClipType.ctIntersection), outline, ClipperLib.ClipType.ctIntersection)
  const blocked = [
    ...[board.holes, ...(board.layers[`${side}-blind-drill`] ?? [])].filter(Boolean).map(normalized),
    ...(board.layers[`${side}-mask`] ?? []).filter(Boolean).map(normalized),
    ...visibleOpenings(artwork, side).flatMap(item =>
      goldContours(goldItemRings(item)).map(({ outer, holes }) => [outer, ...holes]))
  ]
  if (region.length && blocked.length) {
    const clipper = new ClipperLib.Clipper()
    clipper.AddPaths(blocked.flatMap(obstacle => expand(obstacle, CLEARANCE_MM + allowance)), ClipperLib.PolyType.ptSubject, true)
    const keepouts: Point[][] = []
    clipper.Execute(ClipperLib.ClipType.ctUnion, keepouts, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero)
    region = clip(region, keepouts, ClipperLib.ClipType.ctDifference)
  }
  return goldContours(region).map(({ outer, holes }) => {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    for (const { X, Y } of outer) {
      left = Math.min(left, X); top = Math.min(top, Y)
      right = Math.max(right, X); bottom = Math.max(bottom, Y)
    }
    return {
      path: goldPath([outer, ...holes]),
      bounds: { x: left / SCALE, y: top / SCALE, width: (right - left) / SCALE, height: (bottom - top) / SCALE }
    }
  })
}

export const addGerberRegions = (gerber: string, rings: Point[][]): string => {
  if (!rings.length) return gerber
  const format = gerber.match(/%FSLAX(\d)(\d)Y(\d)(\d)\*%/)
  if (!format || !gerber.includes('%MOMM*%') || !/M02\*\s*$/.test(gerber)) throw new Error('ENIG requires millimetre KiCad Gerbers with a supported coordinate format.')
  const integer = Number(format[1]), decimal = Number(format[2])
  if (integer !== Number(format[3]) || decimal !== Number(format[4])) throw new Error('ENIG requires matching X and Y Gerber coordinates.')
  const used = new Set([...gerber.matchAll(/%ADD(\d+)/g)].map((match) => Number(match[1])))
  let aperture = 10
  while (used.has(aperture)) aperture++
  if (aperture > 999) throw new Error('The Gerber has no free aperture for ENIG.')
  const coordinate = (value: number) => {
    const scaled = Math.round(value * 10 ** decimal)
    if (Math.abs(scaled) >= 10 ** (integer + decimal)) throw new Error('ENIG geometry exceeds the Gerber coordinate range.')
    return `${scaled < 0 ? '-' : ''}${String(Math.abs(scaled)).padStart(integer + decimal, '0')}`
  }
  const commands = rings.flatMap((ring) => [
    'G36*',
    ...ring.map(({ X, Y }, index) => `X${coordinate(X / SCALE)}Y${coordinate(-Y / SCALE)}D0${index ? 1 : 2}*`),
    `X${coordinate(ring[0]!.X / SCALE)}Y${coordinate(-ring[0]!.Y / SCALE)}D01*`,
    'G37*'
  ])
  return gerber.replace(/M02\*\s*$/, `%ADD${aperture}C,0.001*%\n%LPD*%\nG01*\nD${aperture}*\n${commands.join('\n')}\nM02*\n`)
}
