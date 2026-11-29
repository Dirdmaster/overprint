import { atom, child, children, number, parseSExpr, type SExpr } from './sexpr.ts'

/** Translate the explicitly supported Backplane placement syntax, preserving
 * every other byte. This is a plotting copy, never a rewrite of the source. */
export const plottingSource = (text: string): { text: string; converted: boolean } => {
  if (new TextEncoder().encode(text).length > 25_000_000) throw new Error('This KiCad PCB exceeds the 25 MB limit.')
  const spans = new WeakMap<SExpr, [number, number]>()
  const transforms = new Set<SExpr>()
  const board = parseSExpr(text, (node, start, end) => {
    spans.set(node, [start, end])
    if (node[0] === 'transform') transforms.add(node)
  })
  const version = child(board, 'version')
  const format = Number(atom(version))
  if (format !== 20261031) {
    if (!Number.isInteger(format) || format < 20211014 || format > 20260206) throw new Error('This PCB format is not supported by the browser KiCad plotter.')
    return { text, converted: false }
  }
  const edits: { range: [number, number]; value: string }[] = [{ range: spans.get(version)!, value: '(version 20260206)' }]
  for (const footprint of children(board, 'footprint')) {
    const transform = child(footprint, 'transform')
    if (!transform.length) continue
    if (children(footprint, 'transform').length !== 1 || child(footprint, 'at').length || transform.length !== 4 || children(transform).some(node => !['translate', 'rotate', 'scale'].includes(String(node[0])))) {
      throw new Error('This Backplane footprint has an unsupported placement transform.')
    }
    const translation = child(transform, 'translate'), rotation = child(transform, 'rotate'), scale = child(transform, 'scale')
    if (translation.length !== 3 || rotation.length !== 2 || scale.length !== 3 || number(scale, 1) !== 1 || number(scale, 2) !== 1) {
      throw new Error('Browser fabrication supports Backplane footprints with unit scale only.')
    }
    const x = number(translation, 1), y = number(translation, 2), angle = number(rotation, 1)
    edits.push({ range: spans.get(transform)!, value: `(at ${x} ${y} ${angle})` })
    transforms.delete(transform)
  }
  if (transforms.size) throw new Error('This Backplane PCB has an unsupported transform outside footprint placement.')
  for (const { range: [start, end], value } of edits.sort((a, b) => b.range[0] - a.range[0])) text = text.slice(0, start) + value + text.slice(end)
  return { text, converted: true }
}
