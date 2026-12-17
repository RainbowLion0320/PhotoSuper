import { exportAtn } from '../core/atn-export.js'

// Original offline fixtures. No system commands, scripts, hidden steps,
// external references, dialogs or save events.
function action(name, operations, color) {
  return { name, version: 1, set: 'PhotoSuper', color, steps: operations.map((operation) => ({ operation })) }
}
export const sampleActions = [
  action(
    'Offset copy',
    [
      { op: 'duplicate', id: '@active', name: 'Offset' },
      { op: 'set', id: '$1', opacity: 0.6 },
      { op: 'transform', ids: ['$1'], target: 'layers', matrix: [1, 0, 0, 1, 10, 5] },
    ],
    '#58bd82',
  ),
  action(
    'Ellipse mask',
    [
      {
        op: 'select',
        kind: 'ellipse',
        x: 25,
        y: 25,
        width: 50,
        height: 50,
        unit: 'percent',
        antialias: true,
      },
      { op: 'maskFromSelection', id: '@active', coverage: 'selection', deselect: true },
    ],
    '#66a6dc',
  ),
  action(
    'Half size',
    [{ op: 'imageSize', width: 50, unit: 'percent', scaleStyles: true, interpolation: 'bicubic' }],
    '#ac89ef',
  ),
]
export const sampleAtn = () => exportAtn(sampleActions).bytes
