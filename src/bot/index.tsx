/** @jsxImportSource chat */

import { Actions, Button, Card, CardText, Chat } from "chat"
import { createTelegramAdapter } from "@chat-adapter/telegram"
import { createMemoryState } from "@chat-adapter/state-memory"
import type { Session } from "@opencode-ai/sdk"

import { currentContextCard, serversCard, sessionsCard } from "./keyboards.js"
import { formatCurrentText, formatHelpText, formatPromptReply, formatPromptStatus, formatSessionsText } from "./format.js"
import { parseCommand, sessionTitleFromPrompt } from "./commands.js"
import { getDefaultServer, requireConfig, findServer } from "../config/store.js"
import type { BotConfig, ServerConfig } from "../config/schema.js"
import { RuntimeStateStore } from "../state/runtime.js"
import { abortSession, createSession, getLatestAssistantMessage, getServerStatus, getSession, getSessionProgress, getSessionStatus, listSessions, promptSessionAsync } from "../opencode/client.js"
import { chunkText } from "../util/text.js"

type BotDeps = {
  config: BotConfig
  runtime: RuntimeStateStore
}

type PromptThread = {
  channelId: string
  post(message: string): Promise<unknown>
}

type ActivePrompt = {
  state: "starting" | "running"
  sessionId?: string
  server?: ServerConfig
  previousAssistantMessageId?: string
  lastPostedText?: string
}

const STATUS_POLL_INTERVAL_MS = 5000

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function showPromptStatus(thread: PromptThread, deps: BotDeps, activePrompts: Map<string, ActivePrompt>, chatKey: string): Promise<void> {
  const active = activePrompts.get(chatKey)
  if (active?.state === "starting") {
    await sendText(thread, "A request is starting. Try /status again in a moment.")
    return
  }

  if (active?.state === "running" && active.server && active.sessionId) {
    const progress = await getSessionProgress(active.server, active.sessionId, active.previousAssistantMessageId)
    await sendText(thread, formatPromptStatus({
      server: active.server,
      sessionId: active.sessionId,
      progress,
    }))
    return
  }

  const server = await resolveActiveServer(deps, chatKey)
  const session = await resolveActiveSession(deps, chatKey, server)
  if (!session) {
    await sendText(thread, "No active session selected.")
    return
  }

  const progress = await getSessionProgress(server, session.id)
  await sendText(thread, formatPromptStatus({
    server,
    sessionId: session.id,
    progress,
  }))
}

async function watchPrompt(thread: PromptThread, activePrompts: Map<string, ActivePrompt>, chatKey: string, text: string): Promise<void> {
  const active = activePrompts.get(chatKey)
  if (!active || active.state !== "running" || !active.server || !active.sessionId) return

  try {
    await promptSessionAsync(active.server, active.sessionId, text)

    for (;;) {
      await sleep(STATUS_POLL_INTERVAL_MS)

      const current = activePrompts.get(chatKey)
      if (!current || current.state !== "running" || current.sessionId !== active.sessionId) return

      const progress = await getSessionProgress(active.server, active.sessionId, active.previousAssistantMessageId)
      const statusText = formatPromptStatus({
        server: active.server,
        sessionId: active.sessionId,
        progress,
      })

      if (progress.status?.type !== "idle" && progress.outputText.trim() && statusText !== current.lastPostedText) {
        await sendText(thread, statusText)
        current.lastPostedText = statusText
      }

      if (progress.status?.type === "idle" || progress.completed || progress.errorText) {
        const finalProgress = progress.completed || progress.errorText
          ? progress
          : await getSessionProgress(active.server, active.sessionId, active.previousAssistantMessageId)

        await sendText(thread, formatPromptReply({
          server: active.server,
          sessionId: active.sessionId,
          outputText: finalProgress.outputText,
          errorText: finalProgress.errorText,
        }))
        return
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await sendText(thread, `Request failed: ${message}`)
  } finally {
    const current = activePrompts.get(chatKey)
    if (current && current.sessionId === active.sessionId) {
      activePrompts.delete(chatKey)
    }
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

async function runPrompt(thread: PromptThread, deps: BotDeps, activePrompts: Map<string, ActivePrompt>, text: string): Promise<void> {
  const chatKey = chatKeyForThread(thread)
  const existing = activePrompts.get(chatKey)
  if (existing?.state === "starting") {
    await sendText(thread, "A request is already starting for this chat. Use /status in a moment for progress.")
    return
  }
  if (existing?.state === "running" && existing.sessionId) {
    await sendText(thread, `A request is already running for session ${existing.sessionId}. Use /status for the latest output or /abort to stop it.`)
    return
  }

  activePrompts.set(chatKey, { state: "starting" })

  try {
    const server = await resolveActiveServer(deps, chatKey)
    const sessionId = await ensureSession(deps, chatKey, server, sessionTitleFromPrompt(text))
    const status = await getSessionStatus(server, sessionId)
    if (status?.type === "busy") {
      activePrompts.delete(chatKey)
      await sendText(thread, `Session ${sessionId} is already busy. Use /status for the latest output or /abort to stop it.`)
      return
    }

    const previousAssistant = await getLatestAssistantMessage(server, sessionId)
    const activePrompt: ActivePrompt = {
      state: "running",
      sessionId,
      server,
      previousAssistantMessageId: previousAssistant?.info.id,
    }
    activePrompts.set(chatKey, activePrompt)

    await sendText(thread, `Working on it for session ${sessionId}. I will post progress updates here. Use /status for the latest block.`)
    void watchPrompt(thread, activePrompts, chatKey, text)
  } catch (error) {
    activePrompts.delete(chatKey)
    throw error
  }
}

async function handleCommand(thread: { channelId: string; post(message: string | ReturnType<typeof currentContextCard> | ReturnType<typeof serversCard> | ReturnType<typeof sessionsCard>): Promise<unknown> }, deps: BotDeps, activePrompts: Map<string, ActivePrompt>, text: string): Promise<boolean> {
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
      if (activePrompts.has(chatKey)) {
        await sendText(thread, "Cannot switch servers while a request is running. Use /status to check progress or /abort to stop it first.")
        return true
      }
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
      if (activePrompts.has(chatKey)) {
        await sendText(thread, "Cannot create a new session while a request is running. Use /status to check progress or /abort to stop it first.")
        return true
      }
      const server = await resolveActiveServer(deps, chatKey)
      const session = await createSession(server, command.args || undefined)
      await setActiveSession(deps, chatKey, session.id)
      await sendText(thread, `Created session ${session.title || session.id}\n${session.id}`)
      return true
    }
    case "session": {
      if (activePrompts.has(chatKey)) {
        await sendText(thread, "Cannot switch sessions while a request is running. Use /status to check progress or /abort to stop it first.")
        return true
      }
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
      const active = activePrompts.get(chatKey)
      if (active?.state === "starting") {
        await sendText(thread, "The request is still starting. Try /abort again in a moment.")
        return true
      }
      if (active?.state === "running" && active.server && active.sessionId) {
        const aborted = await abortSession(active.server, active.sessionId)
        if (aborted) {
          activePrompts.delete(chatKey)
        }
        await sendText(thread, aborted ? `Aborted session ${active.sessionId}` : `No running operation to abort for ${active.sessionId}`)
        return true
      }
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
    case "status":
      await showPromptStatus(thread, deps, activePrompts, chatKey)
      return true
    case "refresh":
      await showCurrent(thread, deps)
      return true
    case "prompt":
      if (!command.args) {
        await sendText(thread, "Usage: /prompt <text>")
        return true
      }
      await runPrompt(thread, deps, activePrompts, command.args)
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
  const activePrompts = new Map<string, ActivePrompt>()

  bot.onDirectMessage(async (thread, message) => {
    try {
      assertAllowedUser(config.telegram.allowedUserId, message.author.userId)
    } catch {
      return
    }

    await thread.subscribe()
    const handled = await handleCommand(thread, deps, activePrompts, message.text)
    if (!handled) {
      await runPrompt(thread, deps, activePrompts, message.text)
    }
  })

  bot.onSubscribedMessage(async (thread, message) => {
    try {
      assertAllowedUser(config.telegram.allowedUserId, message.author.userId)
    } catch {
      return
    }

    const handled = await handleCommand(thread, deps, activePrompts, message.text)
    if (!handled) {
      await runPrompt(thread, deps, activePrompts, message.text)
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
      if (activePrompts.has(chatKey)) {
        await sendText(event.thread, "Cannot create a new session while a request is running. Use /status to check progress or /abort to stop it first.")
        return
      }
      const server = await resolveActiveServer(deps, chatKey)
      const session = await createSession(server)
      await setActiveSession(deps, chatKey, session.id)
      await sendText(event.thread, `Created session ${session.title || session.id}\n${session.id}`)
      return
    }

    if (event.actionId === "abort_session") {
      const active = activePrompts.get(chatKey)
      if (active?.state === "starting") {
        await sendText(event.thread, "The request is still starting. Try abort again in a moment.")
        return
      }
      if (active?.state === "running" && active.server && active.sessionId) {
        const aborted = await abortSession(active.server, active.sessionId)
        if (aborted) {
          activePrompts.delete(chatKey)
        }
        await sendText(event.thread, aborted ? `Aborted session ${active.sessionId}` : `No running operation to abort for ${active.sessionId}`)
        return
      }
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
      if (activePrompts.has(chatKey)) {
        await sendText(event.thread, "Cannot switch servers while a request is running. Use /status to check progress or /abort to stop it first.")
        return
      }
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
      if (activePrompts.has(chatKey)) {
        await sendText(event.thread, "Cannot switch sessions while a request is running. Use /status to check progress or /abort to stop it first.")
        return
      }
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
