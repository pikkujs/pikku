/**
 * Batch aggregation with chunking workflow
 *
 * Processes each chunk in parallel with Promise.all(chunk.map(...)), one step
 * per document, then pauses between chunks.
 */

import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const batchChunkedAggregationWorkflow = pikkuWorkflowFunc<
  { documentChunks: string[][] },
  { totalProcessed: number; chunks: number }
>({
  auth: false,
  title: 'Batch Chunked Aggregation',
  tags: ['patterns'],
  func: async (_services, data, { workflow }) => {
    let totalProcessed = 0
    let chunkIndex = 0

    // Process each pre-computed chunk
    for (const chunk of data.documentChunks) {
      chunkIndex++

      // Process chunk in parallel
      await Promise.all(
        chunk.map(
          async (docId) =>
            await workflow.do(`Process doc ${docId}`, 'documentProcess', {
              documentId: docId,
              operation: 'validate',
            })
        )
      )

      totalProcessed += chunk.length

      // Brief pause between chunks
      await workflow.sleep(`Pause after chunk ${chunkIndex}`, '100ms')
    }

    return { totalProcessed, chunks: chunkIndex }
  },
})
