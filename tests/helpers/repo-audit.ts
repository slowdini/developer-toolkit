// Running repo-audit against a stubbed GitHub, and reading its findings.

import { join } from 'node:path'
import { REPO, type Routes, stubGitHub } from './github.ts'
import { MAINTAINER_SCRIPTS } from './plugins.ts'
import type { RunResult, Sandbox } from './sandbox.ts'

export const REPO_AUDIT = join(MAINTAINER_SCRIPTS, 'repo-audit')

export interface Finding {
  layer: 'A' | 'B' | 'C'
  id: string
  ok: boolean | null
  summary: string
  fix: string | null
}

export interface Report {
  repo: string
  default_branch: string
  visibility: string
  approvals: number
  findings: Finding[]
}

/** Runs repo-audit in a session where gh would otherwise act as the bot. */
export async function runAudit(
  sandbox: Sandbox,
  routes: Routes,
  options: { cwd?: string; args?: string[] } = {},
): Promise<{ result: RunResult; report: Report | null }> {
  stubGitHub(sandbox, routes)
  const result = await sandbox.run([REPO_AUDIT, ...(options.args ?? [REPO])], {
    cwd: options.cwd,
    env: { SDT_TODAY: '2026-12-01', GH_TOKEN: 'ghs_the-bots-token' },
  })
  const report: Report | null = result.code === 0 ? JSON.parse(result.stdout) : null
  return { result, report }
}

export function finding(report: Report | null, id: string): Finding {
  const found = report?.findings.find((entry) => entry.id === id)
  if (found === undefined) throw new Error(`no finding ${id}`)
  return found
}

/** The ids of the findings that don't hold. */
export function notOk(report: Report | null): string[] {
  return (report?.findings ?? []).filter((entry) => entry.ok === false).map((entry) => entry.id)
}
