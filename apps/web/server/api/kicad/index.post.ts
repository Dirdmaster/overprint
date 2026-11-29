import { isLocalKiKitRequest } from '../../utils/kikit'
import { MAX_PCB_BYTES, generateNativeFabrication, kicadCli } from '../../utils/nativeFabrication'

let active = 0
export default defineEventHandler(async event => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const config = useRuntimeConfig()
  if (!isLocalKiKitRequest(getRequestURL(event), event.node.req.socket.remoteAddress, event.headers.get('origin'), import.meta.dev && config.kikitLocalDev, config.kikitTrustedOrigin)) throw createError({ statusCode: 403, statusMessage: 'Native PCB import requires local Overprint.' })
  if (active >= 2) throw createError({ statusCode: 429, statusMessage: 'KiCad is busy. Try importing again shortly.' })
  const controller = new AbortController()
  const cancel = () => { if (!event.node.res.writableEnded) controller.abort() }
  const timer = setTimeout(() => {
    controller.abort()
    if (!event.node.req.complete) event.node.req.destroy()
  }, 60_000)
  event.node.res.on('close', cancel)
  active++
  try {
    let bytes = 0
    const chunks: Buffer[] = []
    for await (const chunk of event.node.req) {
      bytes += chunk.length
      if (bytes > MAX_PCB_BYTES) throw createError({ statusCode: 413, statusMessage: 'This KiCad PCB exceeds the 25 MB limit.' })
      chunks.push(Buffer.from(chunk))
    }
    return await generateNativeFabrication(kicadCli(config.kicadCli), Buffer.concat(chunks), controller.signal)
  } catch (error) {
    if (error && typeof error === 'object' && 'statusCode' in error) throw error
    throw createError({ statusCode: controller.signal.aborted ? 408 : 422, statusMessage: error instanceof Error ? error.message : 'KiCad could not export this PCB.' })
  } finally {
    active--
    clearTimeout(timer)
    event.node.res.off('close', cancel)
  }
})
