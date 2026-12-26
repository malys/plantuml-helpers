import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

const cli = fileURLToPath(new URL('../vscode/cli.js', import.meta.url))
const skip = !fs.existsSync(new URL('../vscode/data/catalog.json', import.meta.url)) && 'run the build first'
const run = (args, env = {}) => new Promise(resolve => execFile(process.execPath, [cli, ...args],
    { env: { PATH: '', ...env }, timeout: 15000 }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })))

test('icons, macros and templates', { skip }, async () => {
    const icons = await run(['icons', 's3', '--limit', '1'])
    assert.match(icons.stdout, /!include <awslib14\/AWSCommon>\n.*!include <awslib14\/Storage\/SimpleStorageService>/)
    assert.equal((await run(['icons', 'zzzzzz'])).code, 1)
    assert.match((await run(['macro', 'Rel'])).stdout, /Rel\(\$from, \$to/)
    assert.match((await run(['template', 'c4-aws'])).stdout, /\$sprite="Lambda"/)
    assert.equal((await run(['constructor'])).code, 1)
})

test('check and render go through the configured PlantUML, and only there', { skip }, async (t) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-'))
    const file = path.join(folder, 'a.puml')
    fs.writeFileSync(file, '@startuml\nPerson(u, "Zoé")\n@enduml\n')
    const received = []
    let answer = 'image'
    const server = http.createServer((request, response) => {
        const code = request.url.split('/').pop()
        const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'
        const standard = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
        const text = inflateRawSync(Buffer.from(code.replace(/./g, c => standard[alphabet.indexOf(c)]), 'base64')).toString()
        received.push(text)
        if (text.includes('broken')) response.writeHead(400, { 'x-plantuml-diagram-error': 'Syntax Error?', 'x-plantuml-diagram-error-line': '2' })
        response.end(answer)
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => { server.close(); fs.rmSync(folder, { recursive: true }) })
    const env = { PLANTUML_SERVER: `http://127.0.0.1:${server.address().port}/` }

    const lint = await run(['check', file])
    assert.equal(lint.code, 1) // null when killed for not ending by itself
    assert.match(lint.stdout, /a\.puml:2: warning: Person needs !include <C4\/C4_Context>/)
    assert.match(lint.stdout, /syntax NOT checked/)

    const rendered = await run(['render', file], env)
    assert.equal(rendered.stdout.trim(), path.join(folder, 'a.png'))
    assert.equal(fs.readFileSync(path.join(folder, 'a.png'), 'utf8'), 'image')
    assert.equal(received[0], fs.readFileSync(file, 'utf8'))

    fs.writeFileSync(file, '@startuml\nbroken\n@enduml\n')
    const broken = await run(['check', file], env)
    assert.equal(broken.code, 1)
    assert.match(broken.stderr, /line 2: Syntax Error/)

    // PlantUML draws the stack trace and reports a success when it has no ELK
    fs.writeFileSync(file, '@startuml\n!pragma layout elk\nclass A\n@enduml\n')
    assert.equal((await run(['check', file], env)).code, 0)
    answer = 'java.lang.ClassNotFoundException: org.eclipse.elk.graph.util.ElkGraphUtil'
    const noElk = await run(['check', file], env)
    assert.equal(noElk.code, 1)
    assert.match(noElk.stderr, /cannot use "!pragma layout elk"/)
})
