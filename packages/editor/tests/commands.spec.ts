import { test, expect } from '@playwright/test'

test('replacing a graphic is atomic, preserves identity and placement, and undoes once', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    const svg = (fill: string) => new File([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${fill}"/></svg>`], 'graphic.svg')
    const id = await editor.addGraphicAt(svg('red'), { name: 'Original', side: 'back', x: 11, y: 12, width: 13, height: 14 })
    editor.transformGraphic(id, { rotation: 23 })
    const before = editor.getDocument()
    await editor.replaceGraphic(id, svg('blue'))
    const after = editor.getDocument()
    editor.undo()
    const undone = editor.getDocument()
    editor.redo()
    const redone = editor.getDocument()
    let rejected = false
    try { await editor.replaceGraphic(id, new File(['<svg><script/></svg>'], 'invalid.svg')) } catch { rejected = true }
    return { before, after, undone, redone, rejected, final: editor.getDocument() }
  })
  expect(result.after.artwork[0]).toMatchObject({ ...result.before.artwork[0], source: expect.stringContaining('blue') })
  expect(result.undone).toEqual(result.before)
  expect(result.redone).toEqual(result.after)
  expect(result.rejected).toBe(true)
  expect(result.final).toEqual(result.after)
})

for (const interrupt of ['cancel', 'edit', 'rename']) test(`replacement preserves existing artwork after ${interrupt}`, async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async interrupt => {
    const editor = (window as any).controllers[0]
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/></svg>'
    const id = await editor.addGraphicAt(new File([svg], 'original.svg'), { name: 'Original', side: 'front', x: 1, y: 2, width: 3, height: 4 })
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    const file = new File([svg.replace('red', 'blue')], 'replacement.svg')
    const originalText = file.text.bind(file)
    file.text = async () => { await pending; return originalText() }
    const controller = new AbortController()
    const replacing = editor.replaceGraphic(id, file, { signal: controller.signal }).then(() => false, () => true)
    if (interrupt === 'cancel') controller.abort()
    else if (interrupt === 'edit') editor.transformGraphic(id, { x: 9 })
    else editor.renameLayer(id, 'Renamed while loading')
    const preserved = editor.getDocument()
    release()
    const rejected = await replacing
    return { rejected, preserved, after: editor.getDocument() }
  }, interrupt)
  expect(result.rejected).toBe(true)
  expect(result.after).toEqual(result.preserved)
})
