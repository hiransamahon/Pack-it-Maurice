import type { DielineGeometry } from '../dieline/geometry'
import type { BoardMaterials } from './board'
import { buildFoldModel, type BuiltModel } from './foldModel'
import { buildRoundModel } from './roundModel'
import { buildSoftModel } from './softModel'
import { buildWrapModel } from './wrapModel'

/** Builds the 3D model that suits a dieline. */
export function productModel(geom: DielineGeometry, materials: BoardMaterials): BuiltModel {
  const d = geom.dieline
  const { outside, inside } = materials
  if (d.round) return buildRoundModel(d.round, geom.doc, outside, inside)
  if (d.soft) return buildSoftModel(d.soft, geom.doc, outside, inside)
  if (d.wrap) return buildWrapModel(d.wrap, geom.doc, outside, inside)
  return buildFoldModel(d, geom.doc, materials)
}
