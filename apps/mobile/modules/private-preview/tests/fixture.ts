import { createServer } from 'node:http'

let redirectedRequests = 0

createServer((_request, response) => {
  redirectedRequests++
  response.end('unexpected')
}).listen(3006, '127.0.0.1')

createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1:3005').pathname

  if (path === '/redirect') {
    response.writeHead(302, { Location: 'http://127.0.0.1:3006/target' })
    response.end()

    return
  }

  if (path === '/count') {
    response.end(String(redirectedRequests))

    return
  }

  if (path === '/set-cookie') {
    response.setHeader('Set-Cookie', 'fixture=secret; Path=/')
    response.end('ok')

    return
  }

  if (path === '/cookie') {
    response.end(request.headers.cookie ?? 'none')

    return
  }

  if (path === '/slow') return
  response.end('silent fixture')
}).listen(3005, '127.0.0.1', () => {
  process.stdout.write('Private transport fixture listening on http://127.0.0.1:3005/\n')
})
