import { Command } from "commander"

import { getConfigPath, getRuntimeStatePath } from "./config/paths.js"
import { requireConfig, loadConfig, saveConfig, redactConfig, findServer } from "./config/store.js"
import { botConfigSchema } from "./config/schema.js"
import { checkServerHealth } from "./opencode/client.js"
import { prompt, promptOptional, promptYesNo } from "./cli/prompt.js"
import { verifyTelegramToken } from "./telegram/api.js"

async function runSetup(): Promise<void> {
  const existing = await loadConfig()

  const botToken = await prompt("Telegram bot token", existing?.telegram.botToken)
  const allowedUserId = await prompt("Allowed Telegram user ID", existing?.telegram.allowedUserId)

  const servers = [...(existing?.servers ?? [])]
  const shouldAdd = servers.length === 0 || await promptYesNo("Add an OpenCode server now?", true)

  if (shouldAdd) {
    const name = await prompt("Server name")
    const baseUrl = await prompt("Server URL", "http://127.0.0.1:4096")
    const username = await promptOptional("Basic auth username", "opencode")
    const passwordEnv = await promptOptional("Password env var name (optional)")
    servers.push({
      name,
      baseUrl,
      username: username || "opencode",
      ...(passwordEnv ? { passwordEnv } : {}),
    })
  }

  const defaultServer = servers[0]?.name
  const config = botConfigSchema.parse({
    telegram: { botToken, allowedUserId },
    defaultServer,
    servers,
  })

  await saveConfig(config)
  console.log(`Saved config to ${getConfigPath()}`)
  console.log(`Runtime state will be stored in ${getRuntimeStatePath()}`)
}

async function addServer(options: { name: string; url: string; username?: string; passwordEnv?: string }): Promise<void> {
  const config = await requireConfig()
  if (findServer(config, options.name)) {
    throw new Error(`Server ${options.name} already exists`)
  }

  config.servers.push({
    name: options.name,
    baseUrl: options.url,
    username: options.username || "opencode",
    ...(options.passwordEnv ? { passwordEnv: options.passwordEnv } : {}),
  })

  if (!config.defaultServer) {
    config.defaultServer = options.name
  }

  await saveConfig(config)
  console.log(`Added server ${options.name}`)
}

async function listServerConfigs(): Promise<void> {
  const config = await requireConfig()
  if (config.servers.length === 0) {
    console.log("No servers configured")
    return
  }

  for (const server of config.servers) {
    const suffix = server.name === config.defaultServer ? " (default)" : ""
    console.log(`${server.name}${suffix} -> ${server.baseUrl}`)
  }
}

async function removeServer(name: string): Promise<void> {
  const config = await requireConfig()
  const nextServers = config.servers.filter((server) => server.name !== name)
  if (nextServers.length === config.servers.length) {
    throw new Error(`Server ${name} not found`)
  }

  config.servers = nextServers
  if (config.defaultServer === name) {
    config.defaultServer = nextServers[0]?.name
  }

  await saveConfig(config)
  console.log(`Removed server ${name}`)
}

async function setDefaultServer(name: string): Promise<void> {
  const config = await requireConfig()
  if (!findServer(config, name)) {
    throw new Error(`Server ${name} not found`)
  }

  config.defaultServer = name
  await saveConfig(config)
  console.log(`Default server set to ${name}`)
}

async function showConfig(): Promise<void> {
  const config = await requireConfig()
  console.log(JSON.stringify(redactConfig(config), null, 2))
}

async function doctor(): Promise<void> {
  const config = await requireConfig()

  const telegram = await verifyTelegramToken(config.telegram.botToken)
  if (!telegram.ok) {
    console.log(`Telegram: failed (${telegram.error})`)
  } else {
    console.log(`Telegram: ok as @${telegram.userName ?? "unknown"}`)
  }

  for (const server of config.servers) {
    const health = await checkServerHealth(server)
    if (health.healthy) {
      console.log(`Server ${server.name}: ok (version ${health.version ?? "unknown"})`)
    } else {
      console.log(`Server ${server.name}: failed (${health.error ?? "unknown error"})`)
    }
  }
}

const program = new Command()
program.name("setup-cli")

program.command("setup").description("Interactive initial setup").action(runSetup)

const server = program.command("server").description("Manage OpenCode servers")
server
  .command("add")
  .requiredOption("--name <name>")
  .requiredOption("--url <url>")
  .option("--username <username>")
  .option("--password-env <passwordEnv>")
  .action(addServer)

server.command("list").action(listServerConfigs)
server.command("remove <name>").action(removeServer)
server.command("default <name>").action(setDefaultServer)

program.command("config-show").description("Print current config with secrets redacted").action(showConfig)
program.command("doctor").description("Verify Telegram and OpenCode connectivity").action(doctor)

await program.parseAsync(process.argv)
