import { createOpencodeClient, type OpencodeClient, type Session } from "@opencode-ai/sdk"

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

function extractPartsText(parts: Array<{ type: string; text?: string; state?: { status?: string; title?: string; output?: string; error?: string } }>): string {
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

    if (part.type === "tool" && part.state?.status === "error") {
      lines.push(`[tool error] ${part.state.error ?? "unknown error"}`)
    }
  }

  return lines.join("\n\n").trim()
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

  const outputText = extractPartsText(data.parts as Array<{ type: string; text?: string; state?: { status?: string; title?: string; output?: string; error?: string } }>)
  const info = data.info as { id?: string; error?: { name?: string; data?: { message?: string } } }
  const errorText = info.error ? `${info.error.name ?? "Error"}: ${info.error.data?.message ?? "unknown error"}` : undefined

  return {
    sessionId,
    outputText,
    errorText,
    messageId: info.id,
  }
}
