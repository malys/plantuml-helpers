// Reads and replaces the PlantUML images of an Outline wiki, through its API. No dependency on VS Code.
'use strict'
const { sourceOf } = require('./cli.js')

// ![label](address "title =600x400"): the way Outline writes the images it stores
const IMAGE = /!\[((?:\\.|[^\]\\])*)\]\(([^\s()]*\/api\/attachments\.redirect\?id=([\w-]+))(?:\s+"(?:\\.|[^"\\])*")?\)/g

/** { origin, id } of the link to a document, or undefined. */
function parseLink(link) {
    let url
    try { url = new URL(link.trim()) } catch { return }
    const id = /^https?:$/.test(url.protocol) && url.pathname.match(/^\/doc\/([^/]+)/)?.[1]
    return id ? { origin: url.origin, id } : undefined
}

/** { markdown, label, attachment } of each image. */
const imagesOf = (text) => [...text.matchAll(IMAGE)].map(([markdown, label, , attachment]) => ({ markdown, label: label.replace(/\\(.)/g, '$1'), attachment }))

/** The same image with another file. It keeps its width, and the height follows the proportions of the new file. */
function replaceFile(markdown, address, png) {
    return markdown.replace(/\]\([^\s()]+/, () => `](${address}`)
        .replace(/ =(\d+)x\d+"\)$/, (_, width) => ` =${width}x${Math.round(width * png.readUInt32BE(20) / png.readUInt32BE(16))}")`)
}

class Outline {
    constructor(origin, key) {
        this.origin = origin
        this.headers = { Authorization: `Bearer ${key}` }
    }

    async fetch(address, options = {}) {
        let response
        try {
            response = await fetch(new URL(address, this.origin), { signal: AbortSignal.timeout(60000), ...options })
        } catch (e) {
            throw new Error(`no answer (${e.cause?.message ?? e.message})`)
        }
        if (response.ok) return response
        const { message } = await response.json().catch(() => ({}))
        throw Object.assign(new Error(message || `error ${response.status}`), { status: response.status })
    }

    async call(method, body) {
        const response = await this.fetch(`/api/${method}`, { method: 'POST', body: JSON.stringify(body), headers: { ...this.headers, 'Content-Type': 'application/json' } })
        const answer = await response.json().catch(() => undefined)
        if (!answer?.data) throw new Error('the answer does not come from Outline. A login page may be in front of its API')
        return answer.data
    }

    /** The document, its images that contain PlantUML code, and the number of images that could not be read. */
    async diagrams(id) {
        const document = await this.call('documents.info', { id })
        let unreadable = 0
        // The same image can be there twice
        const images = [...new Map(imagesOf(document.text).map(i => [i.attachment, i])).values()]
        const found = await Promise.all(images.map(async (image) => {
            try {
                // fetch drops the key when Outline redirects to a storage on another server
                const response = await this.fetch(`/api/attachments.redirect?id=${image.attachment}`, { headers: this.headers })
                return { ...image, code: sourceOf(Buffer.from(await response.arrayBuffer())) }
            } catch { unreadable++ }
        }))
        return { document, diagrams: found.filter(i => i?.code), unreadable }
    }

    async upload(documentId, name, png) {
        const target = await this.call('attachments.create', { name: `${name}.png`, documentId, contentType: 'image/png', size: png.length, preset: 'documentAttachment' })
        const file = new Blob([png], { type: 'image/png' })
        if (target.mode === 'put') {
            const headers = Object.fromEntries(Object.entries(target.headers ?? {}).filter(([header]) => !/^(content-length|host)$/i.test(header)))
            await this.fetch(target.url, { method: 'PUT', body: file, headers })
        } else {
            const body = new FormData()
            for (const [field, value] of Object.entries(target.form)) body.append(field, value)
            body.append('file', file, `${name}.png`) // storages want the file last
            // The form is signed. Only old versions of Outline need the key, and no other server may receive it
            const own = new URL(target.uploadUrl, this.origin).origin === this.origin
            await this.fetch(target.uploadUrl, { method: 'POST', body, headers: own && !target.form.sig ? this.headers : {} })
        }
        return target.attachment
    }

    /**
     * Replaces an image of the document, or adds one at the end without `attachment`.
     * Returns { document, attachment }, or undefined when the image to replace is not there any more.
     */
    async send(id, name, png, attachment) {
        const { id: documentId, text } = await this.call('documents.info', { id })
        const old = attachment ? imagesOf(text).filter(i => i.attachment === attachment) : []
        if (attachment && !old.length) return
        const uploaded = await this.upload(documentId, name, png)
        const address = `/api/attachments.redirect?id=${uploaded.id}`
        // Outline older than 1.7 ignores "patch": without "append", it would replace the whole document by the image
        if (!attachment) return { document: await this.call('documents.update', { id: documentId, append: true, text: `\n\n![${name}](${address})` }), attachment: uploaded.id }
        let document
        for (const { markdown } of old) {
            document = await this.call('documents.update', { id: documentId, append: true, editMode: 'patch', findText: markdown, text: replaceFile(markdown, address, png) })
        }
        if (imagesOf(document.text).some(i => i.attachment === attachment)) throw new Error('the image was added at the end of the document, because replacing one needs Outline 1.7 or later')
        return { document, attachment: uploaded.id }
    }
}

module.exports = { Outline, parseLink, imagesOf, replaceFile }
