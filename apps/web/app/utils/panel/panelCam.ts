import type { BoardPackage } from '../boardPackage'
import type { PanelFrame, PanelEngine, SeparationMode, FiducialSide, PanelPlacement, PanelTabs } from './panelLayout'

export type PanelCamJob = {
  engine?: PanelEngine
  frame?: PanelFrame
  padToMinimum?: boolean
  kikitTabCount?: number
  sources: { name: string; bounds: BoardPackage['bounds']; files: Record<string, string> }[]
  placements: PanelPlacement[]
  gap: number
  rail: number
  separation: SeparationMode
  routingRadius: number
  fiducialSide: FiducialSide
  copperLayers: number
  tabs?: PanelTabs
}
type Point = [number, number]
export type PanelRings = Point[][]
export type PanelFiducials = {
  points: Point[]
  side: FiducialSide
  copperDiameter: number
  maskDiameter: number
}
export type PanelCamResult = {
  warnings: string[]
  engine?: { name: string; version: string }
  outline: PanelRings
  localOutlines: PanelRings[]
  boardOutlines: PanelRings[]
  bites: Point[]
  scores: [Point, Point][]
  cornerRoutingDiameter?: number | null
  biteDiameter: number
  fiducials: PanelFiducials
  bounds: [number, number, number, number]
  files: Record<string, string>
}
export type PanelCamRequest =
  | { type: 'warmup' }
  | { type: 'build'; id: number; job: PanelCamJob }
  | { type: 'cancel'; id: number }
export type PanelCamMessage = { id: number } & (
  { result: PanelCamResult } | { error: string } | { cancelled: true }
)

type Pending = {
  job: PanelCamJob
  resolve: (result: PanelCamResult) => void
  reject: (error: Error) => void
  cleanup: () => void
}
let runtime: Worker | undefined
let sequence = 0
const pending = new Map<number, Pending>()
const cancellations = new Map<number, ReturnType<typeof setTimeout>>()
const clearCancellation = (id: number) => {
  clearTimeout(cancellations.get(id))
  cancellations.delete(id)
}
const clearCancellations = () => { for (const id of cancellations.keys()) clearCancellation(id) }
const cancelled = () => new DOMException('Panel build cancelled.', 'AbortError')

export const disposePanelCam = () => {
  runtime?.terminate()
  runtime = undefined
  clearCancellations()
  for (const task of pending.values()) {
    task.cleanup()
    task.reject(cancelled())
  }
  pending.clear()
}

const getRuntime = (): Worker => {
  if (runtime) return runtime
  const current = new Worker(new URL('./panelCam.worker.ts', import.meta.url), { type: 'module' })
  runtime = current
  current.onmessage = ({ data }: MessageEvent<PanelCamMessage>) => {
    if (runtime !== current) return
    clearCancellation(data.id)
    const task = pending.get(data.id)
    if (!task) return // A cancelled request cannot replace the current preview.
    pending.delete(data.id)
    task.cleanup()
    if ('result' in data) task.resolve(data.result)
    else task.reject('error' in data ? new Error(data.error) : cancelled())
  }
  current.onerror = current.onmessageerror = () => {
    if (runtime !== current) return
    for (const task of pending.values()) {
      task.cleanup()
      task.reject(new Error('The local panel fabrication engine could not run. Reload Overprint and try again.'))
    }
    pending.clear()
    clearCancellations()
    current.terminate()
    if (runtime === current) runtime = undefined
  }
  return current
}

// A busy Python call cannot handle a cancel message until it returns. Keep the
// warm runtime when it acknowledges cancellation, but restart a stuck worker
// and replay still-wanted jobs rather than waiting for obsolete synchronous CAM.
const watchCancellation = (id: number, current: Worker) => {
  cancellations.set(id, setTimeout(() => {
    if (runtime !== current) return
    current.terminate()
    runtime = undefined
    clearCancellations()
    try {
      const next = getRuntime()
      next.postMessage({ type: 'warmup' } satisfies PanelCamRequest)
      for (const [queuedId, task] of pending) {
        next.postMessage({ type: 'build', id: queuedId, job: task.job } satisfies PanelCamRequest)
      }
    } catch (error) {
      for (const task of pending.values()) {
        task.cleanup()
        task.reject(error instanceof Error ? error : new Error('The panel runtime could not restart.'))
      }
      pending.clear()
    }
  }, 500))
}

export const preloadPanelCam = () => {
  try { getRuntime().postMessage({ type: 'warmup' } satisfies PanelCamRequest) }
  catch { /* A build reports unavailable workers through the normal preview error. */ }
}

export const buildPanelCam = (job: PanelCamJob, signal?: AbortSignal): Promise<PanelCamResult> => {
  if (signal?.aborted) return Promise.reject(cancelled())
  return new Promise((resolve, reject) => {
    const current = getRuntime()
    const id = ++sequence
    const abort = () => {
      pending.delete(id)
      signal?.removeEventListener('abort', abort)
      if (runtime) {
        const running = runtime
        running.postMessage({ type: 'cancel', id } satisfies PanelCamRequest)
        watchCancellation(id, running)
      }
      reject(cancelled())
    }
    pending.set(id, { job, resolve, reject, cleanup: () => signal?.removeEventListener('abort', abort) })
    signal?.addEventListener('abort', abort, { once: true })
    try { current.postMessage({ type: 'build', id, job } satisfies PanelCamRequest) }
    catch (error) {
      pending.delete(id)
      signal?.removeEventListener('abort', abort)
      reject(error)
    }
  })
}
