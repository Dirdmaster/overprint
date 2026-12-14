import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, writeFile, readdir, readFile, stat, rm } from 'node:fs/promises'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { validateFabrication, type Fabrication } from '../../app/utils/fabrication.ts'

export const MAX_PCB_BYTES = 25_000_000
export const kicadCli = (configured?: string) => configured || (process.platform === 'darwin'
  ? [join(homedir(), 'Library/Application Support/backplane/hub/shims/kicad-cli'), '/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli'].find(existsSync) ?? 'kicad-cli'
  : 'kicad-cli')

const run = (cli: string, args: string[], signal: AbortSignal): Promise<string> => {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(cli, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    let output = '', size = 0, settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', cancel)
      if (error) { child.kill('SIGKILL'); reject(error) } else resolve(output)
    }
    const cancel = () => finish(new DOMException('KiCad generation cancelled or timed out.', 'AbortError'))
    signal.addEventListener('abort', cancel, { once: true })
    child.on('error', () => finish(new Error('KiCad CLI is unavailable. Install KiCad or configure NUXT_KICAD_CLI.')))
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 1_000_000) return finish(new Error('KiCad diagnostic output exceeds its limit.'))
      output += chunk.toString('utf8')
    })
    child.on('close', code => finish(code === 0 ? undefined : new Error('KiCad could not export this PCB. Use a compatible KiCad version; newer Backplane boards require Backplane KiCad.')))
  })
}

export const probeKiCad = async (cli: string) => {
  const version = (await run(cli, ['version'], AbortSignal.timeout(5000))).trim()
  if (!/^\d+\.\d+(?:\.[\w.+-]+)*$/.test(version)) throw new Error('Unsupported KiCad CLI version.')
  return version
}

export const generateNativeFabrication = async (cli: string, source: Uint8Array, signal?: AbortSignal): Promise<Fabrication> => {
  if (source.byteLength > MAX_PCB_BYTES) throw new Error('This KiCad PCB exceeds the 25 MB limit.')
  const deadline = AbortSignal.timeout(60_000)
  const cancellation = signal ? AbortSignal.any([signal, deadline]) : deadline
  cancellation.throwIfAborted()
  if (!/^\s*\(kicad_pcb\s/.test(new TextDecoder().decode(source.subarray(0, 100)))) throw new Error('Choose a KiCad PCB file.')
  const directory = await mkdtemp(join(tmpdir(), 'overprint-native-'))
  try {
    const input = join(directory, 'board.kicad_pcb')
    const output = join(directory, 'fabrication')
    await writeFile(input, source, { mode: 0o600 })
    await run(cli, ['pcb', 'export', 'gerbers', '--output', output + '/', '--layers', '*.Cu,F.Mask,B.Mask,F.Silkscreen,B.Silkscreen,Edge.Cuts', '--no-protel-ext', '--subtract-soldermask', input], cancellation)
    await run(cli, ['pcb', 'export', 'drill', '--output', output + '/', '--format', 'excellon', '--drill-origin', 'absolute', '--excellon-units', 'mm', '--excellon-oval-format', 'route', '--excellon-separate-th', input], cancellation)
    const entries = await readdir(output)
    if (entries.length > 80) throw new Error('Too many fabrication files.')
    const files: Record<string, string> = {}
    let bytes = 0
    for (const entry of entries) {
      if (!/^board(?:-[A-Za-z0-9_-]+)?\.(gbr|drl)$/.test(entry)) continue
      bytes += (await stat(join(output, entry))).size
      if (bytes > 15_000_000) throw new Error('Fabrication files exceed the 15 MB limit.')
      const name = entry.replace(/^board-?/, '') || entry
      files['fabrication/' + (name.startsWith('.') ? 'drill' + name : name)] = await readFile(join(output, entry), 'utf8')
    }
    cancellation.throwIfAborted()
    const copperLayers = Object.keys(files).filter(name => /\/(F|B|In\d+)_Cu\.gbr$/.test(name)).length
    return validateFabrication({ version: 1, copperLayers, originMm: [0, 0], files })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
