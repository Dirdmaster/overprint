import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'

const openPanel = async (page: Page) => {
  await page.goto('/')
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open project', exact: true }).click(),
  ])
  await picker.setFiles('tests/fixtures/panels/coupon-a.overprint')
  await page.getByRole('button', { name: 'Create panel', exact: true }).click()
  await expect(page.getByRole('img', { name: 'Panel front preview', exact: true })).toBeVisible({ timeout: 40000 })
}

for (const engine of ['browser', 'kikit']) test(`${engine} builds fabrication only on export and reuses the displayed snapshot`, async ({ page }) => {
  test.setTimeout(90000)
  test.skip(engine === 'kikit' && !process.env.OVERPRINT_KIKIT_TEST_PYTHON, 'Requires native KiKit')
  if (engine === 'browser') await page.route('**/api/kikit', route => route.fulfill({ json: { available: false } }))
  let wasm = 0, nativeCalls = 0
  page.on('request', request => {
    if (request.url().includes('/panel-cam/pyodide.asm.wasm')) wasm++
    if (request.url().endsWith('/api/kikit') && request.method() === 'POST') {
      nativeCalls++
      expect(request.postDataJSON().sources.every((source: object) => !('files' in source))).toBe(true)
    }
  })
  await page.addInitScript(() => {
    Object.assign(window, { fullPanelBuilds: 0 })
    const NativeWorker = window.Worker
    window.Worker = class extends NativeWorker {
      postMessage(message: unknown, transfer?: Transferable[]) {
        const job = message as { type?: string; job?: { preview?: boolean } }
        if (job.type === 'build' && !job.job?.preview) (window as unknown as { fullPanelBuilds: number }).fullPanelBuilds++
        super.postMessage(message, transfer ?? [])
      }
    }
  })
  await openPanel(page)
  const preview = page.getByRole('img', { name: 'Panel front preview', exact: true })
  const outline = await preview.locator('mask path').first().getAttribute('d')
  await expect(page.getByText('Geometry preview. Manufacturing files and checks are generated when you export.', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { fullPanelBuilds: number }).fullPanelBuilds)).toBe(0)
  if (engine === 'kikit') expect(wasm).toBe(0)
  const callsBeforeExport = nativeCalls
  const downloadButton = page.getByRole('button', { name: 'Download ZIP', exact: true })
  const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])
  const files = unzipSync(readFileSync((await download.path())!))
  expect(files['Gerber_BoardOutlineLayer.GKO']).toBeDefined()
  expect(await preview.locator('mask path').first().getAttribute('d')).toBe(outline)
  expect(nativeCalls).toBe(callsBeforeExport)
  expect(await page.evaluate(() => (window as unknown as { fullPanelBuilds: number }).fullPanelBuilds)).toBe(1)
  await expect(page.getByText('Geometry preview. Manufacturing files and checks are generated when you export.', { exact: true })).toHaveCount(0)
  const [again] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])
  expect(readFileSync((await again.path())!)).toEqual(readFileSync((await download.path())!))
  expect(await page.evaluate(() => (window as unknown as { fullPanelBuilds: number }).fullPanelBuilds)).toBe(1)
})

test('failed native packaging preserves the preview and retries, then settings invalidate the package', async ({ page }) => {
  test.skip(!process.env.OVERPRINT_KIKIT_TEST_PYTHON, 'Requires native KiKit')
  await page.addInitScript(() => {
    const NativeWorker = window.Worker
    let fail = true
    window.Worker = class extends NativeWorker {
      postMessage(message: unknown, transfer?: Transferable[]) {
        const job = message as { type?: string; id?: number }
        if (job.type === 'build' && fail) {
          fail = false
          queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: { id: job.id, error: 'Packaging retry test' } })))
          return
        }
        super.postMessage(message, transfer ?? [])
      }
    }
  })
  await openPanel(page)
  const preview = page.getByRole('img', { name: 'Panel front preview', exact: true })
  const before = await preview.getAttribute('viewBox')
  const button = page.getByRole('button', { name: 'Download ZIP', exact: true })
  await button.click()
  await expect(page.getByRole('alert')).toHaveText('Packaging retry test')
  await expect(preview).toBeVisible()
  const [retry] = await Promise.all([page.waitForEvent('download'), button.click()])
  const oldFiles = unzipSync(readFileSync((await retry.path())!))
  await page.getByLabel('Rail width (mm)', { exact: true }).fill('7')
  await expect(preview).not.toHaveAttribute('viewBox', before!)
  const [updated] = await Promise.all([page.waitForEvent('download'), button.click()])
  const newFiles = unzipSync(readFileSync((await updated.path())!))
  expect(newFiles['Gerber_BoardOutlineLayer.GKO']).not.toEqual(oldFiles['Gerber_BoardOutlineLayer.GKO'])
})

test('leaving the panel during ZIP serialization cannot download the obsolete package', async ({ page }) => {
  test.skip(!process.env.OVERPRINT_KIKIT_TEST_PYTHON, 'Requires native KiKit')
  await page.addInitScript(() => {
    const state = window as unknown as { holdPanelEncryption: boolean; panelEncryptionWaiting: boolean; releasePanelEncryption: () => void }
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle)
    crypto.subtle.encrypt = async (...args: Parameters<SubtleCrypto['encrypt']>) => {
      const result = await encrypt(...args)
      if (state.holdPanelEncryption) {
        state.panelEncryptionWaiting = true
        await new Promise<void>(resolve => { state.releasePanelEncryption = resolve })
      }
      return result
    }
  })
  await openPanel(page)
  await page.evaluate(() => { (window as unknown as { holdPanelEncryption: boolean }).holdPanelEncryption = true })
  let downloads = 0
  page.on('download', () => downloads++)
  await page.getByRole('button', { name: 'Download ZIP', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { panelEncryptionWaiting: boolean }).panelEncryptionWaiting)).toBe(true)
  await page.getByRole('link', { name: 'Back to editor', exact: false }).click()
  await page.evaluate(() => {
    const state = window as unknown as { holdPanelEncryption: boolean; releasePanelEncryption: () => void }
    state.holdPanelEncryption = false
    state.releasePanelEncryption()
  })
  await expect(page.getByRole('button', { name: 'Create panel', exact: true })).toBeVisible()
  // Let the real remaining encryption and report generation finish after release.
  await page.waitForTimeout(1000)
  expect(downloads).toBe(0)
})

test('native Send prepares the package only on Send ZIP', async ({ page, context }) => {
  test.skip(!process.env.OVERPRINT_KIKIT_TEST_PYTHON, 'Requires native KiKit')
  let wasm = 0
  page.on('request', request => { if (request.url().includes('/panel-cam/pyodide.asm.wasm')) wasm++ })
  let files: ReturnType<typeof unzipSync> | undefined
  const quoteUrl = 'https://cart.jlcpcb.com/quote/?homeUploadNum=lazy-panel'
  await page.route('**/api/jlcpcb/upload', async route => {
    files = unzipSync(route.request().postDataBuffer()!)
    await route.fulfill({ json: { quoteUrl } })
  })
  await context.route('https://cart.jlcpcb.com/**', route => route.fulfill({ body: 'Panel quote' }))
  await openPanel(page)
  await page.getByRole('button', { name: 'Send to JLCPCB', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  expect(wasm).toBe(0)
  expect(files).toBeUndefined()
  const popup = page.waitForEvent('popup')
  await dialog.getByRole('button', { name: 'Send ZIP', exact: true }).click()
  await expect(await popup).toHaveURL(quoteUrl)
  expect(wasm).toBe(1)
  expect(files?.['Gerber_BoardOutlineLayer.GKO']).toBeDefined()
})
