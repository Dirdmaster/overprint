import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { unzipSync, strFromU8 } from 'fflate'
import { straightCoupon } from '../fixtures/panels/straight-coupon'

test('new browser panels use distributed Augusta-style tabs and compact scored frames', async ({ page }) => {
  await page.route('**/api/kikit', route => route.fulfill({ json: { available: false } }))
  await page.goto('/')
  const picker = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Open project', exact: true }).click()
  await (await picker).setFiles(straightCoupon())
  await page.getByRole('button', { name: 'Create panel', exact: true }).click()
  await expect(page.getByLabel('Rail width (mm)')).toHaveValue('8')
  await expect(page.getByLabel('Routing gap (mm)')).toHaveValue('2')
  const download = page.getByRole('button', { name: 'Download ZIP', exact: true })
  await expect(download).toBeEnabled({ timeout: 60000 })
  const event = page.waitForEvent('download')
  await download.click()
  const files = unzipSync(readFileSync((await (await event).path())!))
  const holes = [...strFromU8(files['Drill_NPTH_Through.DRL']!).matchAll(/^X(-?[\d.]+)Y(-?[\d.]+)$/gm)]
    .map(([, x, y]) => [Number(x), -Number(y)])
  expect(holes).toHaveLength(40)
  expect(holes.filter(([, y]) => Math.abs(y! - 9.72) < .002)).toHaveLength(20)
  expect(holes.filter(([, y]) => Math.abs(y! - 41.28) < .002)).toHaveLength(20)
  await page.getByLabel('Separation method').selectOption('vcuts')
  await expect(download).toBeEnabled({ timeout: 60000 })
  const preview = page.getByRole('img', { name: 'Panel front preview' })
  expect((await preview.getAttribute('viewBox'))!.split(' ').map(Number).slice(2)).toEqual([70, 70])
  await expect(page.getByRole('checkbox', { name: /^Pad the full frame/ })).toHaveCount(0)
  await expect(page.getByText(/requires V-cut panels of at least 70/)).toHaveCount(0)
})
