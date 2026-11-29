import { isLocalKiKitRequest } from '../../utils/kikit'
import { kicadCli, probeKiCad } from '../../utils/nativeFabrication'

export default defineEventHandler(async event => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const config = useRuntimeConfig()
  if (!isLocalKiKitRequest(getRequestURL(event), event.node.req.socket.remoteAddress, event.headers.get('origin'), import.meta.dev && config.kikitLocalDev, config.kikitTrustedOrigin)) return { available: false }
  try { return { available: true, version: await probeKiCad(kicadCli(config.kicadCli)) } }
  catch { return { available: false } }
})
