import { validateFabrication, type Fabrication } from '../fabrication.ts'

/** Separate KiCad's native mixed-plating output without changing coordinates,
 * units, tool diameters, slots or routing instructions. */
export const splitPlottedDrills = (raw: string): { role: string; text: string }[] => {
  const span = raw.match(/TF\.FileFunction,(MixedPlating|Plated|NonPlated),(\d+),(\d+)/)
  const lines = raw.trim().split(/\r?\n/)
  const end = lines.indexOf('%')
  if (!span || end < 0 || !lines.includes('M48') || lines.at(-1) !== 'M30') throw new Error('KiCad returned unsupported drill metadata.')
  const prefix: string[] = [], tools = new Map<string, { plated: boolean; lines: string[] }>()
  let attributes: string[] = [], plated: boolean | undefined
  for (const line of lines.slice(0, end)) {
    const functionAttribute = line.match(/TA\.AperFunction,(Plated|NonPlated),/)
    if (functionAttribute) { attributes.push(line); plated = functionAttribute[1] === 'Plated'; continue }
    const tool = line.match(/^T(\d+)C[-+\d.]+$/)
    if (tool) {
      const role = plated ?? (span[1] === 'MixedPlating' ? undefined : span[1] === 'Plated')
      if (role === undefined || tools.has(tool[1]!)) throw new Error('KiCad returned an unclassified drill tool.')
      tools.set(tool[1]!, { plated: role, lines: [...attributes, line] })
      attributes = []; plated = undefined
    } else {
      if (attributes.length) throw new Error('KiCad returned unsupported drill tool attributes.')
      prefix.push(line)
    }
  }
  const common: string[] = [], blocks = new Map<string, string[]>()
  let selected: string | undefined
  for (const line of lines.slice(end + 1, -1)) {
    const tool = line.match(/^T(\d+)$/)
    if (tool) {
      selected = tool[1]!
      if (selected === '0') { selected = undefined; continue }
      if (!tools.has(selected)) throw new Error('KiCad selected an undefined drill tool.')
      const block = blocks.get(selected) ?? []
      block.push(line); blocks.set(selected, block)
    } else if (selected) blocks.get(selected)!.push(line)
    else common.push(line)
  }
  // A PCB without drilled holes still has a valid native drill program.
  // Keep it so downstream validation does not mistake it for missing data.
  if (!tools.size) {
    const plated = span[1] === 'Plated'
    const role = `${plated ? 'PTH' : 'NPTH'}_${span[2]}_${span[3]}`
    return [{ role, text: raw.replace(/TF\.FileFunction,[^\r\n]+/, `TF.FileFunction,${plated ? 'Plated' : 'NonPlated'},${span[2]},${span[3]},${plated ? 'PTH' : 'NPTH'}`) }]
  }
  return [true, false].flatMap(plating => {
    const matching = [...tools].filter(([, tool]) => tool.plated === plating)
    if (!matching.length) return []
    const role = `${plating ? 'PTH' : 'NPTH'}_${span[2]}_${span[3]}`
    const marker = `TF.FileFunction,${plating ? 'Plated' : 'NonPlated'},${span[2]},${span[3]},${plating ? 'PTH' : 'NPTH'}`
    const header = prefix.map(line => line.replace(/TF\.FileFunction,[^\r\n]+/, marker))
    return [{ role, text: [...header, ...matching.flatMap(([, tool]) => tool.lines), '%', ...common, ...matching.flatMap(([id]) => blocks.get(id) ?? []), 'M30', ''].join('\n') }]
  })
}

export const plottedFabrication = (output: Record<string, string>): Fabrication => {
  const files: Record<string, string> = {}
  const copper: number[] = []
  const put = (name: string, raw: string) => {
    if (Object.hasOwn(files, name)) throw new Error('KiCad returned duplicate manufacturing layers.')
    files[name] = raw
  }
  for (const [filename, raw] of Object.entries(output)) {
    if (filename.endsWith('.drl')) {
      for (const drill of splitPlottedDrills(raw)) put(`fabrication/${drill.role}.drl`, drill.text)
      continue
    }
    if (filename.endsWith('.gbrjob')) continue
    const attribute = raw.match(/TF\.FileFunction,([^*%\r\n]+)/)?.[1]?.split(',')
    let role: string | undefined
    if (attribute?.[0] === 'Copper') {
      const index = Number(attribute[1]?.replace(/^L/, ''))
      if (!Number.isInteger(index) || index < 1 || index > 32 || copper.includes(index)) throw new Error('KiCad returned an invalid copper layer stack.')
      copper.push(index)
      role = attribute[2] === 'Top' ? 'F_Cu' : attribute[2] === 'Bot' ? 'B_Cu' : attribute[2] === 'Inr' ? `In${index - 1}_Cu` : undefined
    } else if (attribute?.[0] === 'Profile') role = 'Edge_Cuts'
    else if (['Soldermask', 'Legend'].includes(attribute?.[0] ?? '')) {
      const side = attribute![1] === 'Top' ? 'F' : attribute![1] === 'Bot' ? 'B' : undefined
      if (side) role = `${side}_${attribute![0] === 'Legend' ? 'Silkscreen' : 'Mask'}`
    }
    if (role) put(`fabrication/${role}.gbr`, raw)
  }
  copper.sort((a, b) => a - b)
  if (!copper.every((index, i) => index === i + 1)) throw new Error('KiCad returned an incomplete copper layer stack.')
  return validateFabrication({ version: 1, originMm: [0, 0], copperLayers: copper.length, files })
}
