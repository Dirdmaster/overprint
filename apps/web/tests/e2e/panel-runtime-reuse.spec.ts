import { test, expect, type Page } from '@playwright/test'

const openPanel = async (page: Page) => {
  await page.goto('/')
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open project', exact: true }).click()])
  await picker.setFiles('tests/fixtures/panels/coupon-a.overprint')
  await page.getByRole('button', { name: 'Create panel', exact: true }).click()
}

test('settings changes reuse the loaded fabrication runtime', async ({ page }) => {
  let runtimeLoads = 0
  page.on('request', request => { if (request.url().includes('/panel-cam/pyodide.asm.wasm')) runtimeLoads++ })
  await page.route('**/api/kikit', route => route.fulfill({ json: { available: false } }))
  await openPanel(page)
  const download = page.getByRole('button', { name: 'Download ZIP', exact: true })
  await expect(download).toBeEnabled({ timeout: 40000 })
  for (const radius of ['1', '0']) {
    await page.getByLabel('Routing radius (mm)').fill(radius)
    await expect(download).toBeDisabled()
    await expect(download).toBeEnabled({ timeout: 40000 })
  }
  expect(runtimeLoads).toBe(1)
})

test('a cancelled native request does not block or overwrite the latest settings', async ({ page }) => {
  test.setTimeout(60000)
  let release!: () => void
  let markStarted!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { markStarted = resolve })
  let requests = 0
  await page.route('**/api/kikit', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { available: true } })
    requests++
    if (requests === 1) {
      markStarted()
      await held
      await route.fulfill({ status: 503, json: { statusMessage: 'Old settings failed' } }).catch(() => {})
    } else await route.fulfill({ status: 503, json: { statusMessage: 'Latest settings failed' } })
  })
  try {
    await openPanel(page)
    await started
    await page.getByLabel('Routing gap (mm)').fill('3')
    await expect(page.getByRole('alert')).toContainText('Latest settings failed', { timeout: 10000 })
    release()
    await expect(page.getByRole('alert')).not.toContainText('Old settings failed')
    await expect(page.getByRole('button', { name: 'Download ZIP', exact: true })).toBeDisabled()
  } finally { release() }
})

test('changed settings interrupt a blocked fabrication worker and recover the latest preview', async ({ page }) => {
  test.setTimeout(30000)
  await page.addInitScript(() => {
    const NativeWorker = window.Worker
    let first = true
    Object.assign(window, { blockedPanelJobStarted: false })
    window.Worker = class extends NativeWorker {
      private blocked: boolean
      constructor(url: string | URL, options?: WorkerOptions) {
        const block = first && String(url).includes('panelCam.worker')
        if (block) {
          first = false
          const script = URL.createObjectURL(new Blob(['self.onmessage = () => { while (true) {} }'], { type: 'text/javascript' }))
          super(script, options)
          URL.revokeObjectURL(script)
        } else super(url, options)
        this.blocked = block
      }
      postMessage(message: unknown, transfer?: Transferable[]) {
        if (this.blocked && (message as { type?: string }).type === 'build') Object.assign(window, { blockedPanelJobStarted: true })
        super.postMessage(message, transfer ?? [])
      }
    }
  })
  await page.route('**/api/kikit', route => route.fulfill({ json: { available: false } }))
  await openPanel(page)
  await expect.poll(() => page.evaluate(() => (window as unknown as { blockedPanelJobStarted: boolean }).blockedPanelJobStarted)).toBe(true)
  await page.getByLabel('Routing radius (mm)').fill('1')
  await expect(page.getByRole('button', { name: 'Download ZIP', exact: true })).toBeEnabled({ timeout: 10000 })
})
