// Delay the real D1 request before a write or its response after selection
// or audit. Send only the phase to the test, never SQL, parameters or rows.
import worker from './index.js'

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname
    if (path !== '/mcp' && !path.endsWith('/approve')) return worker.fetch(request, env, ctx)
    const edge = env.DB.fetcher, send = edge.fetch
    let selected = false
    edge.fetch = async (url, init) => {
      const queries = [].concat(JSON.parse(init.body))
      if (queries.some(q => q.sql.includes('INSERT INTO studio_records(')))
        await env.READ_EDGE.fetch('http://read.local/writing')
      const response = await send.call(edge, url, init)
      if (queries.some(q => q.sql.includes('SELECT * FROM studio_records WHERE') && q.params.includes('brief'))) {
        selected = true
        await env.READ_EDGE.fetch('http://read.local/selected')
      } else if (selected && queries.some(q => q.sql.includes('INSERT INTO agent_door_audit') && q.sql.includes('ON CONFLICT'))) {
        selected = false
        await env.READ_EDGE.fetch('http://read.local/audited')
      }
      return response
    }
    try { return await worker.fetch(request, env, ctx) }
    finally { edge.fetch = send }
  },
}
