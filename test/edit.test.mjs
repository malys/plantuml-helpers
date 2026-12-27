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

const at = (text, line) => parse(text).relations.find(r => r.line === line)

test('sequence diagrams: order, undeclared participants and dashes', () => {
    const text = '@startuml\nactor User as u\nu->web++: login\nweb -> auth : check\nauth --> web\n@enduml'
    assert.deepEqual(parse(text).relations.map(r => [r.from, r.to, r.fields.label]), [['u', 'web', 'login'], ['web', 'auth', 'check'], ['auth', 'web', '']])
    assert.deepEqual(edit.implicit(parse(text)), ['web', 'auth'])
    // Declaring the last one alone would put it first
    assert.match(edit.declare(text, catalog, 'auth', 'participant'), /as u\nparticipant web\nparticipant auth\nu->web/)
    assert.match(edit.addRelation(text, catalog, { from: 'web', to: 'u', label: 'wait', after: 2, arrow: '->' }), /login\nweb -> u : wait\nweb -> auth/)
    assert.deepEqual(edit.shift(text, catalog, at(text, 3), 1).text.split('\n').slice(2, 5), ['u->web++: login', 'auth --> web', 'web -> auth : check'])
    assert.equal(edit.shift(text, catalog, at(text, 2), -1), null)
    const dashed = edit.toggleDashed(text, catalog, at(text, 3), true)
    assert.equal(dashed.split('\n')[3], 'web --> auth : check')
    assert.equal(edit.toggleDashed(dashed, catalog, at(dashed, 3), true), text)
})

test('class diagrams: members, cardinalities, dots', () => {
    const text = '@startuml\nclass Order {\n  +id: int\n  +total()\n}\nclass Customer\nCustomer "1" *-- "0..*" Order : places\n@enduml'
    const { elements, relations } = parse(text)
    assert.deepEqual([...elements.keys()], ['Order', 'Customer'])
    assert.deepEqual([elements.get('Order').container, elements.get('Order').members], [false, '+id: int\n+total()'])
    assert.match(edit.setFields(text, catalog, elements.get('Order'), { members: '+id: int\n+close()' }), /Order \{\n  \+id: int\n  \+close\(\)\n\}\nclass Customer/)
    assert.match(edit.setFields(text, catalog, elements.get('Customer'), { label: 'Client', members: '+name' }), /class "Client" as Customer \{\n  \+name\n\}/)
    assert.equal(edit.toggleDashed(text, catalog, relations[0]).split('\n')[6], 'Customer "1" *.. "0..*" Order : places')
})

test('turns relations round, C4 included', () => {
    assert.match(edit.reverse(c4, catalog, parse(c4).relations[0]), /Rel\(api, u, "Uses"\)/)
    assert.match(edit.reverse(plain, catalog, parse(plain).relations[0]), /^d --> u : reads$/m)
})

test('changes the kind, copies, and keeps the rest', () => {
    // A person has no technology
    assert.match(edit.setKind(c4, catalog, parse(c4).elements.get('api'), 'Person', []), /\tPerson\(api, "API \(v1\), main"\) ' keep me/)
    assert.match(edit.setKind(plain, catalog, parse(plain).elements.get('d'), 'queue', []), /\tqueue "Data" as d/)
    const copy = edit.duplicate(plain, catalog, 'd')
    assert.equal(copy.alias, 'd2')
    assert.match(copy.text, /\tdatabase "Data" as d\n\tdatabase "Data" as d2\n\}/)
})

test('direction of the diagram', () => {
    assert.equal(edit.isAcross(edit.toggleAcross(plain)), true)
    assert.equal(edit.toggleAcross(edit.toggleAcross(plain)), plain)
})

test('elements without alias are found, and get one when they change', () => {
    const text = '@startuml\npackage "Some Services" {\n  [First Component]\n}\nactor "Bob Smith"\n[First Component] --> (Use it now)\n"Bob Smith" --> [First Component] : asks\n@enduml'
    const diagram = parse(text)
    assert.deepEqual([...diagram.elements.keys()], ['Some Services', 'First Component', 'Bob Smith'])
    assert.deepEqual(diagram.relations.map(r => [r.from, r.to]), [['First Component', 'Use it now'], ['Bob Smith', 'First Component']])
    assert.equal(edit.bracketKind(diagram, 'Use it now'), 'usecase')
    const named = edit.named(text, catalog, 'First Component')
    assert.equal(named.alias, 'first_component')
    assert.equal(named.text, text.replace('[First Component]\n}', '[First Component] as first_component\n}').replace('[First Component] -->', 'first_component -->').replace('--> [First Component]', '--> first_component'))
})

test('changes the icon of an element and the end of an arrow', () => {
    const set = (text, alias, name) => edit.setIcon(text, catalog, parse(text).elements.get(alias), icon(name))
    assert.match(set(c4, 'api', 'redis'), /!include <logos\/redis>[\s\S]*Container\(api, "API \(v1\), main", "Go", \$sprite="redis"\) ' keep me/)
    assert.match(set(plain, 'd', 'redis'), /\tdatabase "<\$redis>\\nData" as d/)
    const arrow = (text, to) => edit.setArrow(text, catalog, parse(text).relations[0], to)
    assert.match(arrow(plain, '..>'), /^u \.\.> d : reads$/m)
    assert.match(arrow(c4, 'BiRel'), /^BiRel\(u, api, "Uses"\)$/m)
})

test('new lines take the indentation of the diagram, not the one of its style', () => {
    const styled = plain.replace('@startuml\n', '@startuml\n<style>\nelement {\n  RoundCorner 8\n}\n</style>\n')
    assert.match(edit.addElement(styled, catalog, { shape: 'node', label: 'New', parent: 'g' }), /^\tnode "New" as new\w*$/m)
})
