import { routeGeist } from '../../../apps/web/tests/fixtures/googleFontFixture'
import { test, expect } from '@playwright/test'

test('full editor layers and board properties round-trip through host documents', async ({ page }) => {
  await page.goto('/tests/index.html')
  const first = page.locator('overprint-editor').first()
  await expect(first.getByRole('toolbar', { name: 'Canvas tools' })).toBeVisible()
  await expect(first.locator('.embedded-editor')).toHaveCSS('background-image', /linear-gradient/)
  await expect(first.locator('aside > footer')).toHaveCSS('border-top-style', 'solid')
  await first.getByRole('button', { name: 'Add folder', exact: true }).click()
  await first.getByRole('button', { name: 'Add layer', exact: true }).click()
  const doc = await page.evaluate(() => (window as any).controllers[0].getDocument())
  expect(doc.artwork.map((item: any) => item.kind)).toEqual(['folder', 'layer'])
  expect(doc.mask).toBe('#161616')
  expect(await page.evaluate(() => (window as any).controllers[1].getDocument().artwork)).toEqual([])
  await page.evaluate(async doc => { (window as any).controllers[0].undo(); await (window as any).controllers[0].restore(doc) }, doc)
  expect(await page.evaluate(() => (window as any).controllers[0].getDocument())).toEqual(doc)
})

test('keyboard shortcuts stay inside the focused editor and ignore host input', async ({ page }) => {
  await page.goto('/tests/index.html')
  const [first, second] = [page.locator('overprint-editor').nth(0), page.locator('overprint-editor').nth(1)]
  await first.getByRole('button', { name: 'Live paint (K)', exact: true }).click()
  await expect(first.getByRole('button', { name: 'Live paint (K)' })).toHaveAttribute('aria-pressed', 'true')
  await expect(second.getByRole('button', { name: 'Select (V)' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('textbox', { name: 'Host input' }).fill('typing')
  await page.keyboard.press('v')
  await expect(first.getByRole('button', { name: 'Live paint (K)' })).toHaveAttribute('aria-pressed', 'true')
  await first.getByRole('img', { name: 'Interaction test front board preview' }).focus()
  await page.keyboard.press('v')
  await expect(first.getByRole('button', { name: 'Select (V)' })).toHaveAttribute('aria-pressed', 'true')
})

test('Live Paint hits real geometry inside the shadow root and saves native paint', async ({ page }) => {
  await page.goto('/tests/index.html')
  const first = page.locator('overprint-editor').first()
  await first.getByRole('button', { name: 'Live paint (K)' }).click()
  const point = await first.getByRole('img', { name: 'Interaction test front board preview' }).evaluate(svg => {
    const point = new DOMPoint(10, 10).matrixTransform((svg.querySelector('[data-native-silkscreen]') as SVGGraphicsElement).getScreenCTM()!)
    return { x: point.x, y: point.y }
  })
  await page.mouse.click(point.x, point.y)
  await expect.poll(() => page.evaluate(() => (window as any).controllers[0].getDocument().artwork.some((item: any) => item.nativeSilk))).toBe(true)
  await first.getByRole('button', { name: 'Undo', exact: true }).click()
  expect(await page.evaluate(() => (window as any).controllers[0].getDocument().artwork)).toEqual([])
})

test('invalid restore preserves current document and disposal tears down the editor', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    const before = editor.getDocument()
    let rejected = false
    try { await editor.restore({ ...before, mask: 'invalid' }) } catch { rejected = true }
    const unchanged = JSON.stringify(editor.getDocument()) === JSON.stringify(before)
    editor.destroy()
    return { rejected, unchanged }
  })
  expect(result).toEqual({ rejected: true, unchanged: true })
  await expect(page.locator('overprint-editor').first().getByRole('region', { name: 'Board workspace' })).toHaveCount(0)
  await expect(page.locator('overprint-editor').nth(1).getByRole('toolbar', { name: 'Canvas tools' })).toBeVisible()
})

test('changing the controller property mounts the new editor state', async ({ page }) => {
  await page.goto('/tests/index.html')
  await page.evaluate(() => {
    document.querySelectorAll('overprint-editor')[1].remove()
  })
  await page.waitForTimeout(20)
  await page.evaluate(() => {
    const controllers = (window as any).controllers
    controllers[1].setSide('back')
    ;(document.querySelector('overprint-editor') as any).controller = controllers[1]
  })
  await expect(page.getByRole('img', { name: 'Interaction test back board preview' })).toBeVisible()
  await page.getByRole('button', { name: 'Add layer', exact: true }).click()
  expect(await page.evaluate(() => (window as any).controllers.map((c: any) => c.getDocument().artwork.length))).toEqual([0, 1])
})

test('the bundled worker imports a PCB and resets artwork without affecting another editor', async ({ page }) => {
  await page.goto('/tests/index.html')
  await page.locator('overprint-editor').first().getByRole('button', { name: 'Add layer', exact: true }).click()
  const source = await (await import('node:fs/promises')).readFile(new URL('../../../apps/web/tests/fixtures/browser-import.kicad_pcb', import.meta.url), 'utf8')
  const result = await page.evaluate(async source => {
    const [first, second] = (window as any).controllers
    const previous = second.getDocument()
    await first.loadBoard(new File([source], 'Imported.kicad_pcb'))
    return { name: first.getDocument().board.name, artwork: first.getDocument().artwork, isolated: JSON.stringify(second.getDocument()) === JSON.stringify(previous) }
  }, source)
  expect(result).toEqual({ name: 'Imported', artwork: [], isolated: true })
})

for (const interrupt of ['replace', 'dispose']) {
  test(`checkpoint restore reports cancellation after ${interrupt}`, async ({ page }) => {
    await page.goto('/tests/index.html')
    const result = await page.evaluate(async interrupt => {
      const { controllers, createEditorHistory } = window as any
      const editor = controllers[0]
      const history = createEditorHistory(editor)
      history.checkpoint()
      const pending = history.restore()
      // Let restore start parsing before invalidating its generation.
      await Promise.resolve()
      if (interrupt === 'replace') editor.replaceBoard(editor.getDocument().board)
      else editor.destroy()
      return { applied: await pending, state: history.getState() }
    }, interrupt)
    expect(result.applied).toBe(false)
    expect(result.state.pending).toBe(false)
    expect(result.state.error).toBe('Checkpoint restore was cancelled.')
  })
}

test('host Google Fonts API preserves outlines, validates edits and isolates instances', async ({ page }) => {
  await routeGeist(page)
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const [first, second] = (window as any).controllers
    const catalogue = await (await fetch('/api/fonts/catalog?q=Geist&offset=0')).json()
    const f = catalogue.families[0], variant = f.variants[0]
    const id = await first.addText({ type: 'text', font: 'google-fonts-v1', weight: 400, google: { family: f.family, version: f.version, variant: variant.variant, id: variant.id }, content: 'API 3.3V', size: 3, fill: '#ffffff', align: 'left', letterSpacing: 0, lineHeight: 1.2 }, 10, 20)
    await first.editText(id, { fill: '#e63136', size: 4 })
    const doc = first.getDocument()
    let rejected = false
    try { await first.editText(id, { size: -1 }) } catch { rejected = true }
    const preserved = JSON.stringify(first.getDocument()) === JSON.stringify(doc)
    first.convertToSvg(id)
    const converted = first.getDocument().artwork[0].drawing === undefined
    first.undo()
    const restored = await first.restore(first.getDocument())
    return { rejected, preserved, converted, restored, drawing: first.getDocument().artwork[0].drawing, source: first.getDocument().artwork[0].source, isolated: second.getDocument().artwork.length === 0 }
  })
  expect(result).toMatchObject({ rejected: true, preserved: true, converted: true, restored: true, isolated: true, drawing: { font: 'google-fonts-v1', content: 'API 3.3V', size: 4, fill: '#e63136' } })
  expect(result.source).toContain('<path')
  expect(result.source).not.toContain('<text')
})

test('shape commands retain physical geometry, bounded lines and editable project metadata', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    const definition = { type: 'shape', shape: 'rectangle', width: 12, height: 8, radius: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 2, lineReverse: false }
    const id = editor.addShape(definition, 3, 4)
    editor.editShape(id, { width: 20 })
    editor.undo()
    const rectangle = editor.getDocument().artwork[0]
    editor.setSide('back')
    editor.addShape({ ...definition, shape: 'line', width: 10, height: 0 }, 5, 5)
    editor.addShape({ ...definition, shape: 'line', width: 0, height: 10 }, 6, 6)
    const document = editor.getDocument()
    await editor.restore(document)
    const restored = editor.getDocument()
    const bad = structuredClone(document)
    bad.artwork[0].drawing.fill = 'url(https://example.com/a.svg)'
    let rejected = false
    try { await editor.restore(bad) } catch { rejected = true }
    const changed = structuredClone(document)
    changed.artwork[0].drawing.width = 99
    let staleRejected = false
    try { await editor.restore(changed) } catch { staleRejected = true }
    return { rectangle, lines: restored.artwork.slice(1), equal: JSON.stringify(document) === JSON.stringify(restored), rejected, staleRejected }
  })
  expect(result.rectangle).toMatchObject({ x: 3, y: 4, width: 14, height: 10, drawing: { width: 12, height: 8 } })
  expect(result.rectangle.source).toContain('viewBox="0 0 14 10"')
  expect(result.rectangle.source).toContain('<rect x="1" y="1" width="12" height="8"')
  expect(result.lines[0]).toMatchObject({ width: 12, height: 2, side: 'back' })
  expect(result.lines[0].source).toContain('x1="1" y1="1" x2="11" y2="1"')
  expect(result.lines[1]).toMatchObject({ width: 2, height: 12, side: 'back' })
  expect(result.equal).toBe(true)
  expect(result.rejected).toBe(true)
  expect(result.staleRejected).toBe(true)
})

test('text commands preserve frozen outlines, scaling and failed-edit history', async ({ page }) => {
  await routeGeist(page)
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    const definition = { type: 'text', font: 'google-fonts-v1', weight: 400, google: { family: 'Geist', variant: 'regular', version: 'v1', id: '9'.repeat(64) }, content: 'AV\nPCB', size: 4, align: 'center', letterSpacing: .2, lineHeight: 1.3, fill: '#ffffff' }
    editor.setSide('back')
    const id = await editor.addText(definition, 5, 6)
    const original = editor.getDocument()
    await editor.editText(id, { content: 'Bold' })
    editor.undo()
    const undone = editor.getDocument()
    editor.redo()
    const redone = editor.getDocument()
    const invalid: string[] = []
    for (const patch of [{ content: 'Ω' }, { content: '  ' }, { content: 'a'.repeat(501) }, { size: -1 }]) {
      try { await editor.editText(id, patch) } catch (error) { invalid.push((error as Error).message) }
    }
    const preserved = JSON.stringify(editor.getDocument()) === JSON.stringify(redone)
    const scaled = structuredClone(original)
    scaled.artwork[0].width *= 2
    scaled.artwork[0].height *= 2
    scaled.artwork[0].rotation = 30
    await editor.restore(scaled)
    const frozen = editor.getDocument().artwork[0].source
    await editor.editText(id, { fill: '#ff0000' })
    const edited = editor.getDocument().artwork[0]
    const pending = editor.editText(id, { content: 'Late write' })
    editor.removeLayer(id)
    const deleted = await pending
    const adding = editor.addText(definition, 1, 1)
    editor.replaceBoard({ ...original.board, name: 'Another board' })
    const replaced = await adding
    const disposing = editor.addText(definition, 1, 1)
    editor.destroy()
    const disposed = await disposing
    return { original: original.artwork[0], undone: undone.artwork[0], changed: redone.artwork[0].source !== original.artwork[0].source, invalid: invalid.length, preserved, frozenEqual: frozen === original.artwork[0].source, edited, deleted, replaced, disposed }
  })
  expect(result.original.side).toBe('back')
  expect(result.original.source).toContain('<path')
  expect(result.original.source).not.toMatch(/<text|<image|href=/)
  expect(result.undone).toEqual(result.original)
  expect(result.changed).toBe(true)
  expect(result.invalid).toBe(4)
  expect(result.preserved).toBe(true)
  expect(result.frozenEqual).toBe(true)
  expect(result.edited).toMatchObject({ x: 5, y: 6, rotation: 30, side: 'back', drawing: { size: 8, letterSpacing: .4 } })
  expect(result.edited.width).toBeCloseTo(result.original.width * 2, 5)
  expect(result.deleted).toBe(false)
  expect(result.replaced).toBe(null)
  expect(result.disposed).toBe(null)
})


test('host board reads preserve edits and manufacturing reports missing PCB source', async ({ page }) => {
  await page.goto('/tests/index.html')
  const source = await (await import('node:fs/promises')).readFile(new URL('../../../apps/web/tests/fixtures/browser-import.kicad_pcb', import.meta.url), 'utf8')
  const result = await page.evaluate(async source => {
    const host = window as any
    const editor = host.controllers[0]
    editor.createLayer('layer')
    const before = JSON.stringify(editor.getDocument())
    const board = await host.readBoard(new File([source], 'host.kicad_pcb'))
    let error = ''
    try { await host.exportManufacturingZip(editor.getDocument()) } catch (e) { error = (e as Error).message }
    return { name: board.name, unchanged: JSON.stringify(editor.getDocument()) === before, error }
  }, source)
  expect(result.name).toBeTruthy()
  expect(result.unchanged).toBe(true)
  expect(result.error).toContain('original PCB')
})

test('host artwork commands validate, respect locks and share Undo with manual edits', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="red" d="M0 0h32v32H0z"/><path fill="white" d="M13 6h6v7h7v6h-7v7h-6v-7H6v-6h7z"/></svg>'
    const place = { name: 'Swiss flag', side: 'front', x: 4, y: 5, width: 12, height: 12 }
    const id = await editor.addGraphicAt(new File([svg], 'flag.svg'), place)
    const added = editor.getDocument().artwork.find((item: any) => item.id === id)
    editor.transformGraphic(id, { x: 7, rotation: 45 })
    const moved = editor.getDocument().artwork.find((item: any) => item.id === id)
    editor.undo()
    const undone = editor.getDocument().artwork.find((item: any) => item.id === id)
    const before = JSON.stringify(editor.getDocument())
    let rejected = 0
    for (const patch of [{ width: 0 }, { x: Infinity }, { side: 'back' }]) {
      try { editor.transformGraphic(id, patch) } catch { rejected++ }
    }
    try { await editor.addGraphicAt(new File(['<svg><script/></svg>'], 'bad.svg'), place) } catch { rejected++ }
    const intact = before === JSON.stringify(editor.getDocument())
    const locked = editor.getDocument(); locked.artwork[0].locked = true; await editor.restore(locked)
    try { editor.transformGraphic(id, { x: 9 }) } catch { rejected++ }
    try { editor.removeGraphic(id) } catch { rejected++ }
    const unlocked = editor.getDocument(); unlocked.artwork[0].locked = false; await editor.restore(unlocked)
    editor.removeGraphic(id)
    const removed = editor.getDocument().artwork.length === 0
    editor.undo()
    return { added, moved, undone, rejected, intact, removed, restored: editor.getDocument().artwork[0].id }
  })
  expect(result.added).toMatchObject({ name: 'Swiss flag', x: 4, y: 5, width: 12, height: 12, side: 'front' })
  expect(result.moved).toMatchObject({ x: 7, rotation: 45 })
  expect(result.undone).toEqual(result.added)
  expect(result.rejected).toBe(6)
  expect(result.intact).toBe(true)
  expect(result.removed).toBe(true)
  expect(result.restored).toBe(result.added.id)
})

test('host SVG import refuses cancellation and intervening document edits', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    const file = new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'], 'graphic.svg')
    const placement = { name:'Graphic',side:'front',x:1,y:2,width:3,height:3 }
    const cancelled = new AbortController(); cancelled.abort()
    let abort = false, changed = false
    try { await editor.addGraphicAt(file,placement,{signal:cancelled.signal}) } catch { abort = true }
    const pending = editor.addGraphicAt(file,placement)
    editor.createLayer('layer')
    try { await pending } catch { changed = true }
    return {abort,changed,items:editor.getDocument().artwork.map((item:any)=>item.kind)}
  })
  expect(result).toEqual({abort:true,changed:true,items:['layer']})
})


test('host SVG imports enforce an absolute deadline after reading the graphic', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    const now = Date.now, start = now()
    const file = new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>'], 'late.svg')
    const read = file.text.bind(file)
    file.text = async () => { const source = await read(); Date.now = () => start + 100; return source }
    let error = ''
    try { await editor.addGraphicAt(file,{name:'Late',side:'front',x:1,y:2,width:3,height:3},{deadline:start+50}) }
    catch (caught) { error = (caught as Error).message }
    finally { Date.now = now }
    return {error,artwork:editor.getDocument().artwork,canUndo:editor.getState().canUndo}
  })
  expect(result.error).toContain('deadline expired')
  expect(result.artwork).toEqual([])
  expect(result.canUndo).toBe(false)
})

test('a guarded restore preserves edits made while its document is parsed', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    const document = editor.getDocument()
    const signal = new AbortController()
    const pending = editor.restore(document, { signal: signal.signal })
    signal.abort()
    editor.createLayer('layer')
    return { restored: await pending, layers: editor.getDocument().artwork.length }
  })
  expect(result).toEqual({ restored: false, layers: 1 })
})
