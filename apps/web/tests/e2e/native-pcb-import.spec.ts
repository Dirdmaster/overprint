import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const importFixture = async (page: Page) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Import PCB', exact: true }).click()
  await page.getByLabel('Choose board export').setInputFiles('tests/fixtures/browser-import.kicad_pcb')
}

test('failed native generation keeps the board usable and explains missing fabrication', async ({ page }) => {
  await page.route('**/api/kicad', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { available: true } })
    : route.fulfill({ status: 422, json: { statusMessage: 'Compatible KiCad required.' } }))
  await importFixture(page)
  await expect(page.getByRole('img', { name: 'browser-import front board preview' })).toBeVisible()
  await page.getByRole('tab', { name: 'Board', exact: true }).click()
  await page.getByText(/Import notes \(/).click()
  await expect(page.getByRole('note', { name: 'PCB file import' })).toContainText('Compatible KiCad required.')
})

test('closing import cancels native generation and does not replace the current board', async ({ page }) => {
  let started!: () => void
  let release!: () => void
  const requested = new Promise<void>(resolve => { started = resolve })
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/kicad', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { available: true } })
    started()
    await held
    await route.abort()
  })
  try {
    await importFixture(page)
    await requested
    await page.getByRole('button', { name: 'Close import', exact: true }).click()
    await expect(page.getByRole('img', { name: 'browser-import front board preview' })).toHaveCount(0)
  } finally { release() }
})

for (const backplane of [false, true]) test(`local ${backplane ? 'Backplane' : 'KiCad'} PCB import automatically saves native fabrication for panel export`, async ({ page }) => {
  test.skip(process.env.OVERPRINT_NATIVE_E2E !== '1', 'Requires an installed compatible KiCad CLI')
  test.setTimeout(90000)
  if (backplane) {
    await page.goto('/')
    await page.getByRole('button', { name: 'Import PCB', exact: true }).click()
    const text = readFileSync('tests/fixtures/browser-import.kicad_pcb', 'utf8')
      .replace('(version 20260206)', '(version 20261031)')
      .replace('(generator_version "10.0")', '(generator_version "10.99")')
      .replace('(at 20 38 90)', '(transform (translate 20 38) (rotate 90) (scale 1 1))')
      .replace('(at 52 38 150)', '(transform (translate 52 38) (rotate 150) (scale 1 1))')
    await page.getByLabel('Choose board export').setInputFiles({ name: 'browser-import.kicad_pcb', mimeType: 'text/plain', buffer: Buffer.from(text) })
  } else await importFixture(page)
  await expect(page.getByRole('img', { name: 'browser-import front board preview' })).toBeVisible({ timeout: 60000 })
  await page.getByRole('tab', { name: 'Board', exact: true }).click()
  await expect(page.getByRole('note', { name: 'PCB file import' })).toContainText('Native Gerbers and drill files generated')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByRole('status')).toContainText('All changes saved')
  await page.reload()
  await page.getByRole('tab', { name: 'Board', exact: true }).click()
  await expect(page.getByRole('note', { name: 'PCB file import' })).toContainText('Native Gerbers and drill files generated')
  await page.getByLabel('Choose PCB update').setInputFiles('tests/fixtures/browser-import.kicad_pcb')
  const review = page.getByRole('dialog', { name: 'Review PCB update', exact: true })
  await expect(review).toBeVisible({ timeout: 60000 })
  await review.getByRole('button', { name: 'Save revision and apply', exact: true }).click()
  await expect(review).not.toBeVisible()
  await expect(page.getByRole('note', { name: 'PCB file import' })).toContainText('Native Gerbers and drill files generated')
  await page.getByRole('button', { name: 'Create panel', exact: true }).click()
  await expect(page.getByRole('img', { name: 'Panel front preview' })).toBeVisible({ timeout: 60000 })
  await expect(page.getByRole('button', { name: 'Download ZIP', exact: true })).toBeEnabled()
})


test('leaving the editor cancels an in-flight native PCB update', async ({ page }) => {
  let started!: () => void, release!: () => void
  const requested = new Promise<void>(resolve => { started = resolve })
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/kicad', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { available: true } })
    started()
    await held
    await route.abort()
  })
  try {
    await page.goto('/')
    await page.evaluate(() => {
      const original = window.fetch.bind(window)
      window.fetch = (input, init) => {
        if (String(input) === '/api/kicad' && init?.method === 'POST') {
          init.signal?.addEventListener('abort', () => { (window as unknown as { nativeCancelled: boolean }).nativeCancelled = true }, { once: true })
        }
        return original(input, init)
      }
    })
    const [picker] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Open project', exact: true }).click(),
    ])
    await picker.setFiles('tests/fixtures/panels/coupon-a.overprint')
    await page.getByRole('tab', { name: 'Board', exact: true }).click()
    await page.getByLabel('Choose PCB update').setInputFiles('tests/fixtures/browser-import.kicad_pcb')
    await requested
    await page.getByRole('button', { name: 'Projects', exact: true }).click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { nativeCancelled?: boolean }).nativeCancelled)).toBe(true)
    release()
    await expect(page.getByRole('dialog', { name: 'Review PCB update', exact: true })).toHaveCount(0)
  } finally { release() }
})
