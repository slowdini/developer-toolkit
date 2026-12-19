import { symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { BOT, configDir, initRepo, setUpBot } from './bot.ts'
import { type Answer, REPO } from './github.ts'
import { BOT_PLUGIN } from './plugins.ts'
import { HEAD, NUMBER } from './pull-request.ts'
import type { Sandbox } from './sandbox.ts'

export async function autoMergeRepo(sandbox: Sandbox) {
  setUpBot(sandbox)
  symlinkSync(BOT_PLUGIN, join(configDir(sandbox), 'current'))
  return initRepo(sandbox, `https://github.com/${REPO}.git`, { asBot: true })
}

export function autoMergeView(fields = {}, viewer = `${BOT.slug}[bot]`): Answer {
  const pullRequest = {
    id: 'PR_test',
    number: NUMBER,
    state: 'OPEN',
    isDraft: false,
    viewerDidAuthor: true,
    baseRefName: 'dev',
    headRefOid: HEAD,
    reviewDecision: 'REVIEW_REQUIRED',
    autoMergeRequest: null,
    ...fields,
  }
  return { body: { data: { viewer: { login: viewer }, repository: { pullRequest } } } }
}

export const enabled = autoMergeView({ autoMergeRequest: { enabledAt: '2026-12-19T01:00:00Z' } })
export const requested = {
  body: { data: { enablePullRequestAutoMerge: { pullRequest: { id: 'PR_test' } } } },
}
