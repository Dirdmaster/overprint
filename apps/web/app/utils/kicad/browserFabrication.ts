import type { Fabrication } from '../fabrication'
import { plottedFabrication } from './plottedFabrication.ts'

export const generateBrowserFabrication = async (file: File, signal?: AbortSignal): Promise<Fabrication> => {
  signal?.throwIfAborted()
  if (file.size > 25_000_000) throw new Error('This KiCad PCB exceeds the 25 MB limit.')
  if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') throw new Error('The browser plotter needs an isolated secure page. Reload Overprint over HTTPS and try again.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const worker = new Worker('/kicad-wasm/worker.js')
    const finish = (error?: Error, fabrication?: Fabrication) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      worker.terminate()
      if (error) reject(error)
      else resolve(fabrication!)
    }
    const cancel = () => finish(new DOMException('PCB generation cancelled.', 'AbortError'))
    const timer = setTimeout(() => finish(new Error('Browser KiCad generation exceeded 60 seconds. Try a smaller PCB or restart the browser.')), 60000)
    signal?.addEventListener('abort', cancel, { once: true })
    worker.onerror = () => finish(new Error('The browser KiCad plotter could not run. Reload Overprint and try again.'))
    worker.onmessage = ({ data }: MessageEvent<{ files?: Record<string, string>; error?: string }>) => {
      if (data.error) return finish(new Error(data.error))
      if (!data.files) return
      try { finish(undefined, plottedFabrication(data.files)) }
      catch (error) { finish(error instanceof Error ? error : new Error('KiCad returned invalid manufacturing files.')) }
    }
    try { worker.postMessage({ bytes }, [bytes.buffer]) }
    catch (error) { finish(error instanceof Error ? error : new Error('Could not start browser KiCad.')) }
  })
}
