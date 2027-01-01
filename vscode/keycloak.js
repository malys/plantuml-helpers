// Draws who can do what in a Keycloak realm, from the JSON files that Keycloak exports and imports: users, groups, roles,
// and the roles they contain. Only names are read: passwords and secrets of these files never get in a diagram.
'use strict'
const { STYLE, toggleElk } = require('./core.js')

// What Keycloak creates by itself in every realm
const BUILTIN_CLIENTS = /^(account|account-console|admin-cli|broker|realm-management|security-admin-console)$/
const BUILTIN_ROLES = /^(offline_access|uma_authorization)$/

const list = (value) => Array.isArray(value) ? value : []
const groupKey = (path) => JSON.stringify({ group: path })
/** "/Support/Lead", where a name with a slash has "~/" */
const keyOfPath = (path) => groupKey(path.replace(/^\//, '').split(/(?<!~)\//).map(s => s.replace(/~\//g, '/')))
const everyoneOf = (realm) => realm.defaultRole?.name ?? `default-roles-${realm.realm.toLowerCase()}`

/**
 * Reads the files of one or several realms, or throws: a realm, a list of realms, a partial import (without the name of its realm),
 * and the users that Keycloak puts in files of their own. `files`: [{ name, text }]
 */
function parseRealms(files) {
    const realms = new Map()
    for (const { name = 'realm', text } of files) {
        let content
        try { content = JSON.parse(text.replace(/^\uFEFF/, '')) } catch { throw new Error('this file is not JSON.') }
        for (const part of Array.isArray(content) ? content : [content]) {
            const isPart = part && typeof part === 'object' && ['roles', 'groups', 'users', 'clients'].some(k => part[k] && typeof part[k] === 'object')
            const realm = typeof part?.realm === 'string' ? part.realm : isPart ? name.replace(/^.*[\\/]|\.\w+$/g, '') : undefined
            if (!realm) throw new Error('this file is not the export or the import of a Keycloak realm.')
            const known = realms.get(realm) ?? {}
            realms.set(realm, { ...part, ...known, realm, users: [...list(known.users), ...list(part.users), ...list(part.federatedUsers)],
                groups: [...list(known.groups), ...list(part.groups)], roles: known.roles ?? part.roles })
        }
    }
    if (!realms.size) throw new Error('this file is not the export or the import of a Keycloak realm.')
    return [...realms.values()].map(realm => {
        const roles = declared(realm)
        if (!roles.realm.length && !Object.keys(roles.client).length) throw new Error(`"${realm.realm}" has no roles. Export again with "Include groups and roles" and "Include clients".`)
        return { ...realm, roles }
    })
}
const parseRealm = (text) => parseRealms([{ text }])[0]

/** The roles of a realm, with those that an import file gives without declaring them. */
function declared(realm) {
    const roles = { realm: [...list(realm.roles?.realm)], client: Object.fromEntries(Object.entries(realm.roles?.client ?? {}).map(([client, all]) => [client, [...list(all)]])) }
    const add = (all, name) => { if (!all.some(r => r.name === name)) all.push({ name }) }
    const given = (realmRoles, clientRoles) => {
        list(realmRoles).forEach(name => add(roles.realm, name))
        for (const [client, names] of Object.entries(clientRoles ?? {})) list(names).forEach(name => add(roles.client[client] ??= [], name))
    }
    const visit = (groups) => list(groups).forEach(g => { given(g.realmRoles, g.clientRoles); visit(g.subGroups) })
    visit(realm.groups)
    list(realm.users).forEach(u => given(u.realmRoles, u.clientRoles))
    for (const { composites } of [...roles.realm, ...Object.values(roles.client).flat()]) given(composites?.realm, composites?.client)
    return roles
}

/** Clients that define roles, without those of Keycloak: in "master", each realm has a client named "<realm>-realm". */
const clientsOf = ({ realm, roles }) => Object.keys(roles.client ?? {}).filter(c => roles.client[c].length
    && !BUILTIN_CLIENTS.test(c) && !(realm === 'master' && c.endsWith('-realm'))).sort()

/** Text of a label: no line break, no quote, and none of the marks PlantUML would interpret. */
const escape = (text) => text.replace(/\s+/g, ' ').replace(/"/g, "'").replace(/[\\%$<|]/g, c => `<U+00${c.charCodeAt(0).toString(16).toUpperCase()}>`).replace(/([*_/~-])(?=\1)/g, '~$1')
/** The first names of a long list, on several lines. */
const few = (names, most) => [...names.slice(0, names.length > most + 1 ? most : names.length).map(escape), ...(names.length > most + 1 ? [`<i>+${names.length - most} more</i>`] : [])].join('\\n')

/**
 * What the diagrams show:
 * - roles: key -> { client, name }, `client` being '' for the roles of the realm
 * - who: key -> { kind, names, path, parent, groups, members }. Users with roles of their own are personas, one for those with
 *   the same rights. The others are only `members` of their groups: what they can do is what the groups can.
 * - links: [{ from, to }], from who or what has a role to what it gets
 */
function read(realm, clients) {
    const id = (client, name) => JSON.stringify([client, name])
    const everyone = everyoneOf(realm)
    const roles = new Map(), links = new Map(), who = new Map()
    const link = (from, to) => links.set(JSON.stringify([from, to]), { from, to })
    const targets = (realmRoles, clientRoles) => [...new Set([...list(realmRoles).map(r => id('', r)),
        ...Object.entries(clientRoles ?? {}).flatMap(([client, names]) => list(names).map(r => id(client, r)))])].filter(r => roles.has(r))

    const shown = [...realm.roles.realm.filter(r => r.name !== everyone && !BUILTIN_ROLES.test(r.name)).map(role => ({ client: '', role })),
        ...clients.flatMap(client => (realm.roles.client[client] ?? []).map(role => ({ client, role })))]
    for (const { client, role } of shown) roles.set(id(client, role.name), { client, name: role.name })
    for (const { client, role } of shown) targets(role.composites?.realm, role.composites?.client).forEach(to => link(id(client, role.name), to))

    // A subgroup has the roles of its parents, so it only links to the nearest one that is drawn
    const visit = (groups, path, parent) => list(groups).forEach(group => {
        const names = [...path, group.name], key = groupKey(names), own = targets(group.realmRoles, group.clientRoles)
        const drawn = own.length || parent
        if (drawn) who.set(key, { kind: 'group', names: [group.name], path: names, parent, members: [] })
        if (parent) link(key, parent)
        own.forEach(to => link(key, to))
        visit(group.subGroups, names, drawn ? key : undefined)
    })
    visit(realm.groups, [])
    const groupsOf = (paths) => list(paths).map(keyOfPath).filter(key => who.has(key)).sort()

    // What every user gets: a role in recent versions, a list of names before Keycloak 13
    const shared = realm.roles.realm.find(r => r.name === everyone)?.composites
    const forAll = [...targets(shared?.realm ?? realm.defaultRoles, shared?.client), ...groupsOf(realm.defaultGroups)]
    if (forAll.length) who.set('every user', { kind: 'all', names: ['Every user'], path: ['Every user'] })
    forAll.forEach(to => link('every user', to))

    for (const user of list(realm.users)) {
        const own = targets(user.realmRoles, user.clientRoles).sort(), groups = groupsOf(user.groups), name = user.serviceAccountClientId ?? user.username
        if (user.enabled === false || !name || !(own.length || groups.length)) continue
        groups.forEach(group => who.get(group).members.push(name))
        if (!own.length) continue
        const kind = user.serviceAccountClientId ? 'service' : 'user', key = JSON.stringify({ [kind]: [own, groups] })
        if (!who.has(key)) who.set(key, { kind, names: [], path: [], groups })
        who.get(key).names.push(name)
        for (const to of [...own, ...groups]) link(key, to)
    }
    return { roles, who, links: [...links.values()] }
}

const fileName = (realm, view) => `${realm.realm.replace(/[^\w-]+/g, '-')}-${view}`
const notShown = (realm, clients) => {
    const hidden = clientsOf(realm).filter(c => !clients.includes(c))
    return hidden.length ? [`' Clients not shown: ${hidden.join(', ').replace(/\s+/g, ' ')}`] : []
}
/** Roles of one client with the same links share a box: hundreds of roles stay readable. */
function boxesOf({ roles, links }) {
    const boxes = new Map(), boxOf = new Map()
    for (const [key, { client, name }] of roles) {
        const from = links.filter(l => l.to === key).map(l => l.from).sort(), to = links.filter(l => l.from === key).map(l => l.to).sort()
        const same = JSON.stringify([client, from, to])
        if (!boxes.has(same)) boxes.set(same, { alias: `role${boxes.size + 1}`, client, names: [], alone: !from.length && !to.length })
        boxes.get(same).names.push(name)
        boxOf.set(key, boxes.get(same).alias)
    }
    return { boxes: [...boxes.values()], boxOf }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
/** The name of a group, whole when its parent is not drawn, and its members: their names, or how many they are. */
const groupTitle = (p, line = '\\n') => `<b>${escape((p.parent ? p.names : p.path).join(' / '))}</b>${p.members.length ? `${line}<color:#64748B>${p.members.length > 3 ? plural(p.members.length, 'user') : p.members.map(escape).join(', ')}</color>` : ''}`
const titleOf = (p, line) => p.kind === 'group' ? groupTitle(p, line) : p.kind === 'all' ? '<b>Every user</b>' : few(p.names, 5)
const ICONS = { all: 'actor', user: 'person', service: 'component' }
const groupCount = (groups) => list(groups).reduce((n, g) => n + 1 + groupCount(g.subGroups), 0)
const ORDER = ['all', 'group', 'user', 'service']

/** read(), with who can do what: direct(key) and rights(key) are sets of roles. */
function access(realm, clients) {
    const content = read(realm, clients), { roles, who, links } = content, next = new Map()
    for (const { from, to } of links) next.set(from, [...next.get(from) ?? [], to])
    const reached = (key, seen) => { for (const to of next.get(key) ?? []) if (!seen.has(to)) { seen.add(to); reached(to, seen) } return seen }
    const onlyRoles = (keys) => new Set([...keys].filter(key => roles.has(key)))
    const people = [...who].sort(([, a], [, b]) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
    const areas = ['', ...clients].map(client => ({ client, title: client ? escape(client) : 'Realm roles', roles: [...roles].filter(([, r]) => r.client === client).map(([key]) => key) })).filter(a => a.roles.length)
    return { ...content, people, areas, direct: (key) => onlyRoles(next.get(key) ?? []), rights: (key) => onlyRoles(reached(key, new Set())),
        depth: function depth(key) { return who.get(key).parent ? depth(who.get(key).parent) + 1 : 0 } }
}
const indent = (depth) => '<U+00A0>'.repeat(4 * depth)
const SHADES = ['<#DBEAFE> ', '<#93C5FD> ', '<#2563EB> <color:#FFFFFF>']

/** How many roles each group has in each client, darker when it has more of them. */
function drawOverview(realm, clients = clientsOf(realm)) {
    const { people, areas, direct, rights, depth } = access(realm, clients), most = 12
    const count = (keys, area) => area.roles.filter(key => keys.has(key)).length
    const rows = people.filter(([, p]) => p.kind === 'all' || p.kind === 'group').map(([key, p]) => ({ label: `${indent(depth(key))}${titleOf(p, '  ')}`, rights: rights(key) }))
    for (const [kind, title] of [['user', 'Rights given to users, outside of groups'], ['service', 'Service accounts']]) {
        const mine = people.filter(([, p]) => p.kind === kind), names = mine.reduce((n, [, p]) => n + p.names.length, 0)
        const given = new Set(mine.flatMap(([key]) => [...(kind === 'user' ? direct : rights)(key)]))
        if (names) rows.push({ label: `<i>${title}</i>  <color:#64748B>${plural(names, kind === 'user' ? 'user' : 'account')}</color>`, rights: given })
    }
    const cell = (row, area) => {
        const n = count(row.rights, area), share = n / area.roles.length
        return n ? `${SHADES[share > 2 / 3 ? 2 : share > 1 / 3 ? 1 : 0]}${n}${share > 2 / 3 ? '</color>' : ''} ` : ' '
    }
    const lines = []
    for (let at = 0; at < areas.length; at += most) {
        const part = areas.slice(at, at + most)
        lines.push(`|= |${part.map(a => `= ${a.title}\\n${plural(a.roles.length, 'role')} |`).join('')}`, ...rows.map(row => `| ${row.label} |${part.map(a => `${cell(row, a)}|`).join('')}`), ' ')
    }
    return [
        `@startuml ${fileName(realm, 'overview')}`, '', `title Who can access what in the realm ${escape(realm.realm)}`, ...notShown(realm, clients), '',
        'label overview [', 'Number of roles of each group in each client, with those it inherits. The darker, the more roles of this client it has.',
        ...(people.some(([, p]) => p.kind === 'all') ? ['All the others also have the rights of <b>Every user</b>.'] : []), ' ', ...lines, ']', '@enduml', '',
    ].join('\n')
}

// One colour for each group at the top: [line, background]
const COLORS = [['#2563EB', '#DBEAFE'], ['#C2410C', '#FFEDD5'], ['#15803D', '#DCFCE7'], ['#7E22CE', '#F3E8FF'], ['#BE185D', '#FCE7F3'], ['#0F766E', '#CCFBF1'], ['#A16207', '#FEF9C3'], ['#475569', '#E2E8F0']]

const GREY = '#94A3B8'
/** All the names, some on each line, or the first ones of a very long list. */
function names(all, most = 60, width = 46) {
    const lines = ['']
    for (const name of [...all.slice(0, most).map(escape), ...(all.length > most ? [`<i>+${all.length - most} more</i>`] : [])]) {
        const line = lines.at(-1)
        if (line && line.length + name.length > width) lines.push(name)
        else lines[lines.length - 1] = line ? `${line}, ${name}` : name
    }
    return lines.filter(Boolean)
}

/** The whole realm on one page: every group with its subgroups and users, every client with its roles, and who uses what. */
function drawGlobal(realm, clients = clientsOf(realm)) {
    const { roles, people, areas, direct, rights } = access(realm, clients), nodes = [], placed = new Set()
    const users = list(realm.users).filter(u => u.enabled !== false && u.username && !u.serviceAccountClientId)
    const members = new Map()
    for (const user of users) for (const key of list(user.groups).map(keyOfPath)) members.set(key, [...members.get(key) ?? [], user.username])
    const small = (lines, tab) => lines.map(line => `${indent(tab)}<color:#64748B>${line}</color>`)
    /** The lines of a group: its name, its users, then its subgroups. */
    const lines = (group, path, depth) => {
        const here = [...path, group.name], mine = members.get(groupKey(here)) ?? []
        mine.forEach(name => placed.add(name))
        return [`${indent(depth)}<b>${escape(group.name)}</b>`, ...small(names(mine), depth), ...list(group.subGroups).flatMap(sub => lines(sub, here, depth + 1))]
    }
    const keys = (group, path) => { const here = [...path, group.name]; return [groupKey(here), ...list(group.subGroups).flatMap(sub => keys(sub, here))] }
    const idle = []
    if (people.some(([, p]) => p.kind === 'all')) nodes.push({ lines: ['<b>Every user</b>'], rights: rights('every user') })
    for (const group of list(realm.groups)) {
        const given = new Set(keys(group, []).flatMap(key => [...rights(key)]))
        if (given.size) nodes.push({ lines: lines(group, [], 0), rights: given })
        else idle.push(...lines(group, [], 0))
    }
    // "ana, bob  orders: read, refund"
    const rolesOf = (given) => areas.flatMap(a => { const mine = a.roles.filter(key => given.has(key)).map(key => roles.get(key).name); return mine.length ? [`${a.title}: ${mine.map(escape).join(', ')}`] : [] }).join('; ')
    for (const [kind, title] of [['user', 'Rights given to users'], ['service', 'Service accounts']]) {
        const mine = people.filter(([, p]) => p.kind === kind)
        if (kind === 'user') mine.forEach(([, p]) => p.names.forEach(name => placed.add(name)))
        if (mine.length) nodes.push({ lines: [`<b>${title}</b>`, ...mine.flatMap(([key, p]) => [...names(p.names), ...small([rolesOf(direct(key))], 1)])], rights: new Set(mine.flatMap(([key]) => [...direct(key)])) })
    }
    const alone = users.map(u => u.username).filter(name => !placed.has(name)), off = list(realm.users).filter(u => u.enabled === false).length
    const without = list(realm.clients).map(c => c?.clientId).filter(id => typeof id === 'string' && !BUILTIN_CLIENTS.test(id) && !(realm.realm === 'master' && id.endsWith('-realm')) && !list(realm.roles.client[id]).length).sort()
    const others = [['Groups without a role here', idle], ['Users without group', small(names(alone), 0)], ['Clients without roles', small(names(without), 0)]].filter(([, all]) => all.length)
    const arrows = nodes.flatMap((node, i) => areas.flatMap((area, j) => {
        const n = area.roles.filter(key => node.rights.has(key)).length, share = n / area.roles.length
        return n ? [`who${i} -[${COLORS[i % COLORS.length][0]},thickness=${share > 2 / 3 ? 4 : share > 1 / 3 ? 2 : 1}]-> area${j}`] : []
    }))
    return [
        `@startuml ${fileName(realm, 'global')}`, STYLE, 'left to right direction', 'skinparam ranksep 200', 'skinparam nodesep 12', '',
        `title Global view of the realm ${escape(realm.realm)}: ${plural(groupCount(realm.groups), 'group')}, ${plural(users.length, 'user')}, ${plural(areas.filter(a => a.client).length + without.length, 'client')}`, ...notShown(realm, clients),
        `caption The thicker the arrow, the more roles of the client the group or its subgroups have${off ? `. Not shown: ${plural(off, 'disabled user')}` : ''}`, '',
        ...nodes.map((n, i) => `rectangle "${n.lines.join('\\n')}" as who${i} ${COLORS[i % COLORS.length][1]};line:${COLORS[i % COLORS.length][0].slice(1)}`), '',
        ...areas.map((a, j) => `rectangle "<b>${a.title}</b>\\n${small(names(a.roles.map(key => roles.get(key).name)), 0).join('\\n')}" as area${j}`), '',
        ...others.map(([title, all], i) => `rectangle "<b>${title}</b>\\n${all.join('\\n')}" as other${i} #F1F5F9;line:${GREY.slice(1)};line.dashed`), '',
        ...arrows, '@enduml', '',
    ].join('\n')
}

/** Every role of a client, or of the realm when `client` is '': who has it, given directly or inherited. */
function drawMatrix(realm, client, clients = clientsOf(realm)) {
    const { roles, who, people, areas, direct, rights, depth } = access(realm, clients), most = 12
    const area = areas.find(a => a.client === client)
    if (!area) return ''
    const rows = people.map(([key, p]) => ({ key, kind: p.kind, direct: direct(key), rights: rights(key), label: `${indent(p.kind === 'group' ? depth(key) : 0)}${p.kind === 'service' ? '<i>service</i> ' : ''}${titleOf(p, '  ')}` }))
        // Someone who only inherits here is a user of a group: the row of the group tells it
        .filter(row => row.kind !== 'user' || area.roles.some(key => row.direct.has(key)))
    const cell = (row, role) => row.direct.has(role) ? '<#2563EB> <color:#FFFFFF>●</color> ' : row.rights.has(role) ? '<#DBEAFE> <color:#1E3A8A>○</color> ' : ' '
    // The roles that everybody has in the same way share a column
    const columns = new Map(), nobody = [], lines = []
    for (const key of area.roles) {
        const cells = rows.map(row => cell(row, key)), same = cells.join('|')
        if (cells.every(c => c === ' ')) nobody.push(roles.get(key).name)
        else columns.set(same, { cells, names: [...columns.get(same)?.names ?? [], roles.get(key).name] })
    }
    const all = [...columns.values()]
    for (let at = 0; at < all.length; at += most) {
        const part = all.slice(at, at + most), shown = new Set()
        // A subgroup comes with its parents, or it would seem to be in the group above
        rows.forEach((row, i) => { if (part.some(c => c.cells[i] !== ' ')) for (let key = row.key; key; key = who.get(key).parent) shown.add(key) })
        lines.push(`|= |${part.map(c => `= ${c.names.map(escape).sort().join('\\n')} |`).join('')}`,
            ...rows.flatMap((row, i) => shown.has(row.key) ? [`| ${row.label} |${part.map(c => `${c.cells[i]}|`).join('')}`] : []), ' ')
    }
    if (nobody.length) {
        lines.push('<i>Roles that nobody has here:</i>')
        for (nobody.sort(); nobody.length;) lines.push(nobody.splice(0, 8).map(escape).join(', '))
    }
    return [
        `@startuml ${fileName(realm, client ? `client-${client.replace(/[^\w-]+/g, '-')}` : 'realm-roles')}`, '',
        `title ${client ? `Who has the roles of the client ${area.title}` : `Who has the roles of the realm ${escape(realm.realm)}`}`, '',
        'label matrix [', '<color:#2563EB>●</color> given directly   <color:#1E3A8A>○</color> inherited from a group, or from a role that includes it', ' ', ...lines, ']', '@enduml', '',
    ].join('\n')
}

/** Everything: groups, roles, and the roles that these include. */
function drawRealm(realm, clients = clientsOf(realm)) {
    const { roles, who, links } = read(realm, clients), { boxes, boxOf } = boxesOf({ roles, links })
    const people = [...who]
    people.forEach(([key], i) => boxOf.set(key, `group${i + 1}`))
    const frame = (client, title) => {
        const mine = boxes.filter(b => b.client === client && !b.alone)
        return mine.length ? [`rectangle "${title}" {`, ...mine.map(b => `\trectangle "${b.names.sort().map(escape).join('\\n')}" as ${b.alias}`), '}'] : []
    }
    const meaning = ({ from, to }) => roles.has(from) ? ' : includes' : who.get(from).kind === 'group' && who.has(to) ? ' : inherits' : ''
    return [
        `@startuml ${fileName(realm, 'roles')}`, STYLE, 'left to right direction', '',
        `title Groups and roles of the realm ${escape(realm.realm)}`, ...notShown(realm, clients), '',
        ...people.map(([key, p]) => `${ICONS[p.kind] ?? 'rectangle'} "${p.kind === 'group' ? groupTitle({ ...p, names: p.path }) : titleOf(p)}" as ${boxOf.get(key)}`), '',
        ...frame('', 'Realm roles'), ...clients.flatMap(c => frame(c, `Client ${escape(c)}`)), '',
        ...new Set(links.map(l => `${boxOf.get(l.from)} --> ${boxOf.get(l.to)}${meaning(l)}`)),
        '@enduml', '',
    ].join('\n')
}

/** The clients to choose from, when there are several. */
const choicesOf = (realms) => realms.flatMap(realm => clientsOf(realm).map(client => ({ realm: realm.realm, client, label: realms.length > 1 ? `${realm.realm} / ${client}` : client })))
/** The text of a file with the views of every realm, from the most general to the details, for the chosen clients. */
const drawRealms = (realms, chosen = choicesOf(realms), elk = false) => realms.flatMap(realm => {
    const clients = chosen.filter(c => c.realm === realm.realm).map(c => c.client), details = drawRealm(realm, clients)
    // Not the global view: with ELK, groups lose their colours
    return [drawGlobal(realm, clients), drawOverview(realm, clients), ...['', ...clients].map(client => drawMatrix(realm, client, clients)), elk ? toggleElk(details) : details]
}).filter(Boolean).join('\n')

module.exports = { choicesOf, drawRealms, parseRealms, parseRealm, clientsOf, drawGlobal, drawOverview, drawMatrix, drawRealm }
