import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { unzipSync, strFromU8 } from 'fflate'

test('manufacturing warnings leave panel preview, ZIP download and JLC send available', async ({ page }) => {
  test.setTimeout(60000)
  await page.route('**/api/kikit', route => route.fulfill({ json: { available: false } }))
  const project = JSON.parse(readFileSync('tests/fixtures/panels/coupon-a.overprint', 'utf8'))
  project.board.fabrication.files['fabrication/F_Cu.gbr'] = project.board.fabrication.files['fabrication/F_Cu.gbr']
    .replace('M02*', '%ADD99C,1.000000*%\nD99*\nX10000000Y-21000000D03*\nM02*')
  await page.goto('/')
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Open project', exact: true }).click(),
  ])
  await picker.setFiles({ name: 'edge-copper.overprint', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) })
  await page.getByRole('button', { name: 'Create panel', exact: true }).click()
  await expect(page.getByRole('img', { name: 'Panel front preview', exact: true })).toBeVisible({ timeout: 40000 })
  const downloadButton = page.getByRole('button', { name: 'Download ZIP', exact: true })
  await expect(downloadButton).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Send to JLCPCB', exact: true })).toBeEnabled()
  const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])
  const files = unzipSync(readFileSync((await download.path())!))
  await expect(page.getByRole('status', { name: 'Panel warnings' })).toContainText('Copper crosses')
  expect(strFromU8(files['PANEL_WARNINGS.txt']!)).toContain('Copper crosses')
  expect(Object.keys(files).some(name => name.endsWith('.GKO'))).toBe(true)
  await page.getByLabel('Rows', { exact: true }).fill('2')
  await expect(downloadButton).toBeEnabled({ timeout: 40000 })
  const [updated] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])
  expect(strFromU8(unzipSync(readFileSync((await updated.path())!))['PANEL_WARNINGS.txt']!)).toContain('Copper crosses')
})
