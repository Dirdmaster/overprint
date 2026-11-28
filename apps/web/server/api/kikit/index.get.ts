import { kikitPython, runKiKit } from '../../utils/kikit'

let capability: Promise<object> | undefined
export default defineEventHandler(async event => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(getRequestURL(event).hostname)) return { available: false }
  if (capability) return capability
  const script = await useStorage('assets:kikit').getItemRaw<string>('adapter.py')
  if (!script) return { available: false }
  capability = runKiKit(kikitPython(useRuntimeConfig().kikitPython), script, undefined)
    .then(result => ({ available: true, ...result as object }))
    .catch(() => { capability = undefined; return { available: false } })
  return capability
})
