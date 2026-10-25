import { test, expect } from '@playwright/test'
import { componentBoard } from '../../../apps/web/tests/fixtures/componentBoard'

test('matte black selects neutral ink while finish stays isolated preview state', async ({ page }) => {
  await page.goto('/tests/index.html')
  const first = page.locator('overprint-editor').first()
  const second = page.locator('overprint-editor').nth(1)
  const before = await page.evaluate(() => (window as any).controllers[0].getDocument())
  await first.getByRole('combobox', { name: '3D surface finish' }).selectOption('gloss')
  expect(await page.evaluate(() => (window as any).controllers[0].getDocument())).toEqual(before)
  await expect(second.getByRole('combobox', { name: '3D surface finish' })).toHaveValue('matte')
  await page.evaluate(() => (window as any).controllers[0].setMaskColor('#ffffff'))
  await first.getByRole('button', { name: 'Matte black', exact: true }).click()
  await expect(first.getByRole('combobox', { name: '3D surface finish' })).toHaveValue('matte')
  await expect(first.getByRole('button', { name: 'Printed background: Black', exact: true })).toBeVisible()
  expect(await page.evaluate(() => (window as any).controllers[0].getDocument())).toEqual({ ...before, mask: '#161616' })
  await expect(first.getByText('Printed over white solder mask.', { exact: true })).toBeVisible()
})

test('SDK properties change the live 3D surface without changing the document', async ({ page }) => {
  await page.goto('/tests/index.html?parts')
  const fixture = componentBoard()
  await page.evaluate(async ({ data, name }) => {
    const editor = (window as any).controllers[0]
    await editor.loadBoard(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name))
    editor.setView('3d')
  }, { data: fixture.buffer.toString('base64'), name: fixture.name })
  const canvas = page.locator('overprint-canvas').getByRole('img', { name: 'Demo board assembled 3D preview' })
  await expect(canvas).toBeVisible()
  await expect(page.locator('overprint-canvas').getByText('Loading component models…')).toHaveCount(0)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const before = await page.evaluate(() => (window as any).controllers[0].getDocument())
  const matte = (await canvas.screenshot()).toString('base64')
  await page.locator('overprint-properties').getByRole('combobox', { name: '3D surface finish' }).selectOption('gloss')
  await expect.poll(async () => (await canvas.screenshot()).toString('base64')).not.toBe(matte)
  expect(await page.evaluate(() => (window as any).controllers[0].getDocument())).toEqual(before)
  await expect(page.getByRole('alert')).toHaveCount(0)
})
