import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('the distributed inline worker imports embedded models without requesting SDK chunks', async ({ page }) => {
  const source = await readFile(new URL('../../../apps/web/tests/fixtures/embedded-wrl.kicad_pcb', import.meta.url), 'utf8')
  await page.goto('/tests/index.html')
  const requests: string[] = []
  page.on('request', request => { if (request.url().startsWith('http')) requests.push(request.url()) })
  const result = await page.evaluate(async source => {
    const board = await (window as any).readBoard(new File([source], 'embedded-wrl.kicad_pcb'))
    return { status: board.models?.status, references: board.models?.includedReferences, hasGlb: !!board.models?.glb, missing: board.models?.missing }
  }, source)
  expect(result).toEqual({ status: 'ready', references: ['U1', 'U2'], hasGlb: true, missing: [] })
  expect(requests).toEqual([])
})
