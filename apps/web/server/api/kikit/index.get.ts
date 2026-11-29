import { isLocalKiKitRequest, kikitPython, runKiKit } from '../../utils/kikit'

let capability: Promise<object> | undefined
export default defineEventHandler(async event => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  if (!isLocalKiKitRequest(getRequestURL(event), event.node.req.socket.remoteAddress, event.headers.get('origin'), import.meta.dev && useRuntimeConfig().kikitLocalDev, useRuntimeConfig().kikitTrustedOrigin)) return { available: false }
  if (capability) return capability
  const script = await useStorage('assets:kikit').getItemRaw<string | Uint8Array>('adapter.py')
  if (!script) return { available: false }
  capability = runKiKit(kikitPython(useRuntimeConfig().kikitPython), script, undefined)
    .then(result => ({ available: true, ...result as object }))
    .catch(() => { capability = undefined; return { available: false } })
  return capability
})
