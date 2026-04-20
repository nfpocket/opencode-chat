/** @jsxImportSource chat */

import { Actions, Button, Card, CardText, Chat } from "chat"
import { createTelegramAdapter } from "@chat-adapter/telegram"
import { createMemoryState } from "@chat-adapter/state-memory"
import type { Session } from "@opencode-ai/sdk"

import { currentContextCard, serversCard, sessionsCard } from "./keyboards.js"
import { formatCurrentText, formatHelpText, formatPromptReply, formatSessionsText } from "./format.js"
import { parseCommand, sessionTitleFromPrompt } from "./commands.js"
import { getDefaultServer, requireConfig, findServer } from "../config/store.js"
import type { BotConfig, ServerConfig } from "../config/schema.js"
import { RuntimeStateStore } from "../state/runtime.js"
import { abortSession, createSession, getServerStatus, getSession, listSessions, promptSession } from "../opencode/client.js"
import { chunkText } from "../util/text.js"

type BotDeps = {
  config: BotConfig
  runtime: RuntimeStateStore
}

function chatKeyForThread(thread: { channelId: string }): string {
  return thread.channelId
}

function assertAllowedUser(allowedUserId: string, actualUserId: string): void {
  if (allowedUserId !== actualUserId) {
    throw new Error("unauthorized")
  }
}

async function resolveActiveServer(deps: BotDeps, chatKey: string): Promise<ServerConfig> {
  const chatState = await deps.runtime.getChat(chatKey)
  const bySelection = chatState.serverName ? findServer(deps.config, chatState.serverName) : undefined
  const server = bySelection ?? getDefaultServer(deps.config)
  if (!server) {
    throw new Error("No servers are configured. Run the setup CLI first.")
  }
  return server
}

async function resolveActiveSession(deps: BotDeps, chatKey: string, server: ServerConfig): Promise<Session | undefined> {
  const chatState = await deps.runtime.getChat(chatKey)
  if (!chatState.sessionId) return undefined

  const session = await getSession(server, chatState.sessionId)
  if (session) return session

  await deps.runtime.clearSession(chatKey)
  return undefined
}

async function setActiveServer(deps: BotDeps, chatKey: string, serverName: string): Promise<void> {
  await deps.runtime.updateChat(chatKey, (current) => ({
    ...current,
    serverName,
    sessionId: undefined,
    sessionMenu: [],
  }))
}

async function setActiveSession(deps: BotDeps, chatKey: string, sessionId: string): Promise<void> {
  await deps.runtime.updateChat(chatKey, (current) => ({
    ...current,
    sessionId,
  }))
}

async function sendText(thread: { post(message: string): Promise<unknown> }, text: string): Promise<void> {
  for (const chunk of chunkText(text)) {
    await thread.post(chunk)
  }
}

async function showCurrent(thread: { channelId: string; post(message: string | ReturnType<typeof currentContextCard>): Promise<unknown> }, deps: BotDeps): Promise<void> {
  const chatKey = chatKeyForThread(thread)
  const server = await resolveActiveServer(deps, chatKey)
  const [status, session] = await Promise.all([
    getServerStatus(server),
    resolveActiveSession(deps, chatKey, server),
  ])

  await thread.post(currentContextCard({ server, status, session }))
  await sendText(thread, formatCurrentText({ server, status, session }))
}

async function showServers(thread: { channelId: string; post(message: string | ReturnType<typeof serversCard>): Promise<unknown> }, deps: BotDeps): Promise<void> {
  const chatKey = chatKeyForThread(thread)
  const current = await deps.runtime.getChat(chatKey)
  await thread.post(serversCard(deps.config.servers, current.serverName ?? deps.config.defaultServer))
}

async function showSessions(thread: { channelId: string; post(message: string | ReturnType<typeof sessionsCard>): Promise<unknown> }, deps: BotDeps): Promise<void> {
  const chatKey = chatKeyForThread(thread)
  const server = await resolveActiveServer(deps, chatKey)
  const sessions = (await listSessions(server)).slice(0, 8)
  const current = await deps.runtime.updateChat(chatKey, (state) => ({
    ...state,
    sessionMenu: sessions.map((session) => session.id),
  }))

  await thread.post(sessionsCard(sessions, current.sessionId))
  await sendText(thread, formatSessionsText(sessions))
}

async function ensureSession(deps: BotDeps, chatKey: string, server: ServerConfig, preferredTitle?: string): Promise<string> {
  const current = await deps.runtime.getChat(chatKey)
  if (current.sessionId) {
    const existing = await getSession(server, current.sessionId)
    if (existing) return current.sessionId
    await deps.runtime.clearSession(chatKey)
  }

  const session = await createSession(server, preferredTitle)
  await setActiveSession(deps, chatKey, session.id)
  return session.id
}

async function runPrompt(thread: { channelId: string; post(message: string): Promise<unknown> }, deps: BotDeps, text: string): Promise<void> {
  const chatKey = chatKeyForThread(thread)
  const server = await resolveActiveServer(deps, chatKey)
  const sessionId = await ensureSession(deps, chatKey, server, sessionTitleFromPrompt(text))

  await thread.post("Working...")
  const result = await promptSession(server, sessionId, text)
  await sendText(thread, formatPromptReply({
    server,
    sessionId: result.sessionId,
    outputText: result.outputText,
    errorText: result.errorText,
  }))
}

async function handleCommand(thread: { channelId: string; post(message: string | ReturnType<typeof currentContextCard> | ReturnType<typeof serversCard> | ReturnType<typeof sessionsCard>): Promise<unknown> }, deps: BotDeps, text: string): Promise<boolean> {
  const command = parseCommand(text)
  if (!command) return false

  const chatKey = chatKeyForThread(thread)

  switch (command.name) {
    case "start":
      await showCurrent(thread, deps)
      return true
    case "help":
      await sendText(thread, formatHelpText())
      return true
    case "current":
      await showCurrent(thread, deps)
      return true
    case "servers":
      await showServers(thread, deps)
      return true
    case "use": {
      if (!command.args) {
        await sendText(thread, "Usage: /use <server>")
        return true
      }
      const server = findServer(deps.config, command.args)
      if (!server) {
        await sendText(thread, `Unknown server: ${command.args}`)
        return true
      }
      await setActiveServer(deps, chatKey, server.name)
      await sendText(thread, `Active server set to ${server.name}`)
      await showCurrent(thread, deps)
      return true
    }
    case "sessions":
      await showSessions(thread, deps)
      return true
    case "new": {
      const server = await resolveActiveServer(deps, chatKey)
      const session = await createSession(server, command.args || undefined)
      await setActiveSession(deps, chatKey, session.id)
      await sendText(thread, `Created session ${session.title || session.id}\n${session.id}`)
      return true
    }
    case "session": {
      if (!command.args) {
        await sendText(thread, "Usage: /session <id>")
        return true
      }
      const server = await resolveActiveServer(deps, chatKey)
      const session = await getSession(server, command.args)
      if (!session) {
        await sendText(thread, `Session not found: ${command.args}`)
        return true
      }
      await setActiveSession(deps, chatKey, session.id)
      await sendText(thread, `Active session set to ${session.title || session.id}`)
      return true
    }
    case "abort": {
      const server = await resolveActiveServer(deps, chatKey)
      const current = await deps.runtime.getChat(chatKey)
      if (!current.sessionId) {
        await sendText(thread, "No active session to abort.")
        return true
      }
      const aborted = await abortSession(server, current.sessionId)
      await sendText(thread, aborted ? `Aborted session ${current.sessionId}` : `No running operation to abort for ${current.sessionId}`)
      return true
    }
    case "refresh":
      await showCurrent(thread, deps)
      return true
    case "prompt":
      if (!command.args) {
        await sendText(thread, "Usage: /prompt <text>")
        return true
      }
      await runPrompt(thread, deps, command.args)
      return true
    default:
      await sendText(thread, `Unknown command: /${command.name}`)
      return true
  }
}

export async function createBot() {
  const config = await requireConfig()
  const runtime = new RuntimeStateStore()
  const telegram = createTelegramAdapter({
    mode: "polling",
    botToken: config.telegram.botToken,
    longPolling: { timeout: 30 },
  })

  const bot = new Chat({
    userName: "opencode-bot",
    adapters: { telegram },
    state: createMemoryState(),
  })

  const deps: BotDeps = { config, runtime }

  bot.onDirectMessage(async (thread, message) => {
    try {
      assertAllowedUser(config.telegram.allowedUserId, message.author.userId)
    } catch {
      return
    }

    await thread.subscribe()
    const handled = await handleCommand(thread, deps, message.text)
    if (!handled) {
      await runPrompt(thread, deps, message.text)
    }
  })

  bot.onSubscribedMessage(async (thread, message) => {
    try {
      assertAllowedUser(config.telegram.allowedUserId, message.author.userId)
    } catch {
      return
    }

    const handled = await handleCommand(thread, deps, message.text)
    if (!handled) {
      await runPrompt(thread, deps, message.text)
    }
  })

  bot.onAction(async (event) => {
    if (!event.thread) return

    try {
      assertAllowedUser(config.telegram.allowedUserId, event.user.userId)
    } catch {
      return
    }

    const chatKey = chatKeyForThread(event.thread)

    if (event.actionId === "show_servers") {
      await showServers(event.thread, deps)
      return
    }

    if (event.actionId === "show_sessions") {
      await showSessions(event.thread, deps)
      return
    }

    if (event.actionId === "refresh_context") {
      await showCurrent(event.thread, deps)
      return
    }

    if (event.actionId === "new_session") {
      const server = await resolveActiveServer(deps, chatKey)
      const session = await createSession(server)
      await setActiveSession(deps, chatKey, session.id)
      await sendText(event.thread, `Created session ${session.title || session.id}\n${session.id}`)
      return
    }

    if (event.actionId === "abort_session") {
      const server = await resolveActiveServer(deps, chatKey)
      const chatState = await runtime.getChat(chatKey)
      if (!chatState.sessionId) {
        await sendText(event.thread, "No active session to abort.")
        return
      }
      const aborted = await abortSession(server, chatState.sessionId)
      await sendText(event.thread, aborted ? `Aborted session ${chatState.sessionId}` : `No running operation to abort for ${chatState.sessionId}`)
      return
    }

    if (event.actionId === "pick_server") {
      const index = Number(event.value)
      const server = deps.config.servers[index]
      if (!server) {
        await sendText(event.thread, "That server option is no longer available.")
        return
      }
      await setActiveServer(deps, chatKey, server.name)
      await sendText(event.thread, `Active server set to ${server.name}`)
      await showCurrent(event.thread, deps)
      return
    }

    if (event.actionId === "pick_session") {
      const index = Number(event.value)
      const chatState = await runtime.getChat(chatKey)
      const sessionId = chatState.sessionMenu[index]
      if (!sessionId) {
        await sendText(event.thread, "That session option is no longer available. Run /sessions again.")
        return
      }
      await setActiveSession(deps, chatKey, sessionId)
      await sendText(event.thread, `Active session set to ${sessionId}`)
      return
    }
  })

  return { bot, telegram }
}
