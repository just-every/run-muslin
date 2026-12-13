// Only loaded by the disposable Base conformance network, without egress.
const deliveries = new Map()

function publish(request, path) {
  const match = /^\/v1\/deliveries\/([a-zA-Z0-9_-]+)(\/removal)?$/.exec(path)
  if (!match || !request.headers.has('authorization')) return new Response(null, {status: 400})
  const [,deliveryId,removal] = match
  const read = name => request.headers.get('x-muslin-' + name)
  const binding = {
    schema: 'muslin.receipt.v1', deliveryId, revisionId: read('revision'),
    destinationId: read('destination'), controllerId: read('controller'),
    manifestSha256: read('manifest-sha256')
  }
  if (request.method === 'PUT') {
    if (request.headers.get('idempotency-key') !== deliveryId) return new Response(null, {status: 400})
    deliveries.set(deliveryId, {...binding, status: removal ? 'removed' : 'placed',
      placement: {id: deliveryId, version: 'first', url: null},
      receiptId: crypto.randomUUID(), observedAt: new Date().toISOString()})
  }
  return Response.json(deliveries.get(deliveryId) ?? {...binding, status: 'absent'},
    {headers: {'cache-control': 'no-store'}})
}

export default {
  async fetch(request) {
    const url = new URL(request.url)
    if (url.hostname === 'publisher.example.com') return publish(request, url.pathname)
    if (url.hostname !== 'generativelanguage.googleapis.com' || url.pathname !== '/v1beta/interactions'
        || request.method !== 'POST' || !request.headers.has('x-goog-api-key')) {
      return new Response(null, {status: 404})
    }
    const {model, labels} = await request.json()
    return Response.json({id: 'v1_' + crypto.randomUUID(), object: 'interaction', model, labels,
      status: 'completed', steps: [{type: 'model_output', content: [{type: 'image', mime_type: 'image/png',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC'}]}],
      usage: {total_input_tokens: 20, total_output_tokens: 1122, total_thought_tokens: 0,
        output_tokens_by_modality: [{modality: 'image', tokens: 1120}, {modality: 'text', tokens: 2}]}})
  }
}
