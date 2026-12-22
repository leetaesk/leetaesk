import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { actions, care, play, render, repo, room } from './game.mjs'

const readme = readFileSync('README.md', 'utf8')
const baseTime = 1798000000000
const issue = (kind, number = 17) => ({
  number, state: 'open', title: 'bami|' + kind,
  user: { login: 'cat-friend', id: 7, type: 'User' }
})

function setup(opened = issue('feed')) {
  const event = { action: 'opened', repository: { full_name: repo }, issue: opened }
  const path = 'issues/' + opened.number
  const env = {
    readme, turns: [], notes: [], posts: [], current: structuredClone(opened),
    now: () => baseTime,
    apply: async kind => { env.posts.push(kind); return env.now() },
    publish: async (md, turns) => { env.readme = md; env.turns = turns },
    async github(url, method = 'GET', data) {
      if (method === 'GET' && url === path) return env.current
      if (method === 'GET' && url === path + '/comments?per_page=100') return env.notes
      if (method === 'POST' && url === path + '/comments') {
        const comment = { ...data, id: 51, user: { id: 41898282 } }
        env.notes.push(comment)
        return comment
      }
      if (method === 'PATCH' && url === 'issues/comments/51') return Object.assign(env.notes.at(-1), data)
      if (method === 'PATCH' && url === path) return Object.assign(env.current, data)
      assert.fail(method + ' ' + url)
    },
    run: () => play(event, env)
  }
  return env
}

for (const kind of Object.keys(actions)) {
  test(kind + ' button opens a prefilled issue and updates the shared HUD, reaction and score', async () => {
    const button = readme.split(/<a\s+/).find(line => line.includes('bami/buttons/' + kind + '.png'))
    const url = new URL(button.match(/href="([^"]+)"/)[1].replaceAll('&amp;', '&'))
    assert.equal(url.origin + url.pathname, 'https://github.com/' + repo + '/issues/new')
    assert.equal(url.searchParams.get('title'), 'bami|' + kind)
    assert.ok(url.searchParams.get('body').includes(button.match(/alt="([^"]+)"/)[1]))
    assert.ok(existsSync('bami/buttons/' + kind + '.png') && existsSync('bami/' + kind + '.gif'))
    const e = setup(issue(kind))
    await e.run()
    assert.deepEqual(e.posts, [kind])
    assert.equal(e.turns.length, 1)
    assert.ok(e.readme.includes(room + '/bami.svg?turn=17"'))
    assert.ok(e.readme.split('<!-- bami:start -->')[1].split('<!-- bami:end -->')[0].includes('bami/' + kind + '.gif'))
    assert.match(e.readme, /1위 \[@cat-friend\].+1회/)
    assert.equal(e.current.state, 'closed')
    assert.ok(e.notes[0].body.includes(actions[kind]))
    assert.equal(e.notes.length, 1)
  })
}

test('unrelated, edited, invalid, bot and closed issues cannot trigger a write', async () => {
  const user = issue('feed').user
  for (const override of [
    { title: 'feed' }, { title: 'bami|feed\nextra' }, { title: 'bami|constructor' },
    { user: { ...user, login: '[link](url)' } }, { user: { ...user, type: 'Bot' } },
    { pull_request: {} }, { state: 'closed' }, { number: -1 }
  ]) {
    const e = setup({ ...issue('feed'), ...override })
    e.github = () => assert.fail('unexpected API call')
    await e.run()
  }
  const e = setup()
  e.current.title = 'edited'
  await e.run()
  assert.deepEqual(e.posts, [])
  assert.deepEqual(e.notes, [])
})

test('readme changes outside the activity and HUD are preserved, top three use GitHub ids', () => {
  const turns = [3, 4, 5, 6, 4, 3, 4].map((id, i) =>
    ({ id, login: 'visitor-' + id, kind: 'water', number: i + 21, at: baseTime + i }))
  const md = render('intro\n' + readme + 'footer', turns)
  assert.match(md, /^intro\n/)
  assert.match(md, /footer$/)
  assert.match(md, /1위 \[@visitor-4\].*3회.*2위 \[@visitor-3\].*2회.*3위 \[@visitor-5\].*1회/)
  assert.doesNotMatch(md, /visitor-6/)
  assert.equal(render(md, turns), md)
})

test('same account and button wait one minute, independently of other buttons', async () => {
  for (const [kind, elapsed, expected] of [['feed', 59999, 0], ['feed', 60000, 1], ['pet', 0, 1]]) {
    const e = setup(issue(kind))
    e.turns = [{ id: 7, login: 'old-name', kind: 'feed', number: 2, at: baseTime - elapsed }]
    await e.run()
    assert.equal(e.posts.length, expected)
    assert.equal(e.turns.length, 1 + expected)
    assert.equal(e.current.state, 'closed')
  }
})

test('room receives only an allowed action with an anonymous player id, never GitHub credentials', async () => {
  const at = await care('play', async (url, req) => {
    assert.equal(url, room + '/api/room')
    assert.equal(req.method, 'POST')
    assert.equal(req.redirect, 'error')
    assert.deepEqual(JSON.parse(req.body), { kind: 'play' })
    assert.deepEqual(Object.keys(req.headers), ['Content-Type', 'X-Player'])
    assert.match(req.headers['X-Player'], /^[0-9a-f-]{36}$/)
    return Response.json({ care: { play: { total: 1, last: baseTime } }, notes: ['private'] })
  })
  assert.equal(at, baseTime)
  await assert.rejects(care('note', () => assert.fail('invalid POST')), /Invalid action/)
  await assert.rejects(care('feed', async () => Response.json({})), /Missing care receipt/)
})

test('room cooldown closes the issue without a score or commit', async () => {
  const e = setup()
  e.apply = kind => care(kind, async () => new Response(null, { status: 429 }))
  await e.run()
  assert.equal(e.current.state, 'closed')
  assert.match(e.notes[0].body, /1분/)
  assert.deepEqual(e.turns, [])
  assert.equal(e.readme, readme)
})

test('retry after a failed push or a failed issue close never repeats a room write', async () => {
  const e = setup()
  const publish = e.publish
  e.publish = () => { throw new Error('push failed') }
  await assert.rejects(e.run(), /push failed/)
  e.publish = publish
  await e.run()
  e.current.state = 'open'
  await e.run()
  assert.deepEqual(e.posts, ['feed'])
  assert.equal(e.turns.length, 1)
  assert.equal(e.notes.length, 1)
  assert.equal(e.current.state, 'closed')
})

test('a visitor cannot forge a receipt, uncertain writes stop safely', async () => {
  const e = setup()
  e.notes.push({ user: { id: 7 }, body: '<!-- bami:17:feed:1798000000000 -->' })
  e.apply = async kind => { e.posts.push(kind); throw new Error('timeout') }
  await assert.rejects(e.run(), /timeout/)
  await assert.rejects(e.run(), /Unconfirmed/)
  assert.deepEqual(e.posts, ['feed'])
  assert.equal(e.current.state, 'open')
  assert.equal(e.turns.length, 0)
})

test('broken template is detected before contacting the room', async () => {
  const e = setup()
  e.readme = readme.replace('<!-- bami:end -->', '')
  await assert.rejects(e.run(), /Expected one/)
  assert.deepEqual(e.posts, [])
  assert.deepEqual(e.notes, [])
})
