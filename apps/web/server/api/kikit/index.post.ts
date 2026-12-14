import { MAX_KIKIT_BYTES, isLocalKiKitRequest, kikitPython, runKiKit } from '../../utils/kikit'

let active = 0
export default defineEventHandler(async event => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const url = getRequestURL(event)
  // Native jobs are local-only and same-origin, even if the Node app is exposed.
  if (!isLocalKiKitRequest(url, event.node.req.socket.remoteAddress, event.headers.get('origin'), import.meta.dev && useRuntimeConfig().kikitLocalDev, useRuntimeConfig().kikitTrustedOrigin)) {
    throw createError({ statusCode: 403, statusMessage: 'KiKit jobs require local Overprint.' })
  }
  if (active >= 2) throw createError({ statusCode: 429, statusMessage: 'KiKit is busy. Try again shortly.' })
  const controller = new AbortController()
  const cancel = () => { if (!event.node.res.writableEnded) controller.abort() }
  let timedOut = false
  const deadline = setTimeout(() => {
    timedOut = true
    controller.abort()
    if (!event.node.req.complete) event.node.req.destroy(new Error('KiKit request timed out.'))
  }, 30_000)
  active++
  event.node.res.on('close', cancel)
  try {
    let bytes = 0
    const chunks: Buffer[] = []
    for await (const chunk of event.node.req) {
      bytes += chunk.length
      if (bytes > MAX_KIKIT_BYTES) throw createError({ statusCode: 413, statusMessage: 'KiKit request exceeds 8 MB.' })
      chunks.push(Buffer.from(chunk))
    }
    let script = await useStorage('assets:kikit').getItemRaw<string | Uint8Array>('adapter.py')
    if (!script) throw new Error('KiKit adapter is unavailable.')
    const input = Buffer.concat(chunks).toString('utf8')
    let mode: unknown
    try { mode = JSON.parse(input).mode } catch { throw createError({ statusCode: 400, statusMessage: 'Invalid KiKit request JSON.' }) }
    if (mode === 'preview') {
      const geometry = await useStorage('assets:panelGeometry').getItemRaw<string | Uint8Array>('panel_cam.py')
      if (!geometry) throw new Error('Panel geometry engine is unavailable.')
      const decode = (source: string | Uint8Array) => typeof source === 'string' ? source : new TextDecoder().decode(source)
      script = 'PANEL_GEOMETRY_ONLY = True\n' + decode(geometry) + '\n' + decode(script)
    } else if (mode !== undefined) throw createError({ statusCode: 400, statusMessage: 'Unknown KiKit request mode.' })
    return await runKiKit(kikitPython(useRuntimeConfig().kikitPython), script, input, controller.signal)
  } catch (error) {
    if (timedOut) throw createError({ statusCode: 408, statusMessage: 'KiKit request exceeded 30 seconds.' })
    if (error && typeof error === 'object' && 'statusCode' in error) throw error
    throw createError({ statusCode: 422, statusMessage: error instanceof Error ? error.message : 'KiKit could not build this panel.' })
  } finally {
    clearTimeout(deadline)
    active--
    event.node.res.off('close', cancel)
  }
})
