import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { unzipSync, strFromU8 } from 'fflate'

const project = (name: string, width: number, height: number) => {
  const value = JSON.parse(readFileSync('tests/fixtures/panels/coupon-a.overprint', 'utf8'))
  const functions = { F_Cu: 'Copper,L1,Top', B_Cu: 'Copper,L2,Bot', F_Mask: 'Soldermask,Top', B_Mask: 'Soldermask,Bot', F_Silkscreen: 'Legend,Top', B_Silkscreen: 'Legend,Bot', Edge_Cuts: 'Profile,NP' }
  const files = Object.fromEntries(Object.entries(functions).map(([layer, role]) => [`fabrication/${layer}.gbr`, `%FSLAX46Y46*%\n%MOMM*%\n%TF.FileFunction,${role}*%\n%ADD10C,0.05*%\nD10*\nG01*\n${layer === 'Edge_Cuts' ? `X0Y0D02*\nX${width * 1e6}Y0D01*\nX${width * 1e6}Y${-height * 1e6}D01*\nX0Y${-height * 1e6}D01*\nX0Y0D01*\n` : ''}M02*\n`]))
  files['fabrication/NPTH.drl'] = 'M48\n; #@! TF.FileFunction,NonPlated,1,2,NPTH\nMETRIC\n%\nM30\n'
  value.board = { name, bounds: { x: 0, y: 0, width, height }, outline: `M0,0 L${width},0 L${width},${height} L0,${height} Z`, holes: '', layers: {}, fabrication: { version: 1, copperLayers: 2, originMm: [0, 0], files } }
  value.artwork = []
  return { name: `${name}.overprint`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) }
}

test('automatically packs mixed quantities and exports no score through the tall board', async ({ page }) => {
  test.setTimeout(90000)
  await page.route('**/api/kikit', route => route.fulfill({ json: { available: false } }))
  await page.goto('/')
  for (const file of [project('tall', 56, 100), project('small', 25, 44)]) {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open project', exact: true }).click()])
    await picker.setFiles(file)
    await expect(page.getByRole('img', { name: `${file.name.replace('.overprint', '')} front board preview`, exact: true })).toBeVisible()
  }
  await page.goto('/panel')
  await page.getByLabel('Add saved project').selectOption({ label: 'tall' })
  await page.getByLabel('Add saved project').selectOption({ label: 'small' })
  await page.getByLabel('tall copies', { exact: true }).fill('1')
  await page.getByLabel('small copies', { exact: true }).fill('3')
  await page.getByLabel('Separation method').selectOption('vcuts')
  await expect(page.getByLabel('Columns', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Adjust placements', { exact: true })).toHaveCount(0)
  const preview = page.getByRole('img', { name: 'Panel front preview', exact: true })
  await expect(preview).toBeVisible({ timeout: 40000 })
  const transforms = () => preview.locator('g[transform^="translate"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('transform')))
  const positions = await transforms()
  expect(positions).toEqual(['translate(7 7) rotate(0)', 'translate(65 7) rotate(0)', 'translate(92 7) rotate(0)', 'translate(65 53) rotate(0)'])
  for (const [x1, y1, x2] of await preview.getByLabel('V-cut score lines').locator('line').evaluateAll(lines => lines.map(line => ['x1', 'y1', 'x2', 'y2'].map(key => Number(line.getAttribute(key)))))) {
    expect(x1 === x2 ? x1! <= 7 || x1! >= 63 : y1! <= 7 || y1! >= 107).toBe(true)
  }
  await page.getByLabel('Panel name', { exact: true }).fill('Compact panel')
  await page.getByRole('button', { name: 'Save panel', exact: true }).click()
  await expect(page.getByText('Panel saved in this browser.', { exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('combobox', { name: 'Open saved panel' }).selectOption({ label: 'Compact panel' })
  await expect(preview).toBeVisible({ timeout: 40000 })
  expect(await transforms()).toEqual(positions)
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download ZIP', exact: true }).click()])
  const files = unzipSync(readFileSync((await download.path())!))
  for (const [, x1, y1, x2] of strFromU8(files['V_Cuts.gbr']!).matchAll(/^X(-?\d+)Y(-?\d+)D02\*\nX(-?\d+)Y(-?\d+)D01\*$/gm)) {
    expect(x1 === x2 ? Number(x1) / 1e6 <= 7 || Number(x1) / 1e6 >= 63 : -Number(y1) / 1e6 <= 7 || -Number(y1) / 1e6 >= 107).toBe(true)
  }
  expect(strFromU8(files['PANEL_WARNINGS.txt']!)).toContain('routed slots')
})
