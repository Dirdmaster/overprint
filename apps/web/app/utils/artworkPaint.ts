import type { Artwork } from './artwork'
import { createSvgCutouts, closedSvgPaths } from './svgCutouts'
import ClipperLib from 'clipper-lib'
import { goldPath } from './enigPaint'
import { solidPaintColor } from './paintColor'
import { svgPaintParts } from './svgPaintParts'

const shapes = 'path, rect, circle, ellipse, polygon, polyline'
const ns = 'http://www.w3.org/2000/svg'
export type ArtworkPaintHit = { key: string; artworkId: string; index: number; cutout?: string; blocked?: string }

// Mount only validated artwork sources (readArtwork also validates saved projects).
// The browser supplies curve geometry and nested/viewBox transforms. IDs are
// namespaced so private SVG definitions cannot collide with the editor or peers.
export const createArtworkPaint = (host: SVGGElement, artwork: Artwork[], side: string, prefix: string) => {
  const entries = artwork.map(item => {
    const doc = new DOMParser().parseFromString(item.source, 'image/svg+xml')
    let original = [...doc.querySelectorAll<SVGGeometryElement>(shapes)].filter(node => !node.closest('defs, clipPath, mask'))
    const root = document.importNode(doc.documentElement, true) as unknown as SVGSVGElement
    if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${Number(root.getAttribute('width')?.replace(/px$/, ''))} ${Number(root.getAttribute('height')?.replace(/px$/, ''))}`)
    let nodes = [...root.querySelectorAll<SVGGeometryElement>(shapes)].filter(node => !node.closest('defs, clipPath, mask'))
    const ids = new Map([...root.querySelectorAll('[id]'), root].filter(node => node.id).map(node => [node.id, `${prefix}-${item.id}-${node.id}`]))
    for (const node of [root, ...root.querySelectorAll('*')]) {
      if (node.id) node.id = ids.get(node.id)!
      for (const attr of [...node.attributes]) if (attr.value.startsWith('url(#')) node.setAttribute(attr.name, attr.value.replace(/url\(#([^)]*)\)/g, (_, id) => `url(#${ids.get(id) ?? id})`))
    }
    root.setAttribute('x', String(item.x)); root.setAttribute('y', String(item.y))
    root.setAttribute('width', String(item.width)); root.setAttribute('height', String(item.height))
    const group = document.createElementNS(ns, 'g')
    group.setAttribute('transform', `rotate(${item.rotation} ${item.x + item.width / 2} ${item.y + item.height / 2})${side === 'back' ? ` translate(${2 * item.x + item.width} 0) scale(-1 1)` : ''}`)
    group.append(root); host.append(group)
    const unsupported = [...root.querySelectorAll('*'), root].some(node => ['mask', 'clip-path'].some(attr => node.hasAttribute(attr) && node.getAttribute(attr) !== 'none'))
    // Only raw SVGs are partitioned. Editable objects keep their metadata and
    // whole-object fill contract; conversion opts them into region painting.
    if (!unsupported && !item.drawing && !item.vector && !item.text && !item.appearance) {
      const parts = nodes.map(svgPaintParts)
      if (parts.some(Boolean)) {
        nodes.forEach((node, index) => {
          const key = original[index]!.getAttribute('data-overprint-paint-region') ?? `shape:${index}`
          if (!node.hasAttribute('data-overprint-cutout')) {
            node.setAttribute('data-overprint-paint-region', key)
            original[index]!.setAttribute('data-overprint-paint-region', key)
          }
          if (!parts[index]) return
          for (const source of [original[index]!, node]) {
            for (const [part, d] of parts[index]!.entries()) {
              const clone = source.cloneNode(part === 0) as SVGGeometryElement
              clone.setAttribute('d', d)
              clone.setAttribute('data-overprint-paint-region', `${key}:part:${part}`)
              if (part) clone.removeAttribute('id')
              source.before(clone)
            }
            source.remove()
          }
        })
        original = [...doc.querySelectorAll<SVGGeometryElement>(shapes)].filter(node => !node.closest('defs, clipPath, mask'))
        nodes = [...root.querySelectorAll<SVGGeometryElement>(shapes)].filter(node => !node.closest('defs, clipPath, mask'))
      }
    }
    const cutouts = new Map<SVGGeometryElement, ReturnType<typeof createSvgCutouts>>()
    let shapeIndex = 0
    // Inserting faces must not renumber regions already visited during a drag.
    const keys = nodes.map(node => {
      const face = node.getAttribute('data-overprint-cutout')
      return node.getAttribute('data-overprint-paint-region') ?? (face === null ? `shape:${shapeIndex++}` : face === 'true' ? `face:${node.getAttribute('d')}:${node.getAttribute('transform')}` : face)
    })
    return { item, doc, original, nodes, root, group, unsupported, cutouts, keys }
  })
  const hit = (x: number, y: number, includeCutouts = true): ArtworkPaintHit | undefined => {
    // Mirror the artwork renderer's painter order: the last visible shape wins.
    for (const entry of [...entries].reverse()) {
      const viewport = entry.root.getBoundingClientRect()
      if (x < viewport.left || x > viewport.right || y < viewport.top || y > viewport.bottom) continue
      const rootMatrix = entry.root.getScreenCTM(), box = entry.root.viewBox.baseVal
      if (!rootMatrix) continue
      const local = new DOMPoint(x, y).matrixTransform(rootMatrix.inverse())
      if (local.x < box.x || local.x > box.x + box.width || local.y < box.y || local.y > box.y + box.height) continue
      if (entry.unsupported) return { key: `${entry.item.id}:unsupported`, artworkId: entry.item.id, index: 0, blocked: 'Painting clipped or masked SVG graphics is not supported yet.' }
      for (let index = entry.nodes.length - 1; index >= 0; index--) {
        const node = entry.nodes[index]!, style = getComputedStyle(node)
        if (style.fill === 'none' || Number(style.fillOpacity) === 0 || style.visibility !== 'visible') continue
        let hidden = false
        for (let ancestor: Element | null = node; ancestor && ancestor !== host; ancestor = ancestor.parentElement) {
          const css = getComputedStyle(ancestor)
          if (css.display === 'none' || Number(css.opacity) === 0) { hidden = true; break }
        }
        if (hidden) continue
        const matrix = node.getScreenCTM()
        if (!matrix) continue
        const point = new DOMPoint(x, y).matrixTransform(matrix.inverse())
        if (node.isPointInFill(point)) return { key: `${entry.item.id}:${entry.keys[index]}`, artworkId: entry.item.id, index }
        if (!includeCutouts) continue
        if (!entry.cutouts.has(node)) entry.cutouts.set(node, createSvgCutouts(node))
        const cutout = entry.cutouts.get(node)!(point)
        if (cutout) return { key: `${entry.item.id}:${entry.keys[index]}:hole:${cutout}`, artworkId: entry.item.id, index, cutout }
      }
    }
  }
  const sample = (target: ArtworkPaintHit) => {
    if (target.cutout || target.blocked) return
    const entry = entries.find(entry => entry.item.id === target.artworkId)
    const node = entry?.nodes[target.index]
    if (!node || entry?.item.gold || Number(getComputedStyle(node).fillOpacity) !== 1) return
    for (let ancestor: Element | null = node; ancestor && ancestor !== host; ancestor = ancestor.parentElement)
      if (Number(getComputedStyle(ancestor).opacity) !== 1) return
    return solidPaintColor(getComputedStyle(node).fill)
  }
  const recolor = (target: ArtworkPaintHit, color: string) => {
    const entry = entries.find(entry => entry.item.id === target.artworkId)
    const node = entry?.original[target.index]
    if (!entry || !node) return
    if (target.cutout) {
      // Place the new face beneath its original boundary, in the same SVG and
      // transform space. Existing outlines and overlying artwork stay intact.
      const existing = [...node.parentElement!.children].find(candidate => candidate.hasAttribute('data-overprint-cutout') && candidate.getAttribute('d') === target.cutout && candidate.getAttribute('transform') === node.getAttribute('transform'))
      if (existing?.getAttribute('fill') === color) return
      const fill = existing ?? entry.doc.createElementNS(ns, 'path')
      const previous = fill.getAttribute('fill')
      if (!existing) {
        fill.setAttribute('data-overprint-cutout', target.key.slice(entry.item.id.length + 1))
        fill.setAttribute('d', target.cutout)
        fill.setAttribute('fill-rule', 'evenodd')
        fill.setAttribute('stroke', 'none')
        if (node.hasAttribute('transform')) fill.setAttribute('transform', node.getAttribute('transform')!)
        node.before(fill)
      }
      fill.setAttribute('fill', color)
      const source = new XMLSerializer().serializeToString(entry.doc.documentElement)
      if (new TextEncoder().encode(source).length > 2_000_000) {
        if (!existing) fill.remove()
        else if (previous === null) fill.removeAttribute('fill')
        else fill.setAttribute('fill', previous)
      }
      return source
    }
    if (node.getAttribute('fill')?.toLowerCase() === color.toLowerCase()) return
    const previous = node.getAttribute('fill')
    node.setAttribute('fill', color)
    const source = new XMLSerializer().serializeToString(entry.doc.documentElement)
    if (new TextEncoder().encode(source).length > 2_000_000) {
      if (previous === null) node.removeAttribute('fill')
      else node.setAttribute('fill', previous)
    }
    return source
  }
  const goldRegion = (target: ArtworkPaintHit, surface: SVGGElement) => {
    const entry = entries.find(entry => entry.item.id === target.artworkId)
    const node = entry?.nodes[target.index]
    const matrix = node?.getScreenCTM(), parent = surface.getScreenCTM()
    if (!node || !matrix || !parent || !['path', 'rect', 'circle', 'ellipse', 'polygon'].includes(node.localName)) {
      throw new Error('ENIG needs a closed vector region.')
    }
    const transform = parent.inverse().multiply(matrix)
    const scale = Math.max(Math.hypot(transform.a, transform.b), Math.hypot(transform.c, transform.d))
    const path = target.cutout ?? (node.localName === 'path' ? node.getAttribute('d') ?? '' : undefined)
    const contours = path === undefined ? undefined : closedSvgPaths(path)
    if (contours && (!contours.length || contours.length !== (path!.match(/[Mm]/g)?.length ?? 0))) {
      throw new Error('ENIG needs closed vector contours. Close this path before painting it.')
    }
    // Sample each contour independently. Sampling a whole compound path joins
    // unrelated contours and loses the hollow face selected by Live Paint.
    const probes = contours?.map(d => {
      const probe = document.createElementNS(ns, 'path')
      probe.setAttribute('d', d)
      node.parentNode!.append(probe)
      return probe
    }) ?? [node]
    let totalSteps = 0
    let rings: { X: number; Y: number }[][]
    try {
      rings = probes.map(probe => {
        const length = probe.getTotalLength()
        const steps = Math.max(16, Math.ceil(length * scale / 0.03))
        totalSteps += steps
        if (!Number.isFinite(length) || totalSteps > 8192) throw new Error('This shape is too complex for ENIG. Simplify it first.')
        return Array.from({ length: steps }, (_, index) => {
          const point = probe.getPointAtLength(length * index / steps).matrixTransform(transform)
          return { X: Math.round(point.x * 1e5), Y: Math.round(point.y * 1e5) }
        })
      })
    } finally {
      if (contours) probes.forEach(probe => probe.remove())
    }
    const fillRule = target.cutout || getComputedStyle(node).fillRule === 'evenodd'
      ? ClipperLib.PolyFillType.pftEvenOdd : ClipperLib.PolyFillType.pftNonZero
    rings = ClipperLib.Clipper.SimplifyPolygons(rings, fillRule)
    const points = rings.flat().map(({ X, Y }) => ({ x: X / 1e5, y: Y / 1e5 }))
    const x = Math.min(...points.map(point => point.x)), y = Math.min(...points.map(point => point.y))
    const right = Math.max(...points.map(point => point.x)), bottom = Math.max(...points.map(point => point.y))
    if (!(right > x && bottom > y)) throw new Error('This shape has no ENIG area.')
    return { path: goldPath(rings), bounds: { x, y, width: right - x, height: bottom - y } }
  }
  const highlight = (target: ArtworkPaintHit, overlay: SVGGElement, color: string, strokeColor = '#ff637e') => {
    overlay.replaceChildren()
    const node = entries.find(entry => entry.item.id === target.artworkId)?.nodes[target.index]
    const matrix = node?.getScreenCTM(), parent = overlay.getScreenCTM()
    if (!node || !matrix || !parent) return
    const transform = parent.inverse().multiply(matrix)
    for (const [stroke, width] of [['#161b18', '4'], [strokeColor, '2']]) {
      const clone = node.cloneNode(false) as SVGGeometryElement
      clone.removeAttribute('id'); clone.removeAttribute('class')
      // getScreenCTM may return legacy SVGMatrix, whose toString() is not SVG.
      clone.setAttribute('transform', `matrix(${transform.a} ${transform.b} ${transform.c} ${transform.d} ${transform.e} ${transform.f})`)
      if (target.cutout) clone.setAttribute('d', target.cutout)
      clone.setAttribute('fill', width === '4' ? color : 'none'); clone.setAttribute('fill-opacity', '0.2')
      clone.setAttribute('fill-rule', target.cutout ? 'evenodd' : getComputedStyle(node).fillRule)
      clone.setAttribute('stroke', stroke!); clone.setAttribute('stroke-width', width!)
      clone.setAttribute('stroke-opacity', '1'); clone.setAttribute('vector-effect', 'non-scaling-stroke')
      overlay.append(clone)
    }
  }
  return { hit, sample, recolor, goldRegion, highlight, unsupported: entries.some(entry => entry.unsupported), dispose: () => entries.forEach(entry => entry.group.remove()) }
}
