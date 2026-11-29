import { test, expect, type Page } from '@playwright/test'

const openPanel = async (page: Page) => {
  await page.goto('/')
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Open project', exact: true }).click(),
  ])
  await picker.setFiles('tests/fixtures/panels/coupon-a.overprint')
  await page.getByRole('button', { name: 'Create panel', exact: true }).click()
}

test('new panels prefer available KiKit instead of the legacy padded generator', async ({ page }) => {
  await page.route('**/api/kikit', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { available: true, engine: 'kikit', version: '1.7.2' } })
    : route.fulfill({ status: 503, json: { statusMessage: 'Test generation unavailable' } }))
  await openPanel(page)
  await expect(page.getByRole('combobox', { name: /^Panel generator/ })).toHaveValue('kikit')
  await expect(page.getByRole('combobox', { name: 'Panel frame', exact: true })).toHaveCount(0)
  await expect(page.getByText('Full frame on all sides.', { exact: true })).toBeVisible()
})

test('pending generation never displays an invented panel or enables fabrication export', async ({ page }) => {
  test.setTimeout(60000)
  let release!: () => void
  let started!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const requested = new Promise<void>(resolve => { started = resolve })
  await page.route('**/api/kikit', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { available: true } })
    started()
    await held
    await route.fulfill({ status: 503, json: { statusMessage: 'Test generation unavailable' } })
  })
  try {
    await openPanel(page)
    await page.getByRole('combobox', { name: /^Panel generator/ }).selectOption('kikit')
    await requested
    await expect(page.getByRole('img', { name: 'Panel front preview' })).toHaveCount(0)
    await expect(page.getByText('Generating panel with KiKit…', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download ZIP', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Send to JLCPCB', exact: true })).toBeDisabled()
    release()
    await expect(page.getByRole('alert')).toContainText('Test generation unavailable')
    await expect(page.getByRole('img', { name: 'Panel front preview' })).toHaveCount(0)
  } finally { release() }
})

test('new panels wait for a slow successful KiKit capability probe', async ({ page }) => {
  await page.route('**/api/kikit', async route => {
    if (route.request().method() !== 'GET') return route.fulfill({ status: 503, json: { statusMessage: 'Test generation unavailable' } })
    await new Promise(resolve => setTimeout(resolve, 3500))
    await route.fulfill({ json: { available: true } })
  })
  await openPanel(page)
  await expect(page.getByRole('combobox', { name: /^Panel generator/ })).toHaveValue('kikit', { timeout: 10000 })
})

test('legacy saved panels retain their browser geometry when KiKit becomes available', async ({ page }) => {
  const { readFileSync } = await import('node:fs')
  const composition = readFileSync('tests/fixtures/panels/coupon-a.overprint', 'utf8')
  const backup = {
    format: 'overprint-workspace', version: 1, projects: [], libraries: [],
    panels: [{
      version: 1, id: 'legacy-panel', name: 'Legacy frame', revision: 1, updatedAt: 0,
      rows: 1, columns: 2, gap: 2.5, stackupConfirmed: true,
      designs: [{ id: 'legacy-source', name: 'coupon-a', revision: 1, updatedAt: 0, quantity: 2, composition }],
      placements: [{ source: 0, x: 7.5, y: 7.5, rotation: 0 }, { source: 0, x: 35, y: 7.5, rotation: 0 }],
    }],
  }
  await page.route('**/api/kikit', route => route.fulfill({ json: { available: true } }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Projects', exact: true }).click()
  await page.getByLabel('Choose workspace backup').setInputFiles({
    name: 'legacy.overprint-workspace', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  })
  await page.getByRole('button', { name: 'Import backup copies' }).click()
  await expect(page.getByRole('status')).toContainText('Backup imported as copies')
  await page.getByRole('link', { name: 'New panel', exact: true }).click()
  await page.getByRole('combobox', { name: 'Open saved panel' }).selectOption({ label: 'Legacy frame restored' })
  await expect(page.getByRole('combobox', { name: /^Panel generator/ })).toHaveValue('browser')
  await expect(page.getByText('67.50 × 46.00 mm · 2 copies')).toBeVisible({ timeout: 40000 })
})

test('raw PCB panel shows missing fabrication instead of asking to add the selected project', async ({ page }) => {
  await page.route('**/api/kicad', route => route.fulfill({ json: { available: false } }))
  await page.route('**/api/kikit', route => route.fulfill({ json: { available: false } }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Import PCB', exact: true }).click()
  await page.getByLabel('Choose board export').setInputFiles('tests/fixtures/browser-import.kicad_pcb')
  await expect(page.getByRole('img', { name: 'browser-import front board preview' })).toBeVisible()
  await page.getByRole('button', { name: 'Create panel', exact: true }).click()
  const preview = page.getByRole('region', { name: 'Panel preview', exact: true })
  await expect(preview.getByRole('alert')).toContainText('Gerbers and drill files')
  await expect(preview.getByText('Add a saved project to preview the panel.', { exact: true })).toHaveCount(0)
  await expect(preview.getByRole('link', { name: '← Back to editor', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download ZIP', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Send to JLCPCB', exact: true })).toBeDisabled()
})
