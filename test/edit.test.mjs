import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const core = require('../vscode/core.js')
const edit = require('../vscode/edit.js')

const catalog = new core.Catalog({ libs: {
    C4: { files: {
        C4_Context: { m: [['Person', 'p', '$alias, $label, $descr=""'], ['System_Boundary', 'p', '$alias, $label, $tags=""'], ['Rel', 'p', '$from, $to, $label, $techn=""']] },
        C4_Container: { d: ['C4/C4_Context'], m: [['Container', 'p', '$alias, $label, $techn="", $descr="", $sprite=""']] },
    } },
    awslib14: { files: { AWSCommon: {}, EC2: { m: [['EC2', 'p', 'e_alias, e_label, e_techn'], ['EC2', 'p', 'e_alias, e_label, e_techn, e_descr']], s: ['EC2'] } } },
    logos: { files: { redis: { s: ['redis'] } } },
} })
const c4 = `@startuml
!include <C4/C4_Container>
Person(u, "User")
System_Boundary(s, "Shop") {
\tContainer(api, "API (v1), main", "Go") ' keep me
}
Rel(u, api, "Uses")
SHOW_LEGEND()
@enduml`
const plain = `@startuml
actor "Users" as u
rectangle "Group" as g {
\tdatabase "Data" as d
}
u --> d : reads
@enduml`
const parse = (text) => edit.parse(text, catalog)
const icon = (name) => catalog.searchIcons(name)[0]

test('reads elements, containers and relations of both styles', () => {
    const a = parse(c4)
    assert.deepEqual([...a.elements.keys()], ['u', 's', 'api'])
    assert.deepEqual([a.elements.get('s').line, a.elements.get('s').end], [3, 5])
    assert.deepEqual(a.elements.get('api').fields, { label: 'API (v1), main', techn: 'Go', descr: '' })
    assert.deepEqual(a.relations.map(r => [r.from, r.to, r.fields.label]), [['u', 'api', 'Uses']])
    const b = parse(plain)
    assert.deepEqual([...b.elements.keys()], ['u', 'g', 'd'])
    assert.deepEqual(b.relations.map(r => [r.from, r.to, r.fields.label]), [['u', 'd', 'reads']])
})

test('changes fields and nothing else on the line', () => {
    const changed = edit.setFields(c4, catalog, parse(c4).elements.get('api'), { label: 'New "name"', techn: 'Go', descr: 'Does it' })
    assert.equal(changed.split('\n')[4], `\tContainer(api, "New 'name'", "Go", $descr="Does it") ' keep me`)
    const rel = edit.setFields(c4, catalog, parse(c4).relations[0], { label: 'Calls', techn: 'HTTPS' })
    assert.equal(rel.split('\n')[6], 'Rel(u, api, "Calls", $techn="HTTPS")')
    assert.match(edit.setFields(plain, catalog, parse(plain).elements.get('d'), { label: 'DB' }), /\tdatabase "DB" as d/)
    assert.match(edit.setFields(plain, catalog, parse(plain).relations[0], { label: '' }), /^u --> d$/m)
})

test('adds elements in the right place, with their includes', () => {
    const add = (text, options) => edit.addElement(text, catalog, options)
    const inside = add(c4, { icon: icon('redis'), label: 'Café cache', techn: 'Redis', parent: 's' })
    assert.match(inside, /' keep me\n\tContainer\(cafe_cache, "Café cache", "Redis", \$sprite="redis"\)\n\}/)
    assert.match(inside, /<C4\/C4_Container>\n!include <logos\/redis>\n/)
    const outside = add(plain, { icon: icon('ec2'), label: 'Web', techn: 't3' })
    assert.match(outside, /^@startuml\n!include <awslib14\/AWSCommon>\n!include <awslib14\/EC2>\n/)
    assert.match(outside, /\}\nEC2\(web, "Web", "t3"\)\nu --> d/)
    assert.match(add(plain, { icon: icon('redis'), label: 'u' }), /rectangle "<\$redis>\\nu" as u2/)
})

test('adds relations after the others, in the style of the diagram', () => {
    assert.match(edit.addRelation(c4, catalog, { from: 'api', to: 'u', label: 'Mails', techn: 'SMTP' }), /"Uses"\)\nRel\(api, u, "Mails", "SMTP"\)\nSHOW_LEGEND/)
    assert.match(edit.addRelation(plain, catalog, { from: 'g', to: 'u', label: '' }), /reads\ng --> u\n@enduml/)
})

test('removes an element with its content and its relations', () => {
    assert.equal(edit.removeElement(c4, catalog, 's'), '@startuml\n!include <C4/C4_Container>\nPerson(u, "User")\nSHOW_LEGEND()\n@enduml')
    assert.equal(edit.removeElement(plain, catalog, 'd'), '@startuml\nactor "Users" as u\nrectangle "Group" as g {\n}\n@enduml')
})

test('moves elements in and out of containers', () => {
    const moved = edit.moveElement(plain, catalog, 'u', 'g')
    assert.match(moved, /as d\n\tactor "Users" as u\n\}/)
    assert.equal(edit.moveElement(plain, catalog, 'd', undefined).split('\n')[4], 'database "Data" as d')
    assert.equal(edit.moveElement(plain, catalog, 'd', 'g'), null)
    assert.equal(edit.moveElement(plain, catalog, 'g', 'g'), null)
    assert.equal(edit.moveElement(plain, catalog, 'u', undefined), null)
})
