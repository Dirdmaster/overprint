import { test } from 'node:test'
import assert from 'node:assert/strict'
import { plottingSource } from '../../app/utils/kicad/plotterCompatibility.ts'
import { parseSExpr, child, atom } from '../../app/utils/kicad/sexpr.ts'
import { plottedFabrication, splitPlottedDrills } from '../../app/utils/kicad/plottedFabrication.ts'

test('Backplane plotting copies change only supported placement fields and the format marker', () => {
  const source = '(kicad_pcb (version 20261031) (generator_version "10.99") (property "note" "literal (transform here)") (footprint "Test" (layer "F.Cu") (transform (translate 12.25 -4) (rotate -90) (scale 1 1)) (pad "1" smd rect (at 1 2) (size 1 1))))'
  const result = plottingSource(source)
  assert.equal(result.converted, true)
  assert.equal(result.text, source.replace('(version 20261031)', '(version 20260206)').replace('(transform (translate 12.25 -4) (rotate -90) (scale 1 1))', '(at 12.25 -4 -90)'))
  assert.match(source, /\(transform \(translate/)
  assert.equal(atom(child(parseSExpr(result.text), 'version')), '20260206')
  assert.throws(() => plottingSource(source.replace('(scale 1 1)', '(scale 2 1)')), /unit scale/)
  assert.throws(() => plottingSource(source.replace('(transform (translate', '(at 0 0) (transform (translate')), /unsupported placement/)
  assert.throws(() => plottingSource(source.replace('20261031', '20270101')), /format is not supported/)
})

test('ordinary KiCad source bytes and quoted strings remain untouched', () => {
  const source = '(kicad_pcb\n (version 20260206) (property "quoted" "line\\ntext\\\""))'
  assert.deepEqual(plottingSource(source), { text: source, converted: false })
})

const mixed = `M48
; #@! TF.FileFunction,MixedPlating,1,4
FMAT,2
INCH
; #@! TA.AperFunction,Plated,PTH,ViaDrill
T1C0.0079
; #@! TA.AperFunction,NonPlated,NPTH,ComponentDrill
T2C0.0256
%
G90
G05
T1
X3.3282Y-4.1185
G00X3.4Y-4.1
M15
G01X3.5Y-4.1
M16
G05
T2
X1Y-2G85X1.1Y-2
M30
`
test('native drill splitting preserves plating, spans, inch precision, slots and routing', () => {
  const output = splitPlottedDrills(mixed)
  assert.equal(output.length, 2)
  const plated = output.find(file => file.role === 'PTH_1_4')!.text
  const nonplated = output.find(file => file.role === 'NPTH_1_4')!.text
  assert.match(plated, /TF.FileFunction,Plated,1,4,PTH/)
  assert.match(nonplated, /TF.FileFunction,NonPlated,1,4,NPTH/)
  assert.match(plated, /INCH/)
  assert.match(plated, /T1C0.0079/)
  assert.match(plated, /G00X3.4Y-4.1\nM15\nG01X3.5Y-4.1\nM16/)
  assert.doesNotMatch(plated, /T2|G85/)
  assert.match(nonplated, /T2C0.0256/)
  assert.match(nonplated, /X1Y-2G85X1.1Y-2/)
  assert.doesNotMatch(nonplated, /T1|G01/)
  assert.throws(() => splitPlottedDrills(mixed.replace('; #@! TA.AperFunction,NonPlated,NPTH,ComponentDrill\n', '')), /unclassified/)
})

test('fabrication uses native layer attributes rather than filenames or Protel suffixes', () => {
  const functions = ['Copper,L1,Top', 'Copper,L2,Inr', 'Copper,L3,Inr', 'Copper,L4,Bot', 'Soldermask,Top', 'Soldermask,Bot', 'Legend,Top', 'Legend,Bot', 'Profile,NP']
  const output = Object.fromEntries(functions.map((role, i) => [`/output/gerbers/custom-${i}.gbr`, `%TF.FileFunction,${role}*%\n%MOMM*%\nM02*\n`]))
  output['/output/drill/board.drl'] = mixed
  const fabrication = plottedFabrication(output)
  assert.equal(fabrication.copperLayers, 4)
  assert.ok(fabrication.files['fabrication/In1_Cu.gbr'])
  assert.ok(fabrication.files['fabrication/In2_Cu.gbr'])
  assert.ok(fabrication.files['fabrication/PTH_1_4.drl'])
  assert.ok(fabrication.files['fabrication/NPTH_1_4.drl'])
})

test('a board without drilled holes keeps its valid empty drill program', () => {
  for (const plating of ['MixedPlating', 'Plated', 'NonPlated']) {
    const empty = `M48\n; #@! TF.FileFunction,${plating},1,2\nFMAT,2\nINCH\n%\nG90\nG05\nM30\n`
    const [drill] = splitPlottedDrills(empty)
    assert.ok(drill)
    assert.equal(drill.role, plating === 'Plated' ? 'PTH_1_2' : 'NPTH_1_2')
    assert.match(drill.text, /INCH\n%\nG90\nG05\nM30/)
    const functions = ['Copper,L1,Top', 'Copper,L2,Bot', 'Soldermask,Top', 'Soldermask,Bot', 'Legend,Top', 'Legend,Bot', 'Profile,NP']
    const output = Object.fromEntries(functions.map((role, i) => [`/output/gerbers/${i}.gbr`, `%TF.FileFunction,${role}*%\n%MOMM*%\nM02*\n`]))
    output['/output/board.drl'] = empty
    assert.equal(plottedFabrication(output).files[`fabrication/${drill.role}.drl`], drill.text)
  }
})
