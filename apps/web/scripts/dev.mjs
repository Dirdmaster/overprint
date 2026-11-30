// Native KiKit jobs may trust Nitro's internal dev Unix socket only when the
// public dev listener is deliberately bound to loopback by this launcher.
let loopbackOnly = true
for (const [index, arg] of process.argv.entries()) {
  const host = arg === '--host' ? process.argv[index + 1] : arg.startsWith('--host=') ? arg.slice(7) : undefined
  if (host !== undefined && !['127.0.0.1', 'localhost', '::1'].includes(host)) {
    loopbackOnly = false
  }
}
process.env.OVERPRINT_LOCAL_DEV = loopbackOnly ? '1' : '0'
await import('./copy-model-converter.mjs')
await import('./copy-panel-cam.mjs')
await import('./copy-kicad-wasm.mjs')
// Keep Bun as the task runner, but use Node for the local HTTP server.
// Repeated large browser uploads can stall in Bun's HTTP request handling.
if (process.versions.bun) throw new Error('Run the dev server with Node.js: node scripts/dev.mjs')
process.argv.splice(2, 0, 'dev', '--host', '127.0.0.1', '--port', '4317')
await import(new URL('./bin/nuxt.mjs', import.meta.resolve('nuxt/package.json')).href)
