import { MAX_KIKIT_BYTES, kikitPython, runKiKit } from '../../utils/kikit'

let active = 0
export default defineEventHandler(async event => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const url = getRequestURL(event)
  // Native jobs are local-only and same-origin, even if the Node app is exposed.
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      (event.headers.get('origin') && event.headers.get('origin') !== url.origin)) {
    throw createError({ statusCode: 403, statusMessage: 'KiKit jobs require local Overprint.' })
  }
  if (active >= 2) throw createError({ statusCode: 429, statusMessage: 'KiKit is busy. Try again shortly.' })
  const controller = new AbortController()
  const cancel = () => { if (!event.node.res.writableEnded) controller.abort() }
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
    const script = await useStorage('assets:kikit').getItemRaw<string>('adapter.py')
    if (!script) throw new Error('KiKit adapter is unavailable.')
    return await runKiKit(kikitPython(useRuntimeConfig().kikitPython), script, Buffer.concat(chunks).toString('utf8'), controller.signal)
  } catch (error) {
    if (error && typeof error === 'object' && 'statusCode' in error) throw error
    throw createError({ statusCode: 422, statusMessage: error instanceof Error ? error.message : 'KiKit could not build this panel.' })
  } finally {
    active--
    event.node.res.off('close', cancel)
  }
})
