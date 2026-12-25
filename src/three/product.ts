import type * as THREE from 'three'
import type { DielineGeometry } from '../dieline/geometry'
import { buildFoldModel, type BuiltModel } from './foldModel'
import { buildRoundModel } from './roundModel'
import { buildSoftModel } from './softModel'
import { buildWrapModel } from './wrapModel'

/** Builds the 3D model that suits a dieline. */
export function productModel(geom: DielineGeometry, outside: THREE.Material, inside: THREE.Material): BuiltModel {
  const d = geom.dieline
  if (d.round) return buildRoundModel(d.round, geom.doc, outside, inside)
  if (d.soft) return buildSoftModel(d.soft, geom.doc, outside, inside)
  if (d.wrap) return buildWrapModel(d.wrap, geom.doc, outside, inside)
  return buildFoldModel(d, geom.doc, outside, inside)
}
