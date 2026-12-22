import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { play, repo } from './game.mjs'

const { GITHUB_EVENT_NAME, GITHUB_REPOSITORY, GITHUB_REF, GITHUB_EVENT_PATH, GH_TOKEN } = process.env
if (GITHUB_EVENT_NAME !== 'issues' || GITHUB_REPOSITORY !== repo || GITHUB_REF !== 'refs/heads/main' || !GH_TOKEN) {
  throw new Error('Only process issue events from the profile default branch')
}

async function github(path, method = 'GET', payload) {
  const response = await fetch('https://api.github.com/repos/' + repo + '/' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: 'Bearer ' + GH_TOKEN,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'bami-care'
    },
    body: JSON.stringify(payload)
  })
  if (!response.ok) throw new Error(method + ' ' + path + ' returned ' + response.status)
  return response.json()
}

const history = '.github/bami/turns.json'
const git = (...args) => execFileSync('git', args, { stdio: 'inherit' })
function publish(readme, turns) {
  writeFileSync('README.md', readme)
  writeFileSync(history, '[\n  ' + turns.map(t => JSON.stringify(t)).join(',\n  ') + '\n]\n')
  git('add', '--', 'README.md', history)
  git('-c', 'user.name=github-actions[bot]',
      '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
      'commit', '-m', '밤이 돌봄 #' + turns.at(-1).number)
  git('push', 'origin', 'HEAD:main')
}

await play(JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')), {
  github,
  publish,
  readme: readFileSync('README.md', 'utf8'),
  turns: JSON.parse(readFileSync(history, 'utf8'))
})
