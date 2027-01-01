import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
const { parseRealms, parseRealm, clientsOf, drawRealm, drawMap, drawMatrix, drawRealms } = createRequire(import.meta.url)('../vscode/keycloak.js')

const REALM = {
    realm: 'shop', defaultRole: { name: 'default-roles-shop' },
    roles: {
        realm: [{ name: 'offline_access' }, { name: 'staff', composites: { client: { orders: ['read'], hr: ['admin'] } } },
            { name: 'default-roles-shop', composites: { realm: ['offline_access'], client: { orders: ['own'], account: ['view-profile'] } } }],
        client: { account: [{ name: 'view-profile' }], empty: [], hr: [{ name: 'admin' }], orders: ['admin', 'refund', 'read', 'own', 'a"__b%x()'].map(name => ({ name })) },
    },
    groups: [{ name: 'Empty' }, { name: 'Support', realmRoles: ['staff'], subGroups: [{ name: 'Paris' }, { name: 'Lead', clientRoles: { orders: ['refund', 'admin'] } }] }],
}

test('groups, inherited roles, and same names in two clients', () => {
    assert.deepEqual(clientsOf(REALM), ['hr', 'orders'])
    const drawn = drawRealm(REALM)
    const alias = (label) => drawn.match(new RegExp(`"${label}" as (\\w+)`))?.[1] ?? assert.fail(`${label} in ${drawn}`)
    const linked = (from, to, label = '') => assert.ok(drawn.includes(`${alias(from)} --> ${alias(to)}${label}\n`), `${from} -> ${to} in ${drawn}`)
    linked('Every user', 'own')
    linked('Support', 'staff')
    linked('Support / Paris', 'Support', ' : inherits')
    linked('Support / Lead', 'Support', ' : inherits')
    linked('Support / Lead', 'admin\\\\nrefund') // same links: one box
    linked('staff', 'read', ' : includes')
    linked('staff', 'admin', ' : includes') // the one of "hr"
    assert.ok(drawn.includes('"<i>no group</i>\\na\'~__b<U+0025>x()"'))
    assert.doesNotMatch(drawn, /offline_access|view-profile|default-roles|"Empty"/)

    const less = drawRealm(REALM, ['orders'])
    assert.ok(less.includes("' Clients not shown: hr\n") && !less.includes('Client hr'))
})

test('files that are not a complete export', () => {
    assert.throws(() => parseRealm('x'), /not JSON/)
    for (const other of ['null', '[]', '{"a":1}']) assert.throws(() => parseRealm(other), /not the export or the import/)
    assert.throws(() => parseRealm('{"realm":"a"}'), /has no roles/)
    assert.equal(parseRealm(`\uFEFF${JSON.stringify(REALM)}`).realm, 'shop')
})

const USERS = { realm: 'shop', users: [
    { username: 'ana', groups: ['/Support/Lead'], credentials: [{ type: 'password', value: 'hunter2' }] }, { username: 'bob', groups: ['/Support/Lead'] },
    { username: 'eve', groups: ['/Support/Paris'], clientRoles: { orders: ['refund'] } }, { username: 'off', enabled: false, realmRoles: ['staff'] }, { username: 'none' },
    { username: 'service-account-sync', serviceAccountClientId: 'sync', realmRoles: ['staff'] },
] }

test('import files: users in a file of their own, several realms, and a partial import', () => {
    const files = (...all) => all.map((content, i) => ({ name: `/tmp/part-${i}.json`, text: JSON.stringify(content) }))
    const [shop, ...others] = parseRealms(files(REALM, USERS))
    assert.equal(others.length, 0)
    const drawn = drawRealm(shop), alias = (label) => drawn.match(new RegExp(`"${label}" as (\\w+)`))?.[1] ?? assert.fail(`${label} in ${drawn}`)
    assert.ok(drawn.includes(`${alias('ana\\\\nbob')} --> ${alias('Support / Lead')}\n`), 'same rights: one persona')
    assert.ok(drawn.includes(`${alias('eve')} --> ${alias('refund')}\n`) && drawn.includes(`component "sync"`))
    assert.doesNotMatch(drawn, /hunter2|"off"|"none"/)
    assert.equal(drawRealm(parseRealms(files(USERS, REALM))[0]), drawn, 'in any order')

    assert.deepEqual(parseRealms(files([REALM, { ...REALM, realm: 'other' }])).map(r => r.realm), ['shop', 'other'])
    // Roles that an import gives, without declaring them
    const [part] = parseRealms(files({ ifResourceExists: 'SKIP', groups: [{ name: 'Sales', clientRoles: { crm: ['edit'] } }], users: [{ username: 'zoe', groups: ['Sales'] }] }))
    assert.deepEqual([part.realm, clientsOf(part)], ['part-0', ['crm']])
    assert.match(drawRealm(part), /rectangle "edit"/)
    assert.throws(() => parseRealms(files([])), /not the export/)
})

test('the access map: rights are inherited by being inside a group', () => {
    const [realm] = parseRealms([REALM, { realm: 'shop', users: [...USERS.users, { username: 'kim', groups: ['/Support/Lead', '/Support/Paris'] }] }].map(c => ({ text: JSON.stringify(c) })))
    const drawn = drawMap(realm), alias = (label) => drawn.match(new RegExp(`"${label}" as (\\w+)`))?.[1] ?? assert.fail(`${label} in ${drawn}`)
    assert.match(drawn, /^rectangle "<b>Support<\/b>" .*\{\n\trectangle "<b>Paris<\/b>" .*\{\n\t\tperson "eve".*\n\t\}\n\trectangle "<b>Lead<\/b>" .*\{\n\t\tperson "ana\\nbob"/m)
    assert.match(drawn, new RegExp(`^${alias('kim')} -\\[#\\w+,dashed\\]-> ${alias('<b>Paris</b>')} : member$`, 'm'))
    assert.ok(!drawn.includes(`${alias('ana\\\\nbob')} -`), 'its group says it')
    assert.match(drawn, new RegExp(`^${alias('staff')} -\\[#\\w+,dashed\\]-> role\\d+ : includes$`, 'm'))
    assert.doesNotMatch(drawn, /hunter2|a'~__b/, 'the roles of nobody are in the matrix')
})

test('the access matrix tells what is given from what is inherited', () => {
    const [realm] = parseRealms([REALM, USERS].map(c => ({ text: JSON.stringify(c) })))
    const orders = drawMatrix(realm).split('Client orders')[1]
    const header = orders.split('\n').find(l => l.startsWith('|=')).split('|').map(c => c.replace(/^= | $/g, ''))
    const row = (label) => { const cells = orders.split('\n').find(l => l.startsWith('| ') && l.includes(label)).split('|'); return Object.fromEntries(header.map((name, i) => [name, cells[i]?.match(/[●○]/)?.[0]]).filter(c => c[1])) }
    assert.deepEqual(row('Every user'), { own: '●' })
    assert.deepEqual(row('<b>Support'), { read: '○' }) // through "staff"
    assert.deepEqual(row('<b>Lead'), { admin: '●', refund: '●', read: '○' }) // its own, then those of its parent
    assert.deepEqual(row('ana'), { admin: '○', refund: '○', read: '○' })
    assert.deepEqual(row('eve'), { refund: '●', read: '○' })
    assert.ok(orders.includes("nobody has here:</i>\na'~__b<U+0025>x()"))
    // Many roles: several tables, and one column for those that go together
    const many = (names) => drawMatrix(parseRealm(JSON.stringify({ realm: 'big', groups: names.map((n, i) => ({ name: `g${i}`, clientRoles: { app: n } })) }))).match(/^\|= .*/gm)
    assert.deepEqual(many([['a', 'b'], ['c']]), ['|= |= a\\nb |= c |'])
    assert.equal(many(Array.from({ length: 25 }, (_, i) => [`r${i}`])).length, 3)
})

// The build draws this file with the Java PlantUML
test('the three views of a realm', () => {
    const drawn = drawRealms(parseRealms([REALM, USERS].map(c => ({ text: JSON.stringify(c) }))), undefined, true)
    assert.deepEqual(drawn.match(/^@startuml .*|^!pragma.*/gm), ['@startuml shop-roles', '!pragma layout elk', '@startuml shop-access-map', '@startuml shop-access-matrix'])
    const file = new URL('fixtures/keycloak.puml', import.meta.url)
    if (process.env.UPDATE_FIXTURES) fs.writeFileSync(file, drawn)
    assert.equal(fs.readFileSync(file, 'utf8'), drawn, 'UPDATE_FIXTURES=1 writes it again')
})
