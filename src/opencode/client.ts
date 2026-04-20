import {
  createOpencodeClient,
  type AssistantMessage,
  type Message,
  type OpencodeClient,
  type Part,
  type Session,
  type SessionStatus,
} from "@opencode-ai/sdk"

import { type ServerConfig } from "../config/schema.js"

export type ServerHealth = {
  healthy: boolean
  version?: string
  error?: string
}

export type ServerStatus = {
  health: ServerHealth
  directory?: string
}

function trimBaseUrl(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl
}

function buildAuthHeader(server: ServerConfig): string | undefined {
  if (!server.passwordEnv) return undefined
  const password = process.env[server.passwordEnv]
  if (!password) {
    throw new Error(`Environment variable ${server.passwordEnv} is not set`)
  }

  return `Basic ${Buffer.from(`${server.username}:${password}`).toString("base64")}`
}

export function createServerClient(server: ServerConfig): OpencodeClient {
  const authHeader = buildAuthHeader(server)

  return createOpencodeClient({
    baseUrl: trimBaseUrl(server.baseUrl),
    fetch: (request) => {
      const headers = new Headers(request.headers)
      if (authHeader) {
        headers.set("Authorization", authHeader)
      }

      return fetch(new Request(request, { headers }))
    },
  })
}

export async function checkServerHealth(server: ServerConfig): Promise<ServerHealth> {
  try {
    const authHeader = buildAuthHeader(server)
    const response = await fetch(`${trimBaseUrl(server.baseUrl)}/global/health`, {
      headers: authHeader ? { Authorization: authHeader } : undefined,
    })

    if (!response.ok) {
      return {
        healthy: false,
        error: `HTTP ${response.status}`,
      }
    }

    return (await response.json()) as ServerHealth
  } catch (error) {
    return {
      healthy: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export async function getServerStatus(server: ServerConfig): Promise<ServerStatus> {
  const health = await checkServerHealth(server)
  if (!health.healthy) return { health }

  try {
    const client = createServerClient(server)
    const pathResult = await client.path.get()
    return {
      health,
      directory: pathResult.data?.directory,
    }
  } catch (error) {
    return {
      health: {
        healthy: false,
        version: health.version,
        error: error instanceof Error ? error.message : String(error),
      },
    }
  }
}

export async function listSessions(server: ServerConfig): Promise<Session[]> {
  const client = createServerClient(server)
  const result = await client.session.list()
  return [...(result.data ?? [])].sort((a, b) => b.time.updated - a.time.updated)
}

export async function getSession(server: ServerConfig, sessionId: string): Promise<Session | undefined> {
  const client = createServerClient(server)
  const result = await client.session.get({ path: { id: sessionId } })
  return result.data
}

export async function createSession(server: ServerConfig, title?: string): Promise<Session> {
  const client = createServerClient(server)
  const result = await client.session.create({ body: title ? { title } : {} })
  if (!result.data) throw new Error("Failed to create session")
  return result.data
}

export async function abortSession(server: ServerConfig, sessionId: string): Promise<boolean> {
  const client = createServerClient(server)
  const result = await client.session.abort({ path: { id: sessionId } })
  return Boolean(result.data)
}

export type PromptResult = {
  sessionId: string
  outputText: string
  errorText?: string
  messageId?: string
}

export type SessionMessageRecord = {
  info: Message
  parts: Part[]
}

export type SessionProgress = {
  status?: SessionStatus
  messageId?: string
  outputText: string
  errorText?: string
  completed: boolean
}

function extractPartsText(parts: Array<{ type: string; text?: string; tool?: string; state?: { status?: string; title?: string; output?: string; error?: string } }>): string {
  const lines: string[] = []

  for (const part of parts) {
    if ((part.type === "text" || part.type === "reasoning") && part.text) {
      lines.push(part.text)
      continue
    }

    if (part.type === "tool" && part.state?.status === "completed") {
      lines.push(`[tool] ${part.state.title ?? "completed"}`)
      continue
    }

    if (part.type === "tool" && part.state?.status === "running") {
      lines.push(`[tool running] ${part.state.title ?? part.tool}`)
      continue
    }

    if (part.type === "tool" && part.state?.status === "pending") {
      lines.push(`[tool pending] ${part.tool}`)
      continue
    }

    if (part.type === "tool" && part.state?.status === "error") {
      lines.push(`[tool error] ${part.state.error ?? "unknown error"}`)
    }
  }

  return lines.join("\n\n").trim()
}

function isAssistantMessage(message: Message): message is AssistantMessage {
  return message.role === "assistant"
}

function findLatestAssistantMessage(messages: SessionMessageRecord[], previousMessageId?: string): SessionMessageRecord | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (!message || !isAssistantMessage(message.info)) continue
    if (previousMessageId && message.info.id === previousMessageId) return undefined
    return message
  }

  return undefined
}

export async function getSessionStatus(server: ServerConfig, sessionId: string): Promise<SessionStatus | undefined> {
  const client = createServerClient(server)
  const result = await client.session.status()
  return result.data?.[sessionId]
}

export async function listSessionMessages(server: ServerConfig, sessionId: string): Promise<SessionMessageRecord[]> {
  const client = createServerClient(server)
  const result = await client.session.messages({ path: { id: sessionId } })
  return (result.data ?? []) as SessionMessageRecord[]
}

export async function getLatestAssistantMessage(server: ServerConfig, sessionId: string, previousMessageId?: string): Promise<SessionMessageRecord | undefined> {
  const messages = await listSessionMessages(server, sessionId)
  return findLatestAssistantMessage(messages, previousMessageId)
}

export async function getSessionProgress(server: ServerConfig, sessionId: string, previousMessageId?: string): Promise<SessionProgress> {
  const [status, assistantMessage] = await Promise.all([
    getSessionStatus(server, sessionId),
    getLatestAssistantMessage(server, sessionId, previousMessageId),
  ])

  const outputText = assistantMessage ? extractPartsText(assistantMessage.parts as Array<{ type: string; text?: string; tool?: string; state?: { status?: string; title?: string; output?: string; error?: string } }>) : ""
  const info = assistantMessage?.info
  const error = info && "error" in info ? info.error : undefined
  const errorText = error ? `${error.name ?? "Error"}: ${error.data?.message ?? "unknown error"}` : undefined

  return {
    status,
    messageId: assistantMessage?.info.id,
    outputText,
    errorText,
    completed: Boolean(info && isAssistantMessage(info) && info.time.completed),
  }
}

export async function promptSessionAsync(server: ServerConfig, sessionId: string, text: string): Promise<void> {
  const client = createServerClient(server)
  await client.session.promptAsync({
    path: { id: sessionId },
    body: {
      parts: [{ type: "text", text }],
    },
  })
}

export async function promptSession(server: ServerConfig, sessionId: string, text: string): Promise<PromptResult> {
  const client = createServerClient(server)
  const result = await client.session.prompt({
    path: { id: sessionId },
    body: {
      parts: [{ type: "text", text }],
    },
  })

  const data = result.data
  if (!data) {
    throw new Error("OpenCode returned no response")
  }

  const outputText = extractPartsText(data.parts as Array<{ type: string; text?: string; tool?: string; state?: { status?: string; title?: string; output?: string; error?: string } }>)
  const info = data.info as { id?: string; error?: { name?: string; data?: { message?: string } } }
  const errorText = info.error ? `${info.error.name ?? "Error"}: ${info.error.data?.message ?? "unknown error"}` : undefined

  return {
    sessionId,
    outputText,
    errorText,
    messageId: info.id,
  }
}
