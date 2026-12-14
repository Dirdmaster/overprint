import { test, expect } from '@playwright/test'
import { routeGeist } from '../../../apps/web/tests/fixtures/googleFontFixture'

for (const operation of ['add', 'edit']) for (const interrupt of ['abort', 'edit', 'deadline']) test(`guarded text ${operation} preserves the document after ${interrupt} during font loading`, async ({ page }) => {
  await routeGeist(page)
  await page.goto('/tests/index.html')
  await page.evaluate(async operation => {
    const win = window as any, editor = win.controllers[0]
    win.definition = { type: 'text', font: 'google-fonts-v1', weight: 400, google: { family: 'Geist', variant: 'regular', version: 'v1', id: '9'.repeat(64) }, content: 'Original', size: 4, align: 'left', letterSpacing: 0, lineHeight: 1.2, fill: '#ffffff' }
    if (operation === 'edit') win.textId = await editor.addText(win.definition, 5, 6)
  }, operation)
  let release!: () => void, seen!: () => void
  const gate = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { seen = resolve })
  await page.route('**/api/fonts/file?*', async route => { seen(); await gate; await route.fallback() })
  await page.evaluate(({ operation, interrupt }) => {
    const win = window as any, editor = win.controllers[0]
    win.cancelText = new AbortController()
    const options = { signal: win.cancelText.signal, deadline: Date.now() + (interrupt === 'deadline' ? 1000 : 10000), side: 'back' }
    const work = operation === 'add'
      ? editor.addText(win.definition, 1, 2, options)
      : editor.editText(win.textId, { content: 'Replacement', weight: 700, google: { ...win.definition.google, variant: '700', id: '8'.repeat(64) } }, options)
    win.textResult = work.then(() => ({ rejected: false }), (error: Error) => ({ rejected: true, message: error.message }))
  }, { operation, interrupt })
  await started
  if (interrupt === 'deadline') await page.waitForTimeout(1050)
  const before = await page.evaluate(interrupt => {
    const win = window as any, editor = win.controllers[0]
    if (interrupt === 'abort') win.cancelText.abort()
    if (interrupt === 'edit') editor.createLayer('layer')
    return editor.getDocument()
  }, interrupt)
  release()
  const result = await page.evaluate(async () => ({ result: await (window as any).textResult, document: (window as any).controllers[0].getDocument() }))
  expect(result.result.rejected).toBe(true)
  expect(result.document).toEqual(before)
  expect(result.document.side).toBe('front')
})

test('host text and SVG can be placed on the back without changing the viewed side', async ({ page }) => {
  await routeGeist(page)
  await page.goto('/tests/index.html')
  const document = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    await editor.addText({ type: 'text', font: 'google-fonts-v1', weight: 400, google: { family: 'Geist', variant: 'regular', version: 'v1', id: '9'.repeat(64) }, content: 'Back', size: 4, align: 'left', letterSpacing: 0, lineHeight: 1.2, fill: '#ffffff' }, 1, 2, { side: 'back' })
    await editor.addGraphicAt(new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10H0z" fill="#ff6600"/></svg>'], "back.svg"), {name:"Back SVG",side:"back",x:5,y:5,width:5,height:5})
    return editor.getDocument()
  })
  expect(document.side).toBe('front')
  expect(document.artwork[0]).toMatchObject({ side: 'back', x: 1, y: 2 })
})
