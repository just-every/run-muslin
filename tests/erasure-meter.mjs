// Test entry only. Miniflare accepts more than 1,000 statements. Count at
// workerd's D1 HTTP boundary, forwarding the original requests to local D1.
// The fixture serializes owner requests. Report sizes and known failures only.
import worker from './index.js'

const bytes = text => new TextEncoder().encode(text).length
export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname !== '/api/studio/proof.erase') return worker.fetch(request, env, ctx)
    const edge = env.DB.fetcher, send = edge.fetch
    const report = data => env.D1_METER.fetch('http://meter.local', { method: 'POST', body: JSON.stringify(data) })
    let total = 0, fault = null
    edge.fetch = async (url, init) => {
      const queries = [].concat(JSON.parse(init.body))
      total += queries.length
      const erasure = queries.some(q => q.sql.includes('agent_erasure_scope_changed'))
      if (erasure) {
        const max = measure => Math.max(...queries.map(measure))
        await report({ batch: queries.length, bytes: bytes(init.body), sql: max(q => bytes(q.sql)),
          params: max(q => (q.params ?? []).length),
          values: max(q => (q.params ?? []).reduce((n, v) => n + (typeof v === 'string' ? bytes(v) : 8), 0)),
          updates: queries.filter(q => /UPDATE "?agent_door_events/.test(q.sql)).length })
      }
      if (total > 1000) {
        fault = 'budget'
        throw new Error('D1 statement budget exceeded')
      }
      const response = await send.call(edge, url, init)
      if (erasure) {
        const { error } = await response.clone().json()
        if (error?.includes('agent_erasure_scope_changed')) fault = 'changed'
        if (error?.includes('late erasure abort')) fault = 'late'
      }
      return response
    }
    try { return await worker.fetch(request, env, ctx) }
    finally {
      edge.fetch = send
      await report({ total, fault })
    }
  },
}
