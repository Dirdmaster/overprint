import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { parseSExpr } from '../../app/utils/kicad/sexpr'

const fixture = 'tests/fixtures/browser-import.kicad_pcb'
const noGenerationService = async (page: Page) => {
  await page.route('**/api/kikit', route => route.fulfill({ json: { available: false } }))
  await page.route('**/api/kicad', () => { throw new Error('Browser export must not call a local generation service') })
}
const importPcb = async (page: Page, backplane = false) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Import PCB', exact: true }).click()
  if (!backplane) await page.getByLabel('Choose board export').setInputFiles(fixture)
  else {
    const source = readFileSync(fixture, 'utf8').replace('(version 20260206)', '(version 20261031)').replace('(generator_version "10.0")', '(generator_version "10.99")')
      .replace('(at 20 38 90)', '(transform (translate 20 38) (rotate 90) (scale 1 1))')
      .replace('(at 52 38 150)', '(transform (translate 52 38) (rotate 150) (scale 1 1))')
    await page.getByLabel('Choose board export').setInputFiles({ name: 'browser-import.kicad_pcb', mimeType: 'text/plain', buffer: Buffer.from(source) })
  }
  await expect(page.getByRole('img', { name: 'browser-import front board preview', exact: true })).toBeVisible({ timeout: 40000 })
}

for (const backplane of [false, true]) test(`${backplane ? 'Backplane' : 'KiCad'} source survives save/reopen and generates CAM only on panel export`, async ({ page }) => {
  test.setTimeout(90000)
  await noGenerationService(page)
  let plotters = 0, posts = 0
  page.on('worker', worker => { if (worker.url().endsWith('/kicad-wasm/worker.js')) plotters++ })
  page.on('request', request => { if (request.method() === 'POST') posts++ })
  await importPcb(page, backplane)
  await page.getByRole('tab', { name: 'Board', exact: true }).click()
  await expect(page.getByRole('note', { name: 'PCB file import' })).toContainText('Manufacturing files are generated when you export.')
  await page.getByRole('button', { name: 'Create panel', exact: true }).click()
  const preview = page.getByRole('img', { name: 'Panel front preview', exact: true })
  await expect(preview).toBeVisible({ timeout: 40000 })
  expect(plotters).toBe(0)
  await page.getByRole('button', { name: 'Save panel', exact: true }).click()
  await page.reload()
  await expect(preview).toBeVisible({ timeout: 40000 })
  expect(plotters).toBe(0)
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download ZIP', exact: true }).click()])
  const files = unzipSync(readFileSync((await download.path())!))
  expect(files['Gerber_BoardOutlineLayer.GKO']).toBeDefined()
  expect(files['Fabrication_ColorfulTopSilkscreen.FCTS']).toBeDefined()
  expect(Object.keys(files).some(name => name.endsWith('.DRL'))).toBe(true)
  expect(plotters).toBeGreaterThan(0)
  const exportedWorkers = plotters
  expect(posts).toBe(0)
  const [again] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download ZIP', exact: true }).click()])
  expect(readFileSync((await again.path())!)).toEqual(readFileSync((await download.path())!))
  expect(plotters).toBe(exportedWorkers)
})

test('single-board Send dialog defers browser plotting until its Download action', async ({ page }) => {
  await noGenerationService(page)
  let plotters = 0
  page.on('worker', worker => { if (worker.url().endsWith('/kicad-wasm/worker.js')) plotters++ })
  await importPcb(page)
  await page.getByRole('button', { name: 'Send to JLCPCB', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  expect(plotters).toBe(0)
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download ZIP', exact: true }).click()])
  expect(unzipSync(readFileSync((await download.path())!))['Gerber_BoardOutlineLayer.GKO']).toBeDefined()
  expect(plotters).toBeGreaterThan(0)
})

test('older geometry-only projects attach their original PCB on the website without changing artwork', async ({ page }) => {
  test.setTimeout(90000)
  await noGenerationService(page)
  await importPcb(page)
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save project', exact: true }).click()])
  const project = JSON.parse(readFileSync((await saved.path())!, 'utf8'))
  delete project.board.pcbSource
  const coupon = JSON.parse(readFileSync('tests/fixtures/panels/coupon-a.overprint', 'utf8'))
  project.artwork = coupon.artwork
  project.mask = '#224466'
  await page.getByLabel('More ways to open a board').click()
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open project', exact: true }).click()])
  await picker.setFiles({ name: 'older.overprint', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) })
  await page.getByRole('button', { name: 'Create panel', exact: true }).click()
  await expect(page.getByRole('img', { name: 'Panel front preview', exact: true })).toBeVisible({ timeout: 40000 })
  await page.getByLabel('Original PCB for older', { exact: true }).setInputFiles(fixture)
  await expect(page.getByRole('region', { name: 'Original PCB sources' })).toHaveCount(0)
  const records = await page.evaluate(() => new Promise<string[]>((resolve, reject) => {
    const request = indexedDB.open('overprint-workspace', 2)
    request.onsuccess = () => {
      const db = request.result
      const read = db.transaction('projects').objectStore('projects').getAll()
      read.onsuccess = () => { db.close(); resolve(read.result.map(record => record.composition)) }
      read.onerror = () => reject(read.error)
    }
  }))
  const repaired = records.map(record => JSON.parse(record)).find(record => record.mask === '#224466')
  expect(repaired.board.pcbSource).toBeDefined()
  expect(repaired.board.fabrication).toBeUndefined()
  expect(repaired.artwork).toEqual(project.artwork)
})

test('closing export cancels plotting and a fresh export can retry', async ({ page }) => {
  await noGenerationService(page)
  await page.addInitScript(() => {
    const NativeWorker = window.Worker
    let blocked = false
    Object.assign(window, { plotterStarted: false, plotterTerminated: false })
    window.Worker = class extends NativeWorker {
      private held: boolean
      constructor(url: string | URL, options?: WorkerOptions) {
        const hold = !blocked && String(url).endsWith('/kicad-wasm/worker.js')
        if (hold) {
          blocked = true
          const placeholder = URL.createObjectURL(new Blob(['self.onmessage = () => {}'], { type: 'text/javascript' }))
          super(placeholder, options)
          URL.revokeObjectURL(placeholder)
          Object.assign(window, { plotterStarted: true })
        } else super(url, options)
        this.held = hold
      }
      terminate() {
        if (this.held) Object.assign(window, { plotterTerminated: true })
        super.terminate()
      }
    }
  })
  await importPcb(page)
  await page.getByRole('button', { name: 'Send to JLCPCB', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Download ZIP', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { plotterStarted: boolean }).plotterStarted)).toBe(true)
  await dialog.getByRole('button', { name: 'Close export', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { plotterTerminated: boolean }).plotterTerminated)).toBe(true)
  await page.getByRole('button', { name: 'Send to JLCPCB', exact: true }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download ZIP', exact: true }).click()])
  expect(unzipSync(readFileSync((await download.path())!))['Gerber_BoardOutlineLayer.GKO']).toBeDefined()
})

test('Send ZIP plots in the browser and uploads only the manufacturing ZIP', async ({ page }) => {
  await noGenerationService(page)
  await page.addInitScript(() => { window.open = () => null })
  let sent = false
  await page.route('**/api/jlcpcb/upload', async route => {
    const request = route.request()
    expect(request.headers()['content-type']).toBe('application/zip')
    const files = unzipSync(request.postDataBuffer()!)
    expect(files['Gerber_BoardOutlineLayer.GKO']).toBeDefined()
    expect(Object.keys(files).some(name => name.endsWith('.kicad_pcb'))).toBe(false)
    sent = true
    await route.fulfill({ json: { quoteUrl: 'https://cart.jlcpcb.com/quote/?homeUploadNum=synthetic-test' } })
  })
  await importPcb(page)
  expect(sent).toBe(false)
  await page.getByRole('button', { name: 'Send to JLCPCB', exact: true }).click()
  expect(sent).toBe(false)
  await page.getByRole('dialog').getByRole('button', { name: 'Send ZIP', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Open JLCPCB', exact: true })).toBeVisible({ timeout: 30000 })
  expect(sent).toBe(true)
})

test('a PCB without drilled holes exports with the real browser plotter', async ({ page }) => {
  await noGenerationService(page)
  let source = readFileSync(fixture, 'utf8')
  const pads: [number, number][] = []
  parseSExpr(source, (node, start, end) => { if (node[0] === 'pad' && node[2] === 'thru_hole') pads.push([start, end]) })
  for (const [start, end] of pads.sort((a, b) => b[0] - a[0])) source = source.slice(0, start) + source.slice(end)
  await page.goto('/')
  await page.getByRole('button', { name: 'Import PCB', exact: true }).click()
  await page.getByLabel('Choose board export').setInputFiles({ name: 'no-drills.kicad_pcb', mimeType: 'text/plain', buffer: Buffer.from(source) })
  await expect(page.getByRole('img', { name: 'no-drills front board preview', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Send to JLCPCB', exact: true }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('dialog').getByRole('button', { name: 'Download ZIP', exact: true }).click()])
  expect(unzipSync(readFileSync((await download.path())!))['Gerber_BoardOutlineLayer.GKO']).toBeDefined()
  await page.getByRole('button', { name: 'Close export', exact: true }).click()
  await page.getByRole('button', { name: 'Create panel', exact: true }).click()
  await expect(page.getByRole('img', { name: 'Panel front preview', exact: true })).toBeVisible({ timeout: 40000 })
  const [panel] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download ZIP', exact: true }).click()])
  expect(unzipSync(readFileSync((await panel.path())!))['Gerber_BoardOutlineLayer.GKO']).toBeDefined()
})

test('a filled KiCad ground zone opens the plotted mask without changing the plotted copper', async ({ page }) => {
  test.setTimeout(90000)
  await noGenerationService(page)
  const zone = `
    (zone (net "GND") (layer "F.Cu") (uuid "0d2597b0-d4be-4400-ab32-a0f4c4e23a10")
      (hatch edge 0.5) (connect_pads (clearance 0.5)) (min_thickness 0.25)
      (fill yes (thermal_gap 0.3) (thermal_bridge_width 0.3))
      (polygon (pts (xy 47 24) (xy 62 24) (xy 62 34) (xy 47 34)))
      (filled_polygon (layer "F.Cu") (pts (xy 47 24) (xy 62 24) (xy 62 34) (xy 47 34))))`
  const source = readFileSync(fixture, 'utf8').replace(/\)\s*$/, `${zone}\n)`)
  await page.goto('/')
  await page.getByRole('button', { name: 'Import PCB', exact: true }).click()
  await page.getByLabel('Choose board export').setInputFiles({
    name: 'ground-pour.kicad_pcb', mimeType: 'text/plain', buffer: Buffer.from(source)
  })
  const board = page.getByRole('img', { name: 'ground-pour front board preview', exact: true })
  await expect(board).toBeVisible()
  const downloadZip = async () => {
    await page.getByRole('button', { name: 'Send to JLCPCB', exact: true }).click()
    const dialog = page.getByRole('dialog')
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Download ZIP', exact: true }).click()
    ])
    const files = unzipSync(readFileSync((await download.path())!))
    await page.keyboard.press('Escape')
    return files
  }
  const before = await downloadZip()
  await page.getByRole('button', { name: 'Live paint (K)', exact: true }).click()
  await page.getByRole('button', { name: 'Expose Existing Copper', exact: true }).click()
  const point = await board.locator('[data-board-side="front"] [data-board-coordinates]').evaluate(g => {
    const { x, y } = new DOMPoint(55, 29).matrixTransform((g as SVGGraphicsElement).getScreenCTM()!)
    return { x, y }
  })
  await page.mouse.click(point.x, point.y)
  await expect(page.getByRole('button', { name: 'Delete Exposed GND copper', exact: true })).toBeVisible()
  const after = await downloadZip()
  const gerber = (file: Uint8Array) => Buffer.from(file).toString()
    .replace(/^(?:G04 EasyEDA|G04 Created by KiCad|%TF\.CreationDate,|%ADD\d+C,0\.01\d{2}\*%)[^\n]*\n/gm, '')
  expect(gerber(after['Gerber_TopLayer.GTL']!)).toEqual(gerber(before['Gerber_TopLayer.GTL']!))
  const regions = (file: Uint8Array) => gerber(file).match(/^G36\*$/gm)?.length ?? 0
  expect(regions(after['Gerber_TopSolderMaskLayer.GTS']!)).toBe(regions(before['Gerber_TopSolderMaskLayer.GTS']!) + 1)
})
