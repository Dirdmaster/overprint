import { execFileSync } from 'node:child_process'
import { copyFile, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { sha256, writeManifest } from './distribution.mjs'

export async function buildDistribution({ buildEditor = true } = {}) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const source = resolve(root, '../..'), editor = join(source, 'packages/editor')
  for (const name of ['exporter.py', 'fabrication.py', 'models.py']) await copyFile(join(source, 'packages/kicad/overprint_export', name), join(root, 'native', name))
  const nativeHashes = {}
  for (const name of (await readdir(join(root, 'native'))).filter(name => name.endsWith('.py')).sort()) nativeHashes[name] = sha256(await readFile(join(root, 'native', name)))
  await writeFile(join(root, 'native/manifest.json'), JSON.stringify(nativeHashes, null, 2) + '\n')
  if (buildEditor) execFileSync('bun', ['run', '--cwd', editor, 'build'], { cwd: source, stdio: 'inherit' })
  const { build } = await import(pathToFileURL(join(source, 'node_modules/vite/dist/node/index.js')))
  await build({
    configFile: false, root: source,
    resolve: { alias: { vue: join(source, 'node_modules/vue/dist/vue.runtime.esm-bundler.js') } },
    define: { 'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: true, __VUE_PROD_DEVTOOLS__: false, __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false },
    build: {
      outDir: join(root, 'assets'), emptyOutDir: false, copyPublicDir: false, minify: 'esbuild',
      lib: { entry: join(editor, 'dist/editor.js'), formats: ['es'], fileName: () => 'editor.js' },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  })
  const editorPackage = JSON.parse(await readFile(join(editor, 'package.json'), 'utf8'))
  const notices = await Promise.all([readFile(join(root, 'LICENSE'), 'utf8'), readFile(join(root, 'LICENSE.backplane'), 'utf8'), readFile(join(editor, 'THIRD_PARTY_NOTICES.txt'), 'utf8'), readFile(join(source, 'node_modules/vue/LICENSE'), 'utf8')])
  await writeFile(join(root, 'assets/notices.txt'), `Overprint editor ${editorPackage.version}\n\n${notices.join('\n\n')}`)
  const manifest = await writeManifest(root, editorPackage.version)
  console.log(`Prepared overprint-backplane ${manifest.crateVersion}, host protocol ${manifest.hostProtocol}, ${manifest.resources.length} resources.`)
  return manifest
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await buildDistribution({ buildEditor: !process.argv.includes('--skip-editor-build') })
