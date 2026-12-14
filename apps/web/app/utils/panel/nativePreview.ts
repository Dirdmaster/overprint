import { polygonRings } from '../enigPaint'
import type { PanelCamJob, PanelCamResult } from './panelCam'

export const nativePanelPreview = async (job: Omit<PanelCamJob, 'sources'> & {
  sources: { name: string; outline: string }[]
}, signal?: AbortSignal): Promise<PanelCamResult> => {
  const sources = job.sources.map(source => {
    try {
      const outline = polygonRings(source.outline).map(ring => {
        const points = ring.map(({ X, Y }): [number, number] => [X / 100000, Y / 100000])
        return [...points, points[0]!]
      })
      return { name: source.name, outline }
    } catch { throw new Error(`${source.name}: a closed polygon PCB outline is required.`) }
  })
  const response = await fetch('/api/kikit', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...job, mode: 'preview', sources }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(35000)]) : AbortSignal.timeout(35000),
  })
  if (response.status === 404) throw new Error('KiKit requires local Overprint with KiCad and KiKit installed.')
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.statusMessage || 'KiKit could not generate the panel geometry.')
  if (result.engine?.name !== 'kikit' || !Array.isArray(result.outline) || !Array.isArray(result.bounds) || result.bounds.length !== 4 || !result.bounds.every(Number.isFinite) || result.boardOutlines?.length !== job.placements.length || result.localOutlines?.length !== sources.length) {
    throw new Error('KiKit returned invalid panel preview geometry.')
  }
  return { ...result, files: {} }
}
