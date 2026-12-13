import { once } from 'node:events'
import http from 'node:http'
import net from 'node:net'

function relayHeaders(headers) {
  const copy = { ...headers }
  for (const key of (headers.connection ?? '').toLowerCase().split(',')) delete copy[key.trim()]
  for (const key of ['connection', 'proxy-connection', 'proxy-authorization',
    'keep-alive', 'te', 'trailer', 'transfer-encoding', 'upgrade']) delete copy[key]
  return copy
}

// Chromium also uses this proxy for redirect hops that Playwright routes do not intercept.
export async function originProxy(origin) {
  const allowed = new URL(origin)
  const host = allowed.hostname.replace(/^\[|\]$/g, '')
  const connections = new Set()
  const server = http.createServer((request, response) => {
    const url = URL.parse(request.url)
    if (allowed.protocol !== 'http:' || url?.origin !== origin || url.protocol !== 'http:' ||
        url.username || url.password) {
      response.writeHead(403).end()
      return
    }
    const upstream = http.request(url, {
      method: request.method,
      headers: { ...relayHeaders(request.headers), host: allowed.host },
      agent: false
    }, result => {
      response.writeHead(result.statusCode, relayHeaders(result.headers))
      result.on('error', () => response.destroy())
      result.pipe(response)
    })
    upstream.setTimeout(15000, () => upstream.destroy())
    upstream.on('error', () => {
      if (response.headersSent) response.destroy()
      else response.writeHead(502).end()
    })
    response.on('close', () => upstream.destroy())
    request.pipe(upstream)
  })

  const track = socket => {
    connections.add(socket)
    socket.on('close', () => connections.delete(socket))
    socket.on('error', () => socket.destroy())
  }
  server.on('connection', track)
  server.on('connect', (request, downstream, head) => {
    const port = Number(allowed.port || (allowed.protocol === 'https:' ? 443 : 80))
    if (request.url.toLowerCase() !== `${allowed.hostname}:${port}`) {
      downstream.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    const upstream = net.connect({ host, port })
    track(upstream)
    upstream.setTimeout(15000, () => upstream.destroy())
    upstream.on('connect', () => {
      upstream.setTimeout(0)
      downstream.write('HTTP/1.1 200 Connection established\r\n\r\n')
      if (head.length) upstream.write(head)
      upstream.pipe(downstream).pipe(upstream)
    })
    downstream.on('close', () => upstream.destroy())
    upstream.on('close', () => downstream.destroy())
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    address: `http://127.0.0.1:${server.address().port}`,
    async close() {
      for (const socket of connections) socket.destroy()
      await new Promise(resolve => server.close(resolve))
    }
  }
}
