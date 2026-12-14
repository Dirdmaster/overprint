import { readFileSync } from 'node:fs'

// V-cut success fixtures need straight edges. The original coupon deliberately
// includes a chamfer that creates an unreachable pocket in a zero-gap sheet.
export const straightCoupon = () => {
  const project = JSON.parse(readFileSync(new URL('coupon-a.overprint', import.meta.url), 'utf8'))
  project.board.outline = 'M10,20 L35,20 L35,51 L10,51 Z'
  project.board.fabrication.files['fabrication/Edge_Cuts.gbr'] = [
    '%FSLAX46Y46*%', '%MOMM*%', '%TF.FileFunction,Profile,NP*%',
    '%ADD10C,0.05*%', 'G01*', 'D10*',
    'X10000000Y-20000000D02*', 'X35000000Y-20000000D01*',
    'X35000000Y-51000000D01*', 'X10000000Y-51000000D01*',
    'X10000000Y-20000000D01*', 'M02*',
  ].join('\n')
  return { name: 'straight-coupon.overprint', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) }
}
