import { test, expect } from '@playwright/test'

test('PCB update retains source without running a native service or browser plotter', async ({ page }) => {
  let plotters = 0
  const nativeCalls: string[] = []
  page.on('worker', worker => { if (worker.url().endsWith('/kicad-wasm/worker.js')) plotters++ })
  await page.route('**/api/kicad', route => { nativeCalls.push(route.request().url()); return route.abort() })
  await page.goto('/')
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Open project', exact: true }).click(),
  ])
  await picker.setFiles('tests/fixtures/panels/coupon-a.overprint')
  await page.getByRole('tab', { name: 'Board', exact: true }).click()
  await page.getByLabel('Choose PCB update').setInputFiles('tests/fixtures/browser-import.kicad_pcb')
  const review = page.getByRole('dialog', { name: 'Review PCB update', exact: true })
  await expect(review).toBeVisible({ timeout: 40000 })
  await review.getByRole('button', { name: 'Save revision and apply', exact: true }).click()
  await expect(review).not.toBeVisible()
  await expect(page.getByRole('note', { name: 'PCB file import' })).toContainText('Manufacturing files are generated when you export.')
  expect(nativeCalls).toEqual([])
  expect(plotters).toBe(0)
})
