// A fake Outline whose files are on another server, as with S3.
import assert from 'node:assert/strict'
import http from 'node:http'

const chunk = (type, data) => {
    const size = Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    return Buffer.concat([size, Buffer.from(type), data, Buffer.alloc(4)])
}
/** Only the parts that are read: the size and the code. */
export function png(code, width = 10, height = 10) {
    const header = Buffer.alloc(13)
    header.writeUInt32BE(width, 0)
    header.writeUInt32BE(height, 4)
    return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), ...(code ? [chunk('iTXt', Buffer.from(`plantuml\0\0\0\0\0${code}`))] : [])])
}

const listen = async (handler) => {
    const server = http.createServer(async (request, response) => {
        const parts = []
        for await (const part of request) parts.push(part)
        await handler(request, Buffer.concat(parts), response)
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    return { server, origin: `http://127.0.0.1:${server.address().port}` }
}

/** `patch: false` acts as an Outline older than 1.7. */
export async function fakeOutline(t, { text, files, patch = true, put = false }) {
    const state = { text, files, leaked: false, next: 'new' }
    const storage = await listen(async (request, body, response) => {
        if (request.headers.authorization) state.leaked = true
        const id = new URL(request.url, 'http://x').searchParams.get('id')
        if (request.method === 'PUT') state.files[id] = body
        if (request.method === 'POST') {
            const form = await new Response(body, { headers: { 'Content-Type': request.headers['content-type'] } }).formData()
            assert.deepEqual([...form.keys()], ['key', 'file'])
            state.files[form.get('key')] = Buffer.from(await form.get('file').arrayBuffer())
        }
        response.end(request.method === 'GET' ? state.files[id] : undefined)
    })
    const outline = await listen((request, body, response) => {
        const url = new URL(request.url, 'http://x'), answer = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
        if (request.headers.authorization !== 'Bearer good') return answer(401, { message: 'Invalid API key' })
        const document = () => answer(200, { data: { id: 'uuid', title: 'Doc', text: state.text } })
        if (url.pathname === '/api/attachments.redirect') return response.writeHead(302, { Location: `${storage.origin}/?id=${url.searchParams.get('id')}` }).end()
        const input = JSON.parse(body)
        if (url.pathname === '/api/documents.info') return document()
        if (url.pathname === '/api/attachments.create') {
            const attachment = { id: state.next }
            return answer(200, { data: put ? { mode: 'put', url: `${storage.origin}/?id=${state.next}`, headers: { 'Content-Length': '1' }, attachment }
                : { mode: 'post', uploadUrl: storage.origin, form: { key: state.next }, attachment } })
        }
        assert.equal(url.pathname, '/api/documents.update')
        if (patch && input.editMode === 'patch') {
            if (!state.text.includes(input.findText)) return answer(400, { message: 'not found' })
            state.text = state.text.replace(input.findText, () => input.text)
        } else state.text = input.append ? state.text + input.text : input.text
        document()
    })
    t.after(() => { storage.server.close(); outline.server.close() })
    return Object.assign(state, { origin: outline.origin })
}
