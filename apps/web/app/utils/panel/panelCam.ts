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
  engine?: { name: string; version: string }
  outline: PanelRings
  localOutlines: PanelRings[]
  boardOutlines: PanelRings[]
  bites: Point[]
  scores: [Point, Point][]
  biteDiameter: number
  fiducials: PanelFiducials
  bounds: [number, number, number, number]
  files: Record<string, string>
}
export type PanelCamMessage = { result: PanelCamResult } | { error: string }

export const buildPanelCam = (job: PanelCamJob, signal?: AbortSignal): Promise<PanelCamResult> => {
  const current = new Worker(new URL('./panelCam.worker.ts', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    const close = () => {
      signal?.removeEventListener('abort', abort)
      current.terminate()
    }
    const abort = () => { close(); reject(new DOMException('Panel build cancelled.', 'AbortError')) }
    if (signal?.aborted) { abort(); return }
    signal?.addEventListener('abort', abort, { once: true })
    current.onmessage = ({ data }: MessageEvent<PanelCamMessage>) => {
      close()
      if ('error' in data) reject(new Error(data.error))
      else resolve(data.result)
    }
    current.onerror = current.onmessageerror = () => {
      close()
      reject(new Error('The local panel fabrication engine could not run. Reload Overprint and try again.'))
    }
    current.postMessage(job)
  })
}
