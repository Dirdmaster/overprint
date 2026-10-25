import { describe, expect, test } from 'bun:test'
import { defaultPlacement, placementGrid, resolvePlacement, validatePlacement } from '../../../apps/web/app/utils/placement'
const bounds = { x: 12, y: 30, width: 25, height: 44 }
describe('viewed-side placement coordinates', () => {
  test('nonzero origins and clipped last row have exact physical centres', () => {
    const grid = placementGrid(bounds, defaultPlacement(), 'front')
    expect([grid.columns,grid.rows]).toEqual([5,9])
    expect(grid.cells[0]).toEqual({ ref: 'A1', bounds: { x:12,y:30,width:5,height:5 },center:{x:14.5,y:32.5} })
    expect(grid.cells.at(-1)).toEqual({ ref:'E9', bounds:{x:32,y:70,width:5,height:4},center:{x:34.5,y:72} })
  })
  test('back labels start at the viewed left and size-specific placements reflect correctly', () => {
    const grid = placementGrid(bounds, defaultPlacement(), 'back')
    expect(grid.cells[0].bounds.x).toBe(32)
    expect(resolvePlacement(bounds,defaultPlacement(),'B3','front',8,8)).toEqual({x:15.5,y:38.5,width:8,height:8})
    expect(resolvePlacement(bounds,defaultPlacement(),'B3','back',8,8)).toEqual({x:25.5,y:38.5,width:8,height:8})
  })
  test('ranges and named regions contain centred artwork on either side', () => {
    const placement = { cellSize:5,regions:[{id:'r',name:'Logo area',side:'back' as const,x:17,y:40,width:10,height:12}] }
    expect(resolvePlacement(bounds,placement,'b3-d5','back',8,8)).toEqual({x:20.5,y:43.5,width:8,height:8})
    expect(resolvePlacement(bounds,placement,'logo AREA','back',8,8)).toEqual({x:18,y:42,width:8,height:8})
    expect(() => resolvePlacement(bounds,placement,'logo area','front',8,8)).toThrow()
    expect(() => resolvePlacement(bounds,placement,'B3:D5','back',16,8)).toThrow()
    expect(() => resolvePlacement(bounds,placement,'A1','back',8,8)).toThrow()
    expect(() => resolvePlacement(bounds,placement,'A0','front',1,1)).toThrow()
    expect(() => resolvePlacement(bounds,placement,'Z99','front',1,1)).toThrow()
    expect(() => resolvePlacement(bounds,placement,'B3','front',NaN,1)).toThrow()
  })
  test('partial back columns retain viewed alignment and grid stays bounded', () => {
    const grid = placementGrid({...bounds,width:23},defaultPlacement(),'back')
    expect(grid.cells[4].bounds).toEqual({x:12,y:30,width:3,height:5})
    const huge = placementGrid({x:0,y:0,width:90000,height:1},defaultPlacement(),'front')
    expect(huge.cells.length).toBeLessThanOrEqual(400)
    expect(huge.columns).toBeLessThanOrEqual(40)
  })
  test('guide metadata rejects ambiguous names and invalid rectangles', () => {
    const region = {id:'r',name:'Logo',side:'front' as const,x:12,y:30,width:5,height:5}
    expect(() => validatePlacement({cellSize:0,regions:[]},bounds)).toThrow()
    expect(() => validatePlacement({cellSize:5,regions:[{...region,name:'A1'}]},bounds)).toThrow()
    expect(() => validatePlacement({cellSize:5,regions:[{...region,name:'A 1'}]},bounds)).toThrow()
    expect(() => validatePlacement({cellSize:5,regions:[region,{...region,id:'s',name:'logo'}]},bounds)).toThrow()
    expect(() => validatePlacement({cellSize:5,regions:[{...region,x:0}]},bounds)).toThrow()
    expect(validatePlacement({cellSize:5,regions:[region,{...region,id:'s',side:'back'}]},bounds).regions).toHaveLength(2)
  })
})
