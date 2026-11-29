import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

export const isLocalKiKitRequest = (url: URL, peer: string | undefined, origin: string | null = null, localDevProxy = false, trustedOrigin = '') => {
  let trusted: URL | undefined
  try {
    const candidate = new URL(trustedOrigin)
    if (candidate.protocol === 'https:' && !candidate.username && !candidate.password) trusted = candidate
  } catch { /* Unconfigured previews remain loopback-only. */ }
  return (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.host === trusted?.host) &&
    (['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer ?? '') || (localDevProxy && peer === undefined)) &&
    (!origin || origin === url.origin || origin === trusted?.origin)
}

export const MAX_KIKIT_BYTES = 8_000_000
export const kikitPython = (configured?: string) => configured || (
  process.platform === 'darwin' && existsSync('/Applications/KiCad/KiCad.app/Contents/Frameworks/Python.framework/Versions/Current/bin/python3')
    ? '/Applications/KiCad/KiCad.app/Contents/Frameworks/Python.framework/Versions/Current/bin/python3'
    : 'python3'
)

// The script is an application asset, never request-supplied code or a file path.
export const runKiKit = (python: string, script: string | Uint8Array, input: string | undefined, signal?: AbortSignal): Promise<unknown> => {
  if (input && Buffer.byteLength(input) > MAX_KIKIT_BYTES) return Promise.reject(new Error('KiKit request exceeds 8 MB.'))
  if (signal?.aborted) return Promise.reject(new DOMException('Panel build cancelled.', 'AbortError'))
  return new Promise((resolve, reject) => {
    const source = typeof script === 'string' ? script : new TextDecoder().decode(script)
    const child = spawn(python, ['-c', source, ...(input === undefined ? ['--probe'] : [])], {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    })
    let output = '', bytes = 0, settled = false
    const finish = (error?: Error, result?: unknown) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      if (error) { child.kill('SIGKILL'); reject(error) } else resolve(result)
    }
    const cancel = () => finish(new DOMException('Panel build cancelled.', 'AbortError'))
    const timer = setTimeout(() => finish(new Error('KiKit exceeded the 30 second panel limit.')), 30_000)
    signal?.addEventListener('abort', cancel, { once: true })
    child.on('error', () => finish(new Error('KiKit is unavailable. Configure NUXT_KIKIT_PYTHON with a Python environment containing KiCad and KiKit.')))
    child.stdin.on('error', () => { /* Early interpreter exit is handled by close. */ })
    child.stderr.resume() // Native diagnostics can contain machine-local paths; never return them.
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > 16_000_000) { finish(new Error('KiKit output exceeds the geometry limit.')); return }
      output += chunk.toString('utf8')
    })
    child.on('close', code => {
      if (settled) return
      try {
        const result = JSON.parse(output)
        if (code !== 0 || result.error) finish(new Error(typeof result.error === 'string' ? result.error : 'KiKit could not build this panel.'))
        else finish(undefined, result)
      } catch { finish(new Error('KiKit is unavailable. Install KiKit in the configured KiCad Python environment.')) }
    })
    child.stdin.end(input ?? '')
  })
}
