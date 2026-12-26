// The Outline client, against a fake Outline.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fakeOutline, png } from './fixtures/outline.mjs'
const { Outline, parseLink, imagesOf, replaceFile } = createRequire(import.meta.url)('../vscode/outline.js')

const image = (id, rest = '') => `![a \\[b\\]](/api/attachments.redirect?id=${id}${rest})`
const CODE = '@startuml\nclass A\n@enduml'

test('links and images', () => {
    assert.deepEqual(parseLink(' https://wiki.org/doc/my-page-Ab1/edit?x#h '), { origin: 'https://wiki.org', id: 'my-page-Ab1' })
    for (const bad of ['', 'my-page', 'https://wiki.org/s/abc', 'file:///doc/a']) assert.equal(parseLink(bad), undefined, bad)
    const text = `x ${image('1-a')} ![](https://x.org/a.png) [link](/api/attachments.redirect?id=3) | ${image('2', ' "source=diagrams.net say \\"hi\\" =600x400"')} |`
    assert.deepEqual(imagesOf(text).map(i => [i.label, i.attachment]), [['a [b]', '1-a'], ['a [b]', '2']])
    assert.equal(replaceFile(image('2', ' "full-width =600x400"'), '/n$&', png('', 200, 50)), '![a \\[b\\]](/n$& "full-width =600x150")')
})

for (const put of [false, true]) {
    test(`replaces the image everywhere, and nothing else (${put ? 'PUT' : 'POST'})`, async (t) => {
        const drawio = image('drawio', ' "source=diagrams.net"')
        const state = await fakeOutline(t, { put, text: `intro\n\n${image('old')}\n\n${drawio}\n\n${image('old', ' " =100x100"')}\n\nend`, files: { old: png(CODE), drawio: png() } })
        const outline = new Outline(state.origin, 'good')
        const { diagrams, unreadable } = await outline.diagrams('d')
        assert.deepEqual([diagrams.map(d => [d.attachment, d.code]), unreadable], [[['old', CODE]], 0])
        const sent = await outline.send('d', 'n', png(CODE, 10, 20), 'old')
        assert.equal(sent.attachment, 'new')
        assert.equal(state.text, `intro\n\n${image('new')}\n\n${drawio}\n\n${image('new', ' " =100x200"')}\n\nend`)
        assert.ok(state.files.new.equals(png(CODE, 10, 20)))
        assert.equal(state.leaked, false, 'the key was sent to the storage')

        assert.equal(await outline.send('d', 'n', png(CODE), 'old'), undefined, 'replaced since')
        state.next = 'added'
        await outline.send('d', 'n', png(CODE))
        assert.ok(state.text.endsWith('end\n\n![n](/api/attachments.redirect?id=added)'))
    })
}

test('an Outline that cannot replace an image never loses the document', async (t) => {
    const text = `intro ${image('old')}`
    const state = await fakeOutline(t, { text, files: {}, patch: false })
    await assert.rejects(new Outline(state.origin, 'good').send('d', 'n', png(CODE), 'old'), /1\.7/)
    assert.ok(state.text.startsWith(text))
    await assert.rejects(new Outline(state.origin, 'bad').diagrams('d'), { status: 401, message: 'Invalid API key' })
})
