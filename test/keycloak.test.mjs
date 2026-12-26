import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { parseRealm, clientsOf, drawRealm } = createRequire(import.meta.url)('../vscode/keycloak.js')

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
    for (const other of ['null', '[]', '{"a":1}']) assert.throws(() => parseRealm(other), /not the export/)
    assert.throws(() => parseRealm('{"realm":"a"}'), /has no roles/)
    assert.equal(parseRealm(`\uFEFF${JSON.stringify(REALM)}`).realm, 'shop')
})
