import program from './panel_cam.py?raw'
import type { PyodideInterface } from 'pyodide'
import type { PanelCamJob, PanelCamMessage, PanelCamRequest } from './panelCam'

const send = (message: PanelCamMessage) => self.postMessage(message)
let runtime: Promise<PyodideInterface> | undefined
const initialize = async () => {
  const base = new URL('/panel-cam/', self.location.href)
  const { loadPyodide } = await import(/* @vite-ignore */ new URL('pyodide.mjs', base).href) as typeof import('pyodide')
  const python = await loadPyodide({ indexURL: base.href })
  await python.loadPackage([
    'numpy-2.2.5-cp313-cp313-pyodide_2025_0_wasm32.whl',
    'shapely-2.0.7-cp313-cp313-pyodide_2025_0_wasm32.whl',
    'gerbonara-1.6.3-py3-none-any.whl',
  ].map(name => new URL(name, base).href))
  python.runPython(program)
  return python
}
const getPython = () => runtime ??= initialize().catch(error => { runtime = undefined; throw error })

const queue: { id: number; job: PanelCamJob }[] = []
let active: { id: number; controller: AbortController } | undefined
let working = false

const build = async (job: PanelCamJob, signal: AbortSignal) => {
  const python = await getPython()
  signal.throwIfAborted()
  python.globals.set('panel_job', JSON.stringify(job))
  if (job.engine === 'kikit' && !job.snapshot) {
    const geometry = python.runPython('import json\njson.dumps(kikit_request(json.loads(panel_job)))')
    const response = await fetch('/api/kikit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: geometry, signal,
    })
    if (response.status === 404) throw new Error('KiKit requires local Overprint with KiCad and KiKit installed.')
    const result = await response.json()
    if (!response.ok) throw new Error(result.statusMessage || 'KiKit is unavailable in this Overprint server. Run local Overprint with KiCad and KiKit installed.')
    signal.throwIfAborted()
    python.globals.set('kikit_result', JSON.stringify(result))
    python.runPython('panel_job = json.dumps({**json.loads(panel_job), "geometry": json.loads(kikit_result)})')
  }
  signal.throwIfAborted()
  const operation = job.preview ? 'build_panel_preview' : 'build_panel'
  return JSON.parse(python.runPython(`import json\njson.dumps(${operation}(json.loads(panel_job)))`))
}

// One Python interpreter owns mutable globals. Run jobs serially, retaining the
// initialized runtime while cancellation aborts native requests and queued jobs.
const pump = async () => {
  if (working) return
  working = true
  try {
    while (queue.length) {
      const { id, job } = queue.shift()!
      const controller = new AbortController()
      active = { id, controller }
      try {
        const result = await build(job, controller.signal)
        if (!controller.signal.aborted) send({ id, result })
      } catch (error) {
        if (controller.signal.aborted) send({ id, cancelled: true })
        else {
          const message = error instanceof Error ? error.message : String(error)
          send({ id, error: [...message.matchAll(/^ValueError: ([^\r\n]+)/gm)].at(-1)?.[1] ??
            (message.includes('PythonError') ? 'The local panel fabrication engine failed to load or read these files.' : message) })
        }
      } finally { active = undefined }
    }
  } finally { working = false }
}

self.onmessage = ({ data }: MessageEvent<PanelCamRequest>) => {
  if (data.type === 'warmup') { void getPython().catch(() => {}); return }
  if (data.type === 'cancel') {
    send({ id: data.id, cancelled: true })
    if (active?.id === data.id) active.controller.abort()
    const index = queue.findIndex(job => job.id === data.id)
    if (index !== -1) queue.splice(index, 1)
    return
  }
  queue.push({ id: data.id, job: data.job })
  void pump()
}
