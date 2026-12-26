import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseMacros, buildCatalog } from '../libs/catalog.mjs'
import '../node_modules/zx/build/globals.js'
import { fromCode, fromExamples } from '../libs/processor.mjs'

test('reads every form of macro definition', () => {
    assert.deepEqual(parseMacros([
        '!unquoted procedure Person($alias, $label, $descr="a (b), c")',
        '!procedure LAYOUT_TOP_DOWN()',
        '!function RoundedBoxShape()',
        '!function $private($x)',
        '!define COLOR #fff',
        '!define EC2(a, b) X(a, b)',
        '  !definelong EC2(a, b, c="#F(1)")',
    ].join('\n')), [
        ['Person', 'p', '$alias, $label, $descr="a (b), c"'],
        ['LAYOUT_TOP_DOWN', 'p', ''],
        ['RoundedBoxShape', 'f', ''],
        ['COLOR', 'c', ''],
        ['EC2', 'p', 'a, b'],
        ['EC2', 'p', 'a, b, c="#F(1)"'],
    ])
})

test('follows alias libraries and include dependencies', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'))
    const write = (file, text) => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
        fs.writeFileSync(path.join(root, file), text)
    }
    write('awslib/README.md', '---\nlink: awslib14\n---\n')
    write('awslib14/README.md', '---\nlink:\nversion: 14.0\n---\n')
    write('awslib14/Compute/EC2.puml', '!include <awslib14/AWSCommon>\n!define EC2(a) x\n')
    write('awslib14/_examples_/e.puml', '!define NO(a) x\n')
    const catalog = buildCatalog(root)
    fs.rmSync(root, { recursive: true })
    assert.deepEqual(catalog, {
        links: { awslib: 'awslib14' },
        libs: { awslib14: { version: '14.0', files: { 'Compute/EC2': { m: [['EC2', 'p', 'a']], d: ['awslib14/AWSCommon'] } } } },
    })
})

test('snippets start at tabstop 1 and escape dollars', () => {
    assert.equal(fromCode({ prefix: 'Rel', params: '$from, $to', body: '' }).body, 'Rel(${1:\\$from},${2:\\$to})')
    assert.deepEqual(fromExamples({ prefix: '', title: 't', type: 'pum', body: 'a $x {\n}' }).body, ['a \\$x {', '\\}'])
})
