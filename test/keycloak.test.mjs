import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
const { parseRealms, parseRealm, clientsOf, drawRealm, drawGlobal, drawOverview, drawMatrix, drawRealms } = createRequire(import.meta.url)('../vscode/keycloak.js')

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
    const alias = (label) => drawn.match(new RegExp(`"(?:<b>)?${label}(?:</b>)?" as (\\w+)`))?.[1] ?? assert.fail(`${label} in ${drawn}`)
    const linked = (from, to, label = '') => assert.ok(drawn.includes(`${alias(from)} --> ${alias(to)}${label}\n`), `${from} -> ${to} in ${drawn}`)
    linked('Every user', 'own')
    linked('Support', 'staff')
    linked('Support / Paris', 'Support', ' : inherits')
    linked('Support / Lead', 'Support', ' : inherits')
    linked('Support / Lead', 'admin\\\\nrefund') // same links: one box
    linked('staff', 'read', ' : includes')
    linked('staff', 'admin', ' : includes') // the one of "hr"
    assert.doesNotMatch(drawn, /offline_access|view-profile|default-roles|Empty|__b/)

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
    assert.ok(drawn.includes('"<b>Support / Lead</b>\\n<color:#64748B>ana, bob</color>"'), 'who only has the rights of a group is in its box')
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

const read = (...contents) => parseRealms(contents.map(c => ({ text: JSON.stringify(c) })))[0]
/** The cells of a table, without their colours: { row: { column: text } } */
function table(drawn) {
    const clean = (cell) => cell.replace(/<U\+00A0>|<[^>]*>|^= /g, '').trim(), rows = {}
    let header
    for (const line of drawn.split('\n').filter(l => l.startsWith('|'))) {
        const cells = line.split('|').slice(1, -1).map(clean)
        if (line.startsWith('|=')) header = cells
        else Object.assign(rows[cells[0]] ??= {}, Object.fromEntries(header.map((name, i) => [name, cells[i]]).slice(1).filter(c => c[1])))
    }
    return rows
}

test('the overview counts the roles of each group in each client', () => {
    const rows = table(drawOverview(read(REALM, USERS)))
    const [realm, hr, orders] = ['Realm roles\\n1 role', 'hr\\n1 role', 'orders\\n5 roles']
    assert.deepEqual(rows, {
        'Every user': { [orders]: '1' }, Support: { [realm]: '1', [hr]: '1', [orders]: '1' }, 'Paris  eve': { [realm]: '1', [hr]: '1', [orders]: '1' }, 'Lead  ana, bob': { [realm]: '1', [hr]: '1', [orders]: '3' },
        'Rights given to users, outside of groups  1 user': { [orders]: '1' }, 'Service accounts  1 account': { [realm]: '1', [hr]: '1', [orders]: '1' },
    })
})

test('the global view has every group, user, client and role, with one box for each group at the top', () => {
    const more = { realm: 'shop', clients: [{ clientId: 'orders' }, { clientId: 'old' }, { clientId: 'account' }], users: [{ username: 'lea' }, { username: 'max', groups: ['/Empty'] }] }
    const drawn = drawGlobal(read({ ...REALM, clients: more.clients }, USERS, more)), box = (title) => drawn.match(new RegExp(`^rectangle "<b>${title}</b>(.*)" as (\\w+)`, 'm')) ?? assert.fail(`${title} in ${drawn}`)
    const text = (title) => box(title)[1].replace(/<U\+00A0>|<[^>]*>/g, '').split('\\n').filter(Boolean)
    assert.match(drawn, /^title Global view of the realm shop: 4 groups, 6 users, 3 clients$/m)
    assert.match(drawn, /Not shown: 1 disabled user$/m)
    assert.deepEqual(text('Support'), ['Paris', 'eve', 'Lead', 'ana, bob'])
    assert.deepEqual(text('Rights given to users'), ['eve', 'orders: refund'])
    assert.deepEqual(text('Service accounts'), ['sync', 'Realm roles: staff'])
    assert.deepEqual([text('Groups without a role here'), text('Users without group'), text('Clients without roles')], [['Empty', 'max'], ['none, lea'], ['old']])
    assert.deepEqual(text('hr'), ['admin'])
    for (const client of ['Realm roles', 'hr', 'orders']) assert.match(drawn, new RegExp(`^${box('Support')[2]} -\\[.*\\]-> ${box(client)[2]}$`, 'm'))
    assert.doesNotMatch(drawn, /hunter2/)
    // Hundreds of users: still one box, with a limit that is told
    const users = Array.from({ length: 300 }, (_, i) => ({ username: `user${i}`, groups: ['/Support'] })), large = drawGlobal(read(REALM, { realm: 'shop', users }))
    assert.equal(large.match(/^rectangle/gm).length, 6)
    assert.match(large, /user59.*\+240 more/)
})

test('the matrix of a client tells what is given from what is inherited', () => {
    const rows = table(drawMatrix(read(REALM, USERS), 'orders'))
    assert.deepEqual(rows, {
        'Every user': { own: '●' }, Support: { read: '○' }, 'Paris  eve': { read: '○' }, 'Lead  ana, bob': { admin: '●', refund: '●', read: '○' },
        eve: { refund: '●', read: '○' }, 'service sync': { read: '○' },
    })
    const drawn = drawMatrix(read(REALM, USERS), 'orders')
    assert.ok(drawn.includes("nobody has here:</i>\na'~__b<U+0025>x()"))
    assert.doesNotMatch(drawn, /hunter2/)
    // A subgroup is never under the group of another one
    const nested = { realm: 'n', groups: [{ name: 'A', clientRoles: { app: ['x'] } }, { name: 'B', clientRoles: { other: ['y'] }, subGroups: [{ name: 'C', clientRoles: { app: ['x'] } }] }] }
    assert.deepEqual(Object.keys(table(drawMatrix(read(nested), 'app'))), ['A', 'B', 'C'])
    // Many roles: several tables, and one column for those that go together
    const many = (names) => drawMatrix(read({ realm: 'big', groups: names.map((n, i) => ({ name: `g${i}`, clientRoles: { app: n } })) }), 'app').match(/^\|= .*/gm)
    assert.deepEqual(many([['a', 'b'], ['c']]), ['|= |= a\\nb |= c |'])
    assert.equal(many(Array.from({ length: 30 }, (_, i) => [`r${i}`])).length, 3)
})

// The build draws this file with the Java PlantUML
test('the views of a realm, from the most general to the details', () => {
    const drawn = drawRealms(parseRealms([REALM, USERS].map(c => ({ text: JSON.stringify(c) }))), undefined, true)
    assert.deepEqual(drawn.match(/^@startuml .*|^!pragma.*/gm), ['global', 'overview', 'realm-roles', 'client-hr', 'client-orders', 'roles'].map(v => `@startuml shop-${v}`).concat('!pragma layout elk'))
    const file = new URL('fixtures/keycloak.puml', import.meta.url)
    if (process.env.UPDATE_FIXTURES) fs.writeFileSync(file, drawn)
    assert.equal(fs.readFileSync(file, 'utf8'), drawn, 'UPDATE_FIXTURES=1 writes it again')
})
