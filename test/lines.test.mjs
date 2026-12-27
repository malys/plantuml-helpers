import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const L = createRequire(import.meta.url)('../vscode/lines.js')

const at = (text, s) => text.split('\n').findIndex(l => l.includes(s))
const activity = '@startuml\ntitle T\nstart\n:Read;\nif (ok?) then (yes)\n  :Work;\nelse (no)\n  :Give up;\nendif\n:Close;\nstop\n@enduml'
const mind = '@startmindmap\n<style>\nnode {\n}\n</style>\n* Root\n** A\n*** A1\n** B\n@endmindmap'
const gantt = "@startgantt\n[Design] requires 5 days\n[Build] requires 9 days\n[Build] starts at [Design]'s end\n@endgantt"

test('activity: fields, blocks, order', () => {
    const steps = L.steps(activity, 'ACTIVITY')
    assert.deepEqual(steps.find(s => s.fields.label === 'ok?').fields, { label: 'ok?', then: 'yes' })
    assert.match(L.setStep(activity, 'ACTIVITY', at(activity, 'ok?'), { label: 'in stock?', then: 'sure' }), /^if \(in stock\?\) then \(sure\)$/m)
    assert.equal(L.removeStep(activity, 'ACTIVITY', at(activity, 'if (')), '@startuml\ntitle T\nstart\n:Read;\n:Close;\nstop\n@enduml')
    const added = L.addStep(activity, 'ACTIVITY', 'Action', { label: 'Check' }, at(activity, ':Work'))
    assert.match(added.text, /  :Work;\n  :Check;\nelse/)
    assert.equal(added.text.split('\n')[added.line], '  :Check;')
    // Without a selection, before the end
    assert.match(L.addStep(activity, 'ACTIVITY', 'Loop', { label: 'more?' }).text, /:Close;\nwhile \(more\?\) is \(yes\)\n  :Work;\nendwhile \(no\)\nstop/)
    const up = L.shiftStep(activity, 'ACTIVITY', at(activity, ':Close'), -1)
    assert.match(up.text, /:Read;\n:Close;\nif/)
    assert.equal(up.line, 4)
})

test('mind map: a topic moves with what is below', () => {
    assert.deepEqual(L.steps(mind, 'MINDMAP').map(s => s.fields.label), ['Root', 'A', 'A1', 'B'])
    assert.match(L.addStep(mind, 'MINDMAP', 'Topic below', { label: 'A2' }, at(mind, '** A')).text, /\*\*\* A1\n\*\*\* A2\n\*\* B/)
    assert.match(L.addStep(mind, 'MINDMAP', 'Topic after', { label: 'C' }, at(mind, '** B')).text, /\*\* B\n\*\* C\n@end/)
    assert.match(L.addStep(mind, 'MINDMAP', 'Topic below', { label: 'C' }).text, /\*\* B\n\*\* C\n@end/)
    assert.match(L.moveStep(mind, 'MINDMAP', at(mind, '** A'), at(mind, '** B')).text, /\* Root\n\*\* B\n\*\*\* A\n\*\*\*\* A1\n@end/)
    assert.equal(L.moveStep(mind, 'MINDMAP', at(mind, '** A'), at(mind, 'A1')), null)
    assert.match(L.removeStep(mind, 'MINDMAP', at(mind, '** A')), /\* Root\n\*\* B\n@end/)
})

test('gantt: a new name is used everywhere, a removed task nowhere', () => {
    assert.equal(L.setStep(gantt, 'GANTT', 1, { label: 'Study', duration: '3 days' }), gantt.replaceAll('Design', 'Study').replace('5 days', '3 days'))
    assert.equal(L.removeStep(gantt, 'GANTT', 1), '@startgantt\n[Build] requires 9 days\n@endgantt')
    assert.match(L.addStep(gantt, 'GANTT', 'Task', { label: 'Test', duration: '2 days', after: 'Build' }).text, /end\n\[Test\] requires 2 days\n\[Test\] starts at \[Build\]'s end\n@end/)
})

test('JSON stays valid', () => {
    const body = (text) => JSON.parse(text.split('\n').slice(1, -1).join('\n'))
    const one = '@startjson\n{"name":"x","list":[1,2]}\n@endjson'
    const { text } = L.addStep(one, 'JSON', 'Property', { label: 'age', value: '4' })
    assert.deepEqual(body(text), { name: 'x', list: [1, 2], age: 4 })
    assert.deepEqual(body(L.removeStep(text, 'JSON', at(text, 'age'))), { name: 'x', list: [1, 2] })
    assert.deepEqual(body(L.shiftStep(text, 'JSON', at(text, 'age'), -1).text), { name: 'x', age: 4, list: [1, 2] })
    assert.deepEqual(body(L.setStep(text, 'JSON', at(text, 'name'), { label: 'name', value: 'say "hi"' })).name, 'say "hi"')
})

test('the other types', () => {
    const yaml = '@startyaml\na: 1\nb:\n  c: 2\n@endyaml'
    assert.match(L.addStep(yaml, 'YAML', 'Property inside', { label: 'd', value: '3' }, 2).text, /b:\n  c: 2\n  d: 3\n@end/)
    const net = '@startnwdiag\nnwdiag {\n  network dmz {\n    web [address = "1.1"];\n  }\n}\n@endnwdiag'
    assert.match(L.addStep(net, 'NWDIAG', 'Server', { label: 'db', address: '1.2' }).text, /"1\.1"\];\n    db \[address = "1\.2"\];\n  \}\n\}/)
    assert.match(L.addStep(net, 'NWDIAG', 'Network', { label: 'lan', address: '2.x' }).text, /\n  \}\n  network lan \{\n    address = "2\.x"\n  \}\n\}/)
    const salt = '@startsalt\n{\n  Login | "me"\n}\n@endsalt'
    assert.match(L.addStep(salt, 'SALT', 'Button', { label: 'OK' }).text, /"me"\n  \[OK\]\n\}/)
    assert.match(L.addStep('@startsalt\n{\n}\n@endsalt', 'SALT', 'Button', { label: 'OK' }).text, /\{\n\t\[OK\]\n\}/)
    const timing = '@startuml\nrobust "Web" as W\n@0\nW is Idle\n@enduml'
    assert.match(L.addStep(timing, 'TIMING', 'Compact line', { label: 'The user' }).text, /^@startuml\nconcise "The user" as The_user\nrobust/)
    assert.match(L.setStep(timing, 'TIMING', 3, { who: 'W', state: 'Busy' }), /W is Busy/)
    assert.match(L.setStep('@startregex\n[a-z]+\n@endregex', 'REGEX', 1, { code: '\\d+' }), /\n\\d\+\n/)
})
