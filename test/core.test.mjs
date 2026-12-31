import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const core = require('../vscode/core.js')

const element = '$alias, $label, $techn="", $descr="", $sprite="", $tags=""'
const aws = () => ({ AWSCommon: { m: [['AWS_COLOR', 'c', '']] }, 'Compute/EC2': { m: [['EC2', 'p', 'e_alias, e_label, e_techn'], ['EC2', 'p', 'e_alias, e_label, e_techn, e_descr']] } })
const catalog = new core.Catalog({
    links: { awslib: 'awslib14' },
    libs: {
        C4: { files: {
            C4: { m: [['Rel', 'p', '$from, $to, $label, $techn=""'], ['SHOW_LEGEND', 'p', '']] },
            C4_Context: { d: ['C4/C4'], m: [['Person', 'p', '$alias, $label, $descr=""'], ['System_Boundary', 'p', '$alias, $label, $tags=""']] },
            C4_Container: { d: ['C4/C4_Context'], m: [['Container', 'p', element]] },
        } },
        awslib14: { files: { ...aws(), 'Storage/SimpleStorageService': { m: [['SimpleStorageService', 'p', 'e_alias, e_label, e_techn']], s: ['SimpleStorageService'] } } },
        logos: { files: { docker: { s: ['docker'] }, 'aws-s3': { s: ['aws-s3'] }, podio: { s: ['podio'] } } },
        office: { files: { 'Servers/pod': { m: [['OFF_POD', 'p', '_alias'], ['OFF_POD', 'p', '_alias,_label']], s: ['pod'] } } },
        'material2.1.19': { files: { move: { m: [['MA_MOVE', 'p', '_color'], ['MA_MOVE', 'p', '_color, _scale, _alias, _shape, _label']], s: ['ma_move'] } } },
        awslib20: { files: aws() },
    },
})
const diagram = (...lines) => ['@startuml', ...lines, '@enduml'].join('\n')
const codes = (...lines) => core.lint(diagram(...lines), catalog).map(p => p.code)
const macro = (name, text = '') => catalog.find(name, catalog.included(text))

test('includes are transitive, aliased, and recognised in remote copies', () => {
    assert.ok(catalog.included('!include <C4/C4_Container>').keys.has('C4/C4'))
    assert.ok(catalog.included('!include <awslib/Compute/EC2.puml>').keys.has('awslib14/Compute/EC2'))
    const remote = catalog.included('!include https://example.com/master/C4_Container.puml')
    assert.ok(remote.keys.has('C4/C4_Context') && !remote.opaque)
    assert.ok(catalog.included('!include ../common.puml').opaque)
    assert.equal(catalog.included("' !include <C4/C4>").keys.size, 0)
})

test('only what is missing gets included, common file first', () => {
    const none = catalog.included('')
    assert.deepEqual(catalog.missing('awslib14/Compute/EC2', none), ['awslib14/AWSCommon', 'awslib14/Compute/EC2'])
    assert.deepEqual(catalog.missing('C4/C4_Context', catalog.included('!include <C4/C4_Container>')), [])
})

test('includes use the library name of the diagram, else of the settings', () => {
    const key = 'awslib14/Compute/EC2'
    assert.deepEqual(catalog.missing(key, catalog.included('!include <awslib/AWSCommon>')), ['awslib/Compute/EC2'])
    assert.deepEqual(catalog.missing(key, catalog.included('!include <awslib14/AWSCommon>'), ['awslib']), [key])
    assert.deepEqual(catalog.missing(key, catalog.included(''), ['awslib']), ['awslib/AWSCommon', 'awslib/Compute/EC2'])
})

test('the library version of the diagram wins', () => {
    assert.equal(macro('EC2').lib, 'awslib14')
    assert.equal(macro('EC2', '!include <awslib20/AWSCommon>').lib, 'awslib20')
    const all = catalog.macros(catalog.included('!include <awslib20/AWSCommon>'))
    assert.deepEqual(all.filter(m => m.name === 'EC2').map(m => m.lib), ['awslib20'])
})

test('call snippets', () => {
    assert.equal(core.callSnippet(macro('Container')), 'Container(${1:alias}, "${2:label}", "${3:techn}", "${4:descr}")')
    assert.equal(core.callSnippet(macro('System_Boundary')), 'System_Boundary(${1:alias}, "${2:label}") {\n\t$0\n}')
    assert.match(core.callSnippet(macro('System_Boundary'), { sequence: true }), /Boundary_End\(\)$/)
    assert.equal(core.callSnippet(macro('AWS_COLOR')), 'AWS_COLOR')
})

test('finds the call and the parameter under the cursor', () => {
    const call = core.callAt('  Container(api, "API, (v2)", ')
    assert.deepEqual([call.name, call.index], ['Container', 2])
    assert.equal(core.activeParameter(element, core.callAt('Container(api, "API", $tags="x')), 5)
    assert.equal(core.callAt('Rel(a, b, "x")'), null)
})

test('new includes go after the existing ones', () => {
    assert.equal(core.includeOffset('@startuml\n!include <C4/C4>\nx'), 27)
    assert.equal(core.includeOffset('@startuml\nx'), 10)
})

test('lint accepts a good diagram and code that is not a macro call', () => {
    assert.deepEqual(codes('!include <C4/C4_Container>', 'title T', 'Person(u, "U")', 'Container(a, "A", "Go")',
        'database db', 'Rel(u, a, "Uses")', 'Rel(a, db, "Reads")', 'SHOW_LEGEND()'), [])
    assert.deepEqual(codes('class A {', '  Person(name, age)', '}'), [])
    assert.deepEqual(codes('!include ../common.puml', 'Person(u, "U")', 'Rel(u, elsewhere, "Uses")'), [])
})

test('lint reports each kind of problem', () => {
    assert.deepEqual(codes('Person(u, "U")'), ['missing-include'])
    const found = codes('!include <C4/C4_Container>', 'Container(a, "A")', 'Container(a, "B", "Go")', 'Rel(a, ghost, "Uses")')
    assert.deepEqual(found.sort(), ['c4-legend', 'c4-technology', 'c4-title', 'duplicate-alias', 'unknown-alias'])
})

test('problem positions are right in the second diagram of a file', () => {
    const text = diagram('a -> b') + '\n\n' + diagram('!include <C4/C4_Container>', 'title T', 'Person(u, "U")', '  Rel(u, ghost, "Uses")', 'SHOW_LEGEND()')
    const [problem, ...others] = core.lint(text, catalog)
    assert.equal(others.length, 0)
    assert.equal(text.slice(problem.start, problem.end), 'ghost')
})

test('icon search: synonyms, whole words first, hidden versions only on demand', () => {
    const names = (query, options) => catalog.searchIcons(query, options).map(i => `${i.lib}:${i.name}`)
    assert.deepEqual(names('s3'), ['awslib14:SimpleStorageService', 'logos:aws-s3'])
    assert.deepEqual(names('pod'), ['office:OFF_POD', 'logos:podio'])
    assert.deepEqual(names('nothing like this'), [])
    assert.deepEqual(names(''), [])
    assert.deepEqual(names('ec2', { only: 'awslib20' }), ['awslib20:EC2'])
    assert.ok(!names('ec2').includes('awslib20:EC2'))
})

test('icon insertion fits the library and the place', () => {
    const [docker] = catalog.searchIcons('docker')
    assert.equal(core.expand(core.iconInsertion(docker, '')), 'rectangle "<$docker>\\ndocker" as alias')
    const inside = (line) => line + core.expand(core.iconInsertion(docker, line))
    assert.equal(inside('Container(a, "A"'), 'Container(a, "A", $sprite="docker"')
    assert.equal(inside('Container(a, "A", '), 'Container(a, "A", $sprite="docker"')
    assert.equal(inside('Container(a, "A", $sprite='), 'Container(a, "A", $sprite="docker"')
    assert.equal(inside('Container(a, "A", $sprite="'), 'Container(a, "A", $sprite="docker')
    // The overload with a label, and the common file these libraries do not declare
    assert.equal(core.callSnippet(macro('OFF_POD', '!include <office/Servers/pod>')), 'OFF_POD(${1:alias}, "${2:label}")')
    assert.equal(core.expand(core.callSnippet(macro('MA_MOVE', '!include <material2.1.19/move>'))), 'MA_MOVE(black, 1, alias, rectangle, "label")')
    assert.deepEqual(catalog.missing('office/Servers/pod', catalog.included('')), ['tupadr3/common', 'office/Servers/pod'])
})

const real = new URL('../vscode/data/catalog.json', import.meta.url)
test('templates have no problem against the real libraries', { skip: !fs.existsSync(real) && 'run the build first' }, () => {
    const data = new core.Catalog(JSON.parse(fs.readFileSync(real)))
    for (const [name, { body }] of Object.entries(require('../vscode/snippets/architecture.json'))) {
        const text = core.expand(body.join('\n'))
        assert.deepEqual(core.lint(text, data), [], name)
        assert.ok(text.includes(core.STYLE), `${name}: common style`)
        assert.equal(core.cleanLayout(text), text, `${name}: manual placement`)
        for (const [, key] of text.matchAll(/!include <(.+)>/g)) assert.ok(data.file(data.resolve(key)), `${name}: ${key}`)
    }
})

test('layout: ELK switch and style can be undone', () => {
    const text = diagram('!include <C4/C4_Container>', 'Person(u, "U")')
    assert.equal(core.toggleElk(text).split('\n')[1], '!pragma layout elk')
    assert.equal(core.toggleElk(core.toggleElk(text)), text)
    assert.equal(core.toggleElk('@startuml\n!pragma layout smetana\na\n@enduml'), '@startuml\n!pragma layout elk\na\n@enduml')
    assert.ok(core.toggleStyle(text).startsWith(`@startuml\n!include <C4/C4_Container>\n<style>`))
    assert.equal(core.toggleStyle(core.toggleStyle(text)), text)
    const themed = core.setTheme(core.toggleStyle(text), 'cerulean')
    assert.ok(themed.startsWith('@startuml\n!include <C4/C4_Container>\n!theme cerulean\nPerson'), 'after the include, without the style that hides it')
    assert.deepEqual([text, themed, core.toggleStyle(themed), '@startuml\n!theme a from <b>\n@enduml', "@startuml\n' !theme a\n@enduml"].map(core.themeOf), ['', 'cerulean', '', 'a', ''])
    assert.equal(core.setTheme(core.setTheme(themed, 'mars'), ''), text)
    assert.ok(core.setTheme(core.toggleStyle(text), '').includes(core.STYLE), 'no theme: the style stays')
})

test('layout clean-up removes the manual placement, and nothing else', () => {
    const clean = (...lines) => core.cleanLayout(diagram(...lines)).split('\n').slice(1, -1)
    const same = ['a -> b', 'a .[#red].> b', 'order ||--o{ line', 'a --> b : go -up-> c', ':Go -up-> there;', 'note "x -r-> y" as n', "' a -r-> b", 'Rel_Back(a, b, "x")', 'Relax_R(a)', 'left to right direction']
    assert.deepEqual(clean(...same), same)
    assert.deepEqual(clean('a -R-> b', 'a .up.> b : x', 'a <|-u- b', 'a -[#red]left-> b', '[W]-down->[A]', 'a <==D==> b', '"A" "1" -le-> "*" b'),
        ['a --> b', 'a ..> b : x', 'a <|-- b', 'a -[#red]-> b', '[W]-->[A]', 'a <==> b', '"A" "1" --> "*" b'])
    assert.deepEqual(clean('Rel_R(a, b, "x")', 'BiRel_Down(a, b, "x")', 'Rel_Back_Neighbor(a, b, "x")', 'Lay_R(a, b)', 'skinparam nodesep 230'),
        ['Rel(a, b, "x")', 'BiRel(a, b, "x")', 'Rel_Back(a, b, "x")'])
    // A hidden link goes, unless it is what declares an element
    assert.deepEqual(clean('actor a', 'actor b', 'a -[hidden]R-> b', 'a -[hidden]- only'), ['actor a', 'actor b', 'a -[hidden]- only'])
})
