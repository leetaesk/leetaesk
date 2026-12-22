export const repo = 'leetaesk/leetaesk'
export const room = 'https://leetaesk-room.alluringbroth4.chatgpt.site'
const home = '[밤이 보러 가기](https://github.com/leetaesk)'
const botId = 41898282 // github-actions[bot]

export const actions = {
  feed: '참치 한 접시를 싹 비웠어! 포만감이 100%가 됐어.',
  play: '실뭉치 잡았다! 놀이 게이지가 100%가 됐어.',
  pet: '골골골. 귀 뒤를 긁어 주니까 기분이 좋아.',
  water: '화분에 물을 줬어. 내일은 새 잎이 날까?',
  sleep: '하암… 이불 덮어 줘서 고마워. 잘 자!'
}

function command(issue) {
  const actor = issue?.user
  if (!issue || issue.pull_request || issue.state !== 'open' || actor?.type !== 'User' ||
      !Number.isSafeInteger(issue.number) || issue.number < 1 ||
      !Number.isSafeInteger(actor.id) || actor.id < 1 ||
      typeof actor.login !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(actor.login)) return
  return Object.keys(actions).find(k => issue.title === 'bami|' + k)
}

function player(login) {
  return '[@' + login + '](https://github.com/' + login + ')'
}

function activity(turns) {
  const { kind, number, login } = turns.at(-1)
  const scores = new Map()
  for (const turn of turns) {
    const count = (scores.get(turn.id)?.count || 0) + 1
    scores.set(turn.id, { login: turn.login, count })
  }
  const leaders = [...scores.values()].sort((a, b) => b.count - a.count)
    .slice(0, 3).map((p, i) => (i + 1) + '위 ' + player(p.login) + ' ' + p.count + '회')

  return [
    '**마지막으로 다녀간 친구**　' + player(login) + '　[#' + number + '](https://github.com/' + repo + '/issues/' + number + ')',
    '<picture><img src="bami/' + kind + '.gif" width="590" alt="' + actions[kind] + '"></picture>',
    '**돌봄 순위**　' + leaders.join('　·　')
  ].join('\n\n')
}

export function render(readme, turns) {
  const block = /<!-- bami:start -->[\s\S]*?<!-- bami:end -->/g
  const hud = /\/bami\.svg\?turn=\d+/g
  if (readme.match(block)?.length !== 1 || readme.match(hud)?.length !== 1) {
    throw new Error('Expected one Bami HUD and one activity block in README.md')
  }
  return readme.replace(hud, '/bami.svg?turn=' + turns.at(-1).number)
    .replace(block, '<!-- bami:start -->\n' + activity(turns) + '\n<!-- bami:end -->')
}

export async function care(kind, request = fetch) {
  if (!Object.hasOwn(actions, kind)) throw new Error('Invalid action')
  const res = await request(room + '/api/room', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json', 'X-Player': crypto.randomUUID() },
    body: JSON.stringify({ kind })
  })
  if (res.status === 429) return null
  if (!res.ok) throw new Error('Care API returned ' + res.status)
  const record = (await res.json()).care?.[kind]
  if (!Number.isSafeInteger(record?.last) || record.last <= 0 || !Number.isSafeInteger(record.total) || record.total < 1) {
    throw new Error('Missing care receipt')
  }
  return record.last
}

// A bot-owned receipt separates the room write from the Git commit. On rerun,
// a completed room write can be published without sending another POST.
export async function play(event, { github, readme, turns, apply = care, publish, now = Date.now }) {
  if (event.action !== 'opened' || event.repository?.full_name !== repo) return
  const kind = command(event.issue)
  if (!kind) return
  const { number } = event.issue
  const path = 'issues/' + number
  const current = await github(path)
  if (command(current) !== kind || current.number !== number || current.user.id !== event.issue.user.id) return
  const { id, login } = current.user
  const prefix = '<!-- bami:' + number + ':' + kind + ':'
  const notes = await github(path + '/comments?per_page=100')
  let note = notes.find(n => n.user.id === botId && n.body?.startsWith(prefix))
  const status = note?.body.slice(prefix.length).split(' -->')[0]
  async function reply(stage, text) {
    const body = prefix + stage + ' -->\n' + text
    note = note ? await github('issues/comments/' + note.id, 'PATCH', { body })
      : await github(path + '/comments', 'POST', { body })
  }
  const close = () => github(path, 'PATCH', { state: 'closed' })
  async function wait() {
    await reply('wait', '조금 전에 돌봤어요. 1분 뒤에 새로 시도해 주세요.\n\n' + home)
    await close()
  }
  if (status === 'wait') return close()
  if (!turns.some(t => t.number === number)) {
    // Validate the editable template before the external write.
    const turn = { number, kind, id, login }
    render(readme, [...turns, turn])
    if (note) {
      if (!/^\d{13}$/.test(status)) throw new Error('Unconfirmed room write. Check before retrying.')
      turn.at = Number(status)
    } else {
      if (notes.length === 100) throw new Error('Cannot safely rule out an earlier receipt')
      if (turns.some(t => t.id === id && t.kind === kind && now() - t.at < 60000)) return wait()
      await reply('pending', '밤이에게 다녀올게요. 답글이 바뀔 때까지 잠시 기다려 주세요.')
      try {
        turn.at = await apply(kind)
      } catch (error) {
        await reply('pending', '방에서 응답을 확인하지 못했어요. 중복 처리를 막기 위해 멈췄어요. 이슈를 열어 두면 관리자가 확인할 수 있어요.')
        throw error
      }
      if (turn.at === null) return wait()
      await reply(turn.at, '밤이를 돌봤어요. 프로필에 기록하고 있어요.')
    }
    const updated = [...turns, turn].sort((a, b) => a.at - b.at)
    await publish(render(readme, updated), updated, number)
  }
  await reply('done', actions[kind] + '\n\n' + home + ' · 수치가 그대로라면 새로고침해 주세요.')
  await close()
}
