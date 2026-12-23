// tests/agent-clock-edge.mjs, and the scheduled job on the same moved clock. The emitted Worker runs unchanged behind it.
import worker from './index.js'

const RealDate = Date
let ahead = 0
globalThis.Date = class extends RealDate {
  constructor(...args) { args.length ? super(...args) : super(RealDate.now() + ahead) }
  static now() { return RealDate.now() + ahead }
}

const wrapped = new WeakSet()
async function moved(env) {
  ahead = Number(await (await env.CLOCK.fetch('http://clock.local')).text())
  const edge = env.DB.fetcher
  if (wrapped.has(edge)) return
  const send = edge.fetch
  edge.fetch = (url, init) => send.call(edge, url, { ...init, body: init.body.replaceAll("unixepoch('subsec')", `(unixepoch('subsec') + ${ahead / 1000})`) })
  wrapped.add(edge)
}

export default {
  async fetch(request, env, ctx) { await moved(env); return worker.fetch(request, env, ctx) },
  async scheduled(controller, env, ctx) { await moved(env); return worker.scheduled({ scheduledTime: Date.now(), cron: controller.cron }, env, ctx) },
}
