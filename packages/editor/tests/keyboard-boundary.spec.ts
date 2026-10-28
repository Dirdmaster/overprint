import { test, expect } from '@playwright/test'

test('shortcuts work within a host keyboard boundary without leaking or editing inputs', async ({ page }) => {
  await page.goto('/tests/index.html')
  await page.evaluate(() => {
    const host = document.querySelector('overprint-editor')!
    host.addEventListener('keydown', event => event.stopPropagation())
    host.addEventListener('keyup', event => event.stopPropagation())
    ;(window as any).leaked = 0
    window.addEventListener('keydown', () => (window as any).leaked++)
  })
  const editor = page.locator('overprint-editor').first()
  await editor.getByRole('button', { name: 'Add layer', exact: true }).click()
  await editor.locator('.embedded-editor').focus()
  await page.keyboard.press('Delete')
  await expect.poll(() => page.evaluate(() => (window as any).controllers[0].getDocument().artwork.length)).toBe(0)
  await page.keyboard.press('Control+z')
  await expect.poll(() => page.evaluate(() => (window as any).controllers[0].getDocument().artwork.length)).toBe(1)
  await page.keyboard.press('Control+Shift+z')
  await expect.poll(() => page.evaluate(() => (window as any).controllers[0].getDocument().artwork.length)).toBe(0)
  await page.keyboard.press('Meta+z')
  await expect.poll(() => page.evaluate(() => (window as any).controllers[0].getDocument().artwork.length)).toBe(1)
  await page.keyboard.press('k')
  await expect(editor.getByRole('button', { name: 'Live paint (K)' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('v')
  await expect(editor.getByRole('button', { name: 'Select (V / M)' })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => (window as any).leaked)).toBe(0)
  expect(await page.evaluate(() => (window as any).controllers[1].getDocument().artwork.length)).toBe(0)
  await page.getByRole('textbox', { name: 'Host input' }).fill('keep me')
  await page.keyboard.press('Backspace')
  expect(await page.evaluate(() => (window as any).controllers[0].getDocument().artwork.length)).toBe(1)
})
