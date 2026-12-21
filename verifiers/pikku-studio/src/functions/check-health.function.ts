import { z } from 'zod'
import { getAttention, refreshAttention } from '#pikku/addon/attention/index.js'
import { pikkuSessionlessFunc } from '#pikku/addon/function/index.js'

export const HealthInput = z.object({ projectKey: z.string() })
export const HealthOutput = z.object({ status: z.string().nullable() })

// @snippet start getAttention
export const readHealth = pikkuSessionlessFunc({
  description: 'Returns how the last health check of a project went',
  input: HealthInput,
  output: HealthOutput,
  func: async ({ attentionResults }, { projectKey }) => {
    const latest = await getAttention(
      { attentionResults },
      { projectKey, widget: 'health.verdict' }
    )
    return { status: latest?.status ?? null }
  },
})
// @snippet end getAttention

// @snippet start refreshAttention
export const checkHealth = pikkuSessionlessFunc({
  description: 'Checks the health of a project now',
  input: HealthInput,
  output: HealthOutput,
  func: async ({ attentionResults }, { projectKey }, { rpc, pikkuUserId }) => {
    const checked = await refreshAttention(
      { attentionResults },
      { rpc, pikkuUserId },
      { projectKey, widget: 'health.verdict' }
    )
    return { status: checked?.status ?? null }
  },
})
// @snippet end refreshAttention
