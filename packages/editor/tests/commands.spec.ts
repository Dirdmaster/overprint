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

test('recolouring preserves placement and editable metadata while layer locks protect changes', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    const id = await editor.addGraphicAt(new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/><path d="M0 0L1 1" stroke="#fff" fill="none"/></svg>'], 'graphic.svg'), { name: 'Colour test', side: 'front', x: 1, y: 2, width: 3, height: 4 })
    const before = editor.getDocument()
    await editor.recolorGraphic(id, '#ff0000', '#f97316')
    const after = editor.getDocument()
    editor.undo()
    const undone = editor.getDocument()
    editor.redo()
    editor.setLayerLocked(id, true)
    const locked = editor.getDocument()
    let rejected = false
    try { await editor.recolorGraphic(id, null, '#202020') } catch { rejected = true }
    editor.setLayerLocked(id, false)
    const folder = editor.createLayer('folder')
    editor.moveLayer(id, folder, 'inside')
    return { before, after, undone, locked, rejected, final: editor.getDocument(), folder, id }
  })
  expect(result.after.artwork[0]).toMatchObject({ ...result.before.artwork[0], source: expect.stringContaining('#f97316') })
  expect(result.after.artwork[0].source).toContain('stroke="#fff"')
  expect(result.undone).toEqual(result.before)
  expect(result.rejected).toBe(true)
  expect(result.final.artwork.find((a: any) => a.id === result.id)).toMatchObject({ parentId: result.folder, locked: false })
})

test('recoloured editable shapes survive restore without flattening their geometry', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    const id = editor.addShape({ type: 'shape', shape: 'rectangle', width: 10, height: 8, radius: 0, fill: '#ff0000', stroke: '#202020', strokeWidth: .2, lineReverse: false }, 2, 3)
    await editor.recolorGraphic(id, '#ff0000', '#f97316')
    const document = editor.getDocument()
    await editor.restore(document)
    return editor.getDocument().artwork.find((item: any) => item.id === id)
  })
  expect(result.drawing).toMatchObject({ type: 'shape', fill: '#f97316', stroke: '#202020' })
  expect(result.source).toContain('fill="#f97316"')
})

for (const side of ['front', 'back']) test(`PNG preview uses actual board artwork and ${side} viewing orientation without editing`, async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async side => {
    const editor = (window as any).controllers[0]
    await editor.addGraphicAt(new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>'], 'red.svg'), { name: 'Red', side, x: 1, y: 2, width: 3, height: 4 })
    const before = editor.getDocument()
    const blob = await editor.renderPreview({ side, width: 400 })
    const image = new Image(), url = URL.createObjectURL(blob)
    try {
      image.src = url; await image.decode()
      const canvas = window.document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height
      const ctx = canvas.getContext('2d')!; ctx.drawImage(image, 0, 0)
      return { type: blob.type, width: image.width, height: image.height, pixel: [...ctx.getImageData(side === 'front' ? 20 : 380, 30, 1, 1).data], unchanged: JSON.stringify(before) === JSON.stringify(editor.getDocument()) }
    } finally { URL.revokeObjectURL(url) }
  }, side)
  expect(result).toEqual({ type: 'image/png', width: 400, height: 300, pixel: [255, 0, 0, 255], unchanged: true })
})

test('preview rejects unbounded sizes and cancelled requests without editing', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0], before = editor.getDocument(), cancelled = new AbortController()
    cancelled.abort()
    const rejected = []
    for (const options of [{ width: 4096 }, { side: 'top' }, { signal: cancelled.signal }]) {
      try { await editor.renderPreview(options); rejected.push(false) } catch { rejected.push(true) }
    }
    return { rejected, unchanged: JSON.stringify(before) === JSON.stringify(editor.getDocument()) }
  })
  expect(result).toEqual({ rejected: [true, true, true], unchanged: true })
})

test('explicit bounds-changing refresh preserves artwork and never silently drops named regions', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0]
    await editor.addGraphicAt(new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'], 'a.svg'), { name: 'Preserved', side: 'front', x: 35, y: 25, width: 3, height: 3 })
    editor.addPlacementRegion({ name: 'Logo', side: 'front', x: 30, y: 20, width: 8, height: 8 })
    const before = editor.getDocument(), next = { ...before.board, bounds: { x: 0, y: 0, width: 50, height: 35 }, outline: 'M0 0L50 0L50 35L0 35Z' }
    let defaultRejected = false
    try { editor.replaceBoard(next) } catch { defaultRejected = true }
    editor.replaceBoard(next, { allowBoundsChange: true })
    const expanded = editor.getDocument()
    let regionRejected = false
    try { editor.replaceBoard({ ...next, bounds: { x: 0, y: 0, width: 20, height: 20 } }, { allowBoundsChange: true }) } catch { regionRejected = true }
    return { before, defaultRejected, expanded, regionRejected, final: editor.getDocument() }
  })
  expect(result.defaultRejected).toBe(true)
  expect(result.expanded.board.bounds).toEqual({ x: 0, y: 0, width: 50, height: 35 })
  expect(result.expanded.artwork).toEqual(result.before.artwork)
  expect(result.expanded.placement).toEqual(result.before.placement)
  expect(result.regionRejected).toBe(true)
  expect(result.final).toEqual(result.expanded)
})

test('native snapshot provenance round-trips only with bounded, credential-free identity', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0], board = editor.getDocument().board
    const sourceSnapshot = { kind: 'kicad-snapshot', sourceHash: 'a'.repeat(64), boardId: 'native-board-1', exportedAt: '2026-10-28T12:00:00.000Z' }
    editor.replaceBoard({ ...board, sourceSnapshot })
    await editor.restore(editor.getDocument())
    const document = editor.getDocument()
    const rejected = []
    for (const patch of [{ sourceHash: 'bad' }, { boardId: 'x'.repeat(101) }, { exportedAt: 'not-a-date' }, { token: 'must-not-persist' }]) {
      try { editor.replaceBoard({ ...board, sourceSnapshot: { ...sourceSnapshot, ...patch } }); rejected.push(false) } catch { rejected.push(true) }
    }
    return { identity: document.board.sourceSnapshot, rejected, unchanged: JSON.stringify(document) === JSON.stringify(editor.getDocument()) }
  })
  expect(result.identity).toMatchObject({ kind: 'kicad-snapshot', boardId: 'native-board-1' })
  expect(result.rejected).toEqual([true, true, true, true])
  expect(result.unchanged).toBe(true)
})

test('removing a linked layer reports a locked counterpart instead of silent success', async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async () => {
    const editor = (window as any).controllers[0], document = editor.getDocument()
    const base = { name: 'Linked', source: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="2" height="2" fill="red"/></svg>', x: 0, y: 0, width: 2, height: 2, rotation: 0, visible: true }
    const library = { instanceId: 'instance', assetId: 'asset', revisionId: 'revision', snapshot: { bounds: { x: 0, y: 0, width: 2, height: 2 }, artwork: [{ ...base, id: 'source-front', side: 'front' }, { ...base, id: 'source-back', side: 'back' }] } }
    document.artwork = [{ ...base, id: 'front', side: 'front', library }, { ...base, id: 'back', side: 'back', library, locked: true }]
    await editor.restore(document)
    const before = editor.getDocument()
    let rejected = false
    try { editor.removeLayer('front') } catch { rejected = true }
    const preserved = editor.getDocument(), unchangedHistory = !editor.getState().canUndo
    editor.setLayerLocked('back', false)
    const unlocked = editor.getDocument()
    editor.removeLayer('front')
    const removed = editor.getDocument().artwork
    editor.undo()
    return { rejected, before, preserved, unchangedHistory, removed, undone: editor.getDocument(), unlocked }
  })
  expect(result.rejected).toBe(true)
  expect(result.preserved).toEqual(result.before)
  expect(result.unchangedHistory).toBe(true)
  expect(result.removed).toEqual([])
  expect(result.undone).toEqual(result.unlocked)
})

for (const kind of ['text', 'vector', 'appearance']) for (const side of ['front', 'back']) test(`${kind} host mutations preserve restorable, exportable metadata on ${side}`, async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async ({ kind, side }) => {
    const editor = (window as any).controllers[0]
    const rendered = await (window as any).metadataArtwork(kind)
    const document = editor.getDocument()
    document.artwork = [{ ...rendered, id: 'metadata', name: kind, side, x: 3, y: 4, width: 5, height: 5, rotation: 0, visible: true }]
    await editor.restore(document)
    await editor.recolorGraphic('metadata', '#ff0000', '#f97316')
    const recolored = editor.getDocument()
    await editor.restore(recolored)
    const guide = await (window as any).renderInk(editor.getDocument(), side)
    const image = new Image(); image.src = guide; await image.decode()
    const canvas = window.document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height
    const ctx = canvas.getContext('2d')!; ctx.drawImage(image, 0, 0)
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let orange = false
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] === 249 && pixels[i + 1] === 115 && pixels[i + 2] === 22 && pixels[i + 3] === 255) { orange = true; break }
    await editor.replaceGraphic('metadata', new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5 5"><rect width="5" height="5" fill="#00ff00"/></svg>'], 'replacement.svg'))
    await editor.restore(editor.getDocument())
    return { recolored: recolored.artwork[0], replaced: editor.getDocument().artwork[0], orange, side: editor.getState().side }
  }, { kind, side })
  expect(result.recolored.source).toContain('#f97316')
  expect(result.recolored[kind]).toBeTruthy()
  expect(result.orange).toBe(true)
  expect(result.replaced).toMatchObject({ id: 'metadata', side, x: 3, y: 4, source: expect.stringContaining('#00ff00') })
  expect(result.replaced[kind]).toBeUndefined()
  expect(result.side).toBe('front')
})

for (const interrupt of ['abort', 'expiry', 'edit']) test(`recolouring cannot commit after ${interrupt} during SVG processing`, async ({ page }) => {
  await page.goto('/tests/index.html')
  const result = await page.evaluate(async interrupt => {
    const editor = (window as any).controllers[0]
    const id = await editor.addGraphicAt(new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5 5"><rect width="5" height="5" fill="#ff0000"/></svg>'], 'red.svg'), { name: 'Red', side: 'front', x: 1, y: 2, width: 5, height: 5 })
    const original = File.prototype.text
    let release!: () => void, started!: () => void
    const processing = new Promise<void>(resolve => { started = resolve })
    const pause = new Promise<void>(resolve => { release = resolve })
    File.prototype.text = async function () { started(); await pause; return original.call(this) }
    const abort = new AbortController()
    try {
      const recoloring = editor.recolorGraphic(id, null, '#f97316', { signal: abort.signal, deadline: Date.now() + (interrupt === 'expiry' ? 100 : 10000) }).then(() => false, () => true)
      await processing
      if (interrupt === 'abort') abort.abort()
      if (interrupt === 'edit') editor.renameLayer(id, 'Changed during recolour')
      if (interrupt === 'expiry') await new Promise(resolve => setTimeout(resolve, 120))
      const preserved = editor.getDocument()
      release()
      return { rejected: await recoloring, preserved, after: editor.getDocument() }
    } finally { File.prototype.text = original; release() }
  }, interrupt)
  expect(result.rejected).toBe(true)
  expect(result.after).toEqual(result.preserved)
})
