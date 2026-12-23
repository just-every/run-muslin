// Move the Worker's clock and D1's to the day a journey has reached.
// Every check and write still runs in the emitted Worker on local D1.
import worker from './index.js'

const RealDate = Date
let ahead = 0
globalThis.Date = class extends RealDate {
  constructor(...args) { args.length ? super(...args) : super(RealDate.now() + ahead) }
  static now() { return RealDate.now() + ahead }
}

// Requests overlap and share this edge, so wrap it once.
const wrapped = new WeakSet()
// Miniflare does not hold a call to D1's 1,000 statements. Whoever asks for the time hears how many ran so far.
let statements = 0

async function arrive(env) {
  ahead = Number(await (await env.CLOCK.fetch('http://clock.local/?statements=' + statements)).text())
  const edge = env.DB.fetcher
  if (wrapped.has(edge)) return
  const send = edge.fetch
  edge.fetch = async (url, init) => {
    statements += [].concat(JSON.parse(init.body)).length
    // A journey can do something between what a run read and the notes it makes of it.
    if (init.body.includes('INSERT INTO studio_ending_notices')) await env.CLOCK.fetch('http://clock.local/?noting')
    return send.call(edge, url, { ...init,
      body: init.body.replaceAll("unixepoch('subsec')", `(unixepoch('subsec') + ${ahead / 1000})`) })
  }
  wrapped.add(edge)
}

export default {
  async fetch(request, env, ctx) {
    await arrive(env)
    return worker.fetch(request, env, ctx)
  },
  async scheduled(controller, env, ctx) {
    await arrive(env)
    return worker.scheduled(controller, env, ctx)
  },
}
