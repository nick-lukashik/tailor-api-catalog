import { createServer } from 'node:http'

export const PARSER_TEST_TOKEN = 'test-parser-token-0123456789abcdef'

/** A stand-in for tailor-api-parser's `GET /internal/versions`: `set(...)` says what it makes now. */
export async function startParser() {
    let versions = {
        promptVersion: 4,
        formatVersion: 4,
    }
    const server = createServer((request, response) => {
        response.setHeader('content-type', 'application/json')
        if (
            request.headers.authorization !== `Bearer ${PARSER_TEST_TOKEN}`
            || request.url !== '/api/v1/internal/versions'
        ) {
            response.statusCode = 404
            response.end('{}')
            return
        }
        response.end(JSON.stringify(versions))
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no address')
    return {
        url: `http://127.0.0.1:${address.port}`,
        set: (next: typeof versions) => {
            versions = next
        },
        close: () =>
            new Promise<void>(resolve => {
                server.closeAllConnections()
                server.close(() => resolve())
            }),
    }
}
