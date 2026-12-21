// Delay only the real reservation request at the local D1 HTTP boundary.
// The Worker and D1 still perform every authorization check and write.
import worker from './index.js'

export default {
  async fetch(request, env, ctx) {
    if (!new URL(request.url).pathname.endsWith('/approve')) return worker.fetch(request, env, ctx)
    const edge = env.DB.fetcher, send = edge.fetch
    edge.fetch = async (url, init) => {
      const queries = [].concat(JSON.parse(init.body))
      if (queries.some(q => /INSERT INTO studio_generation_jobs/.test(q.sql)))
        await env.BEFORE_RESERVATION.fetch('http://reservation.local')
      return send.call(edge, url, init)
    }
    try { return await worker.fetch(request, env, ctx) }
    finally { edge.fetch = send }
  },
}
