import fs from "node:fs/promises"
import path from "node:path"

import {
  botConfigSchema,
  runtimeStateSchema,
  type BotConfig,
  type RuntimeState,
  type ServerConfig,
} from "./schema.js"
import { getConfigPath, getRuntimeStatePath } from "./paths.js"

async function ensureParent(filePath: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
}

async function readJsonFile(filePath: string): Promise<unknown | undefined> {
  try {
    const content = await fs.readFile(filePath, "utf8")
    return JSON.parse(content) as unknown
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined
    }
    throw error
  }
}

async function writeJsonFile(filePath: string, data: unknown): Promise<void> {
  await ensureParent(filePath)
  const tempFilePath = `${filePath}.tmp`
  await fs.writeFile(tempFilePath, `${JSON.stringify(data, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  })
  await fs.rename(tempFilePath, filePath)
  await fs.chmod(filePath, 0o600)
}

export async function loadConfig(): Promise<BotConfig | undefined> {
  const data = await readJsonFile(getConfigPath())
  if (!data) return undefined
  return botConfigSchema.parse(data)
}

export async function saveConfig(config: BotConfig): Promise<void> {
  await writeJsonFile(getConfigPath(), botConfigSchema.parse(config))
}

export async function requireConfig(): Promise<BotConfig> {
  const config = await loadConfig()
  if (!config) {
    throw new Error(`Missing config file. Run the setup CLI first: ${getConfigPath()}`)
  }
  return config
}

export async function loadRuntimeState(): Promise<RuntimeState> {
  const data = await readJsonFile(getRuntimeStatePath())
  return runtimeStateSchema.parse(data ?? {})
}

export async function saveRuntimeState(state: RuntimeState): Promise<void> {
  await writeJsonFile(getRuntimeStatePath(), runtimeStateSchema.parse(state))
}

export function findServer(config: BotConfig, name: string): ServerConfig | undefined {
  return config.servers.find((server) => server.name === name)
}

export function getDefaultServer(config: BotConfig): ServerConfig | undefined {
  if (config.defaultServer) {
    const byName = findServer(config, config.defaultServer)
    if (byName) return byName
  }

  return config.servers[0]
}

export function redactConfig(config: BotConfig): Record<string, unknown> {
  return {
    ...config,
    telegram: {
      ...config.telegram,
      botToken: config.telegram.botToken ? "<redacted>" : "",
    },
  }
}
