// @snippet start graphRelations
import { defineGraph, type GraphService } from '@pikku/core/graph'

const catalog = defineGraph({
  name: 'catalog',
  description: 'Which products fit together',
  relations: { fits: { from: 'accessory', to: 'product' } },
})

export async function registerLens(graph: GraphService, shopId: string) {
  const { fits } = catalog.use(graph, shopId)
  const camera = catalog.node('product', 'camera')
  const lens = catalog.node('accessory', 'lens')
  await fits.connect(lens, camera)
  return fits.incoming(camera)
}
// @snippet end graphRelations
