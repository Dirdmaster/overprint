import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'

test('grid is readable on both viewed sides and display toggles do not edit the document', async ({ page }) => {
  await page.goto('/tests/index.html')
  const first = page.locator('overprint-editor').first()
  const before = await page.evaluate(() => (window as any).controllers[0].getDocument())
  await first.getByRole('button',{name:'Placement grid',exact:true}).click()
  const cell = first.locator('[data-placement-cell="A1"]')
  await expect(cell).toBeVisible()
  expect(await cell.locator('rect').getAttribute('x')).toBe('0')
  expect(await cell.locator('text').getAttribute('transform')).toBeNull()
  expect(await page.evaluate(() => (window as any).controllers[0].getDocument())).toEqual(before)
  await expect(page.locator('overprint-editor').nth(1).locator('[data-placement-grid]')).toHaveCount(0)
  await page.evaluate(() => (window as any).controllers[0].setSide('back'))
  expect(await cell.locator('rect').getAttribute('x')).toBe('0')
  expect(await page.evaluate(() => (window as any).controllers[0].getPlacementGrid().cells[0].bounds.x)).toBe(35)
  await first.getByRole('button',{name:'Placement grid',exact:true}).click()
  await expect(cell).toHaveCount(0)
})

test('named drag regions persist, resolve in canonical coordinates, and never enter manufacturing ink', async ({ page }) => {
  await page.goto('/tests/index.html')
  const first = page.locator('overprint-editor').first()
  const beforeInk = await page.evaluate(async () => (window as any).renderInk((window as any).controllers[0].getDocument(),'front'))
  await first.getByRole('button',{name:'Regions & scale',exact:true}).click()
  await first.getByRole('button',{name:'Draw region',exact:true}).click()
  const points = await first.locator('[data-placement-draw]').evaluate(element => {
    const matrix = (element as SVGGraphicsElement).getScreenCTM()!
    return [new DOMPoint(10,10),new DOMPoint(20,20)].map(p => { const q=p.matrixTransform(matrix);return {x:q.x,y:q.y} })
  })
  await page.mouse.move(points[0].x,points[0].y)
  await page.mouse.down()
  await page.mouse.move(points[1].x,points[1].y,{steps:5})
  await page.mouse.up()
  await first.getByRole('textbox',{name:'Region name',exact:true}).fill('Logo area')
  await first.getByRole('button',{name:'Save region',exact:true}).click()
  await expect(first.getByRole('list',{name:'Named placement regions'})).toContainText('Logo area')
  const result = await page.evaluate(async () => {
    const e=(window as any).controllers[0]
    const document=e.getDocument()
    const placement=e.resolvePlacement('logo AREA','front',8,8)
    await e.restore({...document,placement:undefined})
    const oldCount=e.getPlacementGrid().regions.length
    await e.restore(document)
    return {document,placement,oldCount,reloaded:e.getPlacementGrid().regions,ink:await (window as any).renderInk(e.getDocument(),'front')}
  })
  expect(result.document.artwork).toEqual([])
  expect(result.placement.x).toBeCloseTo(11,5)
  expect(result.placement.y).toBeCloseTo(11,5)
  expect([result.placement.width,result.placement.height]).toEqual([8,8])
  expect(result.oldCount).toBe(0)
  expect(result.reloaded).toEqual(result.document.placement.regions)
  expect(result.ink).toEqual(beforeInk)
  await first.getByRole('button',{name:'Delete region Logo area',exact:true}).click()
  expect(await page.evaluate(() => (window as any).controllers[0].getPlacementGrid().regions)).toEqual([])
})

test('back region drag is converted from viewed coordinates and survives same-bounds board refresh', async ({page}) => {
  await page.goto('/tests/index.html')
  const first=page.locator('overprint-editor').first()
  await page.evaluate(() => (window as any).controllers[0].setSide('back'))
  await first.getByRole('button',{name:'Regions & scale',exact:true}).click()
  await first.getByRole('button',{name:'Draw region',exact:true}).click()
  const points=await first.locator('[data-placement-draw]').evaluate(element => {
    const matrix=(element as SVGGraphicsElement).getScreenCTM()!
    return [new DOMPoint(5,10),new DOMPoint(15,20)].map(p=>{const q=p.matrixTransform(matrix);return {x:q.x,y:q.y}})
  })
  await page.mouse.move(points[0].x,points[0].y);await page.mouse.down();await page.mouse.move(points[1].x,points[1].y);await page.mouse.up()
  await first.getByRole('textbox',{name:'Region name',exact:true}).fill('Back logo')
  await first.getByRole('button',{name:'Save region',exact:true}).click()
  const result=await page.evaluate(()=>{
    const e=(window as any).controllers[0], doc=e.getDocument()
    e.replaceBoard({...doc.board,name:'Refreshed'})
    return {region:e.getPlacementGrid().regions[0], placement:e.resolvePlacement('Back logo','back',8,8)}
  })
  expect(result.region).toMatchObject({name:'Back logo',side:'back'})
  for (const [key,value] of Object.entries({x:25,y:10,width:10,height:10})) expect(result.region[key]).toBeCloseTo(value,5)
  expect(result.placement.x).toBeCloseTo(26,5)
  expect(result.placement.y).toBeCloseTo(11,5)
  expect([result.placement.width,result.placement.height]).toEqual([8,8])
})

test('host region commands validate atomically, notify document subscribers and reset on a new PCB', async ({page}) => {
  await page.goto('/tests/index.html')
  const source=readFileSync(new URL('../../../apps/web/tests/fixtures/browser-import.kicad_pcb',import.meta.url),'utf8')
  const result=await page.evaluate(async(source)=>{
    const e=(window as any).controllers[0]
    let changes=0
    const unsubscribe=e.subscribe(()=>changes++)
    e.setPlacementGridVisible(true)
    const viewChanges=changes
    const id=e.addPlacementRegion({name:'Logo',side:'front',x:10,y:10,width:10,height:10})
    e.setPlacementCellSize(10)
    const saved=e.getDocument(), before=changes
    let invalid=false
    try {await e.restore({...saved,placement:{cellSize:5,regions:[{id:'invalid',name:'A1',side:'front',x:0,y:0,width:1,height:1}]}})}catch {invalid=true}
    const preserved=JSON.stringify(e.getDocument())===JSON.stringify(saved)
    e.removePlacementRegion(id)
    const removed=e.getPlacementGrid().regions.length
    e.addPlacementRegion({name:'Back logo',side:'back',x:10,y:10,width:10,height:10})
    await e.loadBoard(new File([source],'new.kicad_pcb'))
    unsubscribe()
    return {viewChanges,before,invalid,preserved,removed,grid:e.getPlacementGrid(),changes}
  },source)
  expect(result.viewChanges).toBe(0)
  expect(result.before).toBeGreaterThanOrEqual(2)
  expect(result.invalid).toBe(true)
  expect(result.preserved).toBe(true)
  expect(result.removed).toBe(0)
  expect(result.grid.regions).toEqual([])
  expect(result.grid.cellSize).toBe(5)
  expect(result.changes).toBeGreaterThan(result.before)
})

for (const side of ['front','back']) test(`fractional-origin ${side} regions retain exact clamped board edges`, async ({page}) => {
  await page.goto('/tests/index.html')
  const bounds={x:12.3456,y:23.4567,width:25,height:44}
  await page.evaluate(async ({bounds,side})=>{
    const e=(window as any).controllers[0],document=e.getDocument()
    const {x,y,width:w,height:h}=bounds
    await e.restore({...document,side,board:{...document.board,bounds,outline:`M${x} ${y} L${x+w} ${y} L${x+w} ${y+h} L${x} ${y+h} Z`,layers:{}}})
  },{bounds,side})
  const first=page.locator('overprint-editor').first()
  await first.getByRole('button',{name:'Regions & scale',exact:true}).click()
  await first.getByRole('button',{name:'Draw region',exact:true}).click()
  await first.getByRole('button',{name:'Regions & scale',exact:true}).click()
  const points=await first.locator('[data-placement-draw]').evaluate((element,b)=>{
    const matrix=(element as SVGGraphicsElement).getScreenCTM()!
    return [new DOMPoint(b.x+b.width/2,b.y+b.height/2),new DOMPoint(b.x+b.width+1,b.y+b.height+1)].map(p=>{const q=p.matrixTransform(matrix);return {x:q.x,y:q.y}})
  },bounds)
  await page.mouse.move(points[0].x,points[0].y);await page.mouse.down();await page.mouse.move(points[1].x,points[1].y);await page.mouse.up()
  await first.getByRole('button',{name:'Regions & scale',exact:true}).click()
  await first.getByRole('textbox',{name:'Region name',exact:true}).fill('Edge area')
  await first.getByRole('button',{name:'Save region',exact:true}).click()
  await expect(first.getByRole('list',{name:'Named placement regions'})).toContainText('Edge area')
  const region=await page.evaluate(()=>(window as any).controllers[0].getPlacementGrid().regions[0])
  if(side==='front') expect(region.x+region.width).toBeCloseTo(bounds.x+bounds.width,10)
  else expect(region.x).toBeCloseTo(bounds.x,10)
  expect(region.y+region.height).toBeCloseTo(bounds.y+bounds.height,10)
})

test('hiding the grid through the host cancels region drawing and frees the canvas', async ({page})=>{
  await page.goto('/tests/index.html')
  const first=page.locator('overprint-editor').first()
  await first.getByRole('button',{name:'Regions & scale',exact:true}).click()
  await first.getByRole('button',{name:'Draw region',exact:true}).click()
  await expect(first.locator('[data-placement-draw]')).toBeVisible()
  await page.evaluate(()=>(window as any).controllers[0].setPlacementGridVisible(false))
  await expect(first.locator('[data-placement-draw]')).toHaveCount(0)
  await first.getByRole('button',{name:'Placement grid',exact:true}).click()
  await expect(first.locator('[data-placement-draw]')).toHaveCount(0)
  await expect(first.getByRole('button',{name:'Draw region',exact:true})).toHaveAttribute('aria-pressed','false')
})

test('placement controls leave the live paint palette clickable',async ({page})=>{
  await page.goto('/tests/index.html')
  const first=page.locator('overprint-editor').first()
  await first.getByRole('button',{name:'Live paint (K)',exact:true}).click()
  const controls=first.locator('[data-placement-controls]')
  const palette=first.locator('[aria-label="Live paint settings"]')
  const placementBounds=await controls.boundingBox()
  const paletteBounds=await palette.boundingBox()
  expect(placementBounds).not.toBeNull()
  expect(paletteBounds).not.toBeNull()
  expect(paletteBounds!.y).toBeGreaterThanOrEqual(placementBounds!.y+placementBounds!.height)
  await palette.getByRole('button').first().click()
})
