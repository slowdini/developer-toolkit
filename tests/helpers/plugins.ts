// Where the toolkit's plugins live in this repository. Each one is installed on its own,
// from its own folder under plugins/.

import { join } from 'node:path'

export const ROOT = join(import.meta.dir, '..', '..')

export const PLUGIN_NAMES = ['dtk-dev-tools', 'dtk-maintainer-tools', 'dtk-bot'] as const
export type PluginName = (typeof PLUGIN_NAMES)[number]

export function pluginDir(name: PluginName): string {
  return join(ROOT, 'plugins', name)
}

export const DEV_TOOLS = pluginDir('dtk-dev-tools')
export const MAINTAINER_TOOLS = pluginDir('dtk-maintainer-tools')
export const BOT_PLUGIN = pluginDir('dtk-bot')

export const DEV_SCRIPTS = join(DEV_TOOLS, 'scripts')
export const MAINTAINER_SCRIPTS = join(MAINTAINER_TOOLS, 'scripts')
export const BOT_SCRIPTS = join(BOT_PLUGIN, 'scripts')
