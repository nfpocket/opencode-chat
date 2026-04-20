import type { Session } from "@opencode-ai/sdk"

import type { ServerConfig } from "../config/schema.js"
import type { ServerStatus } from "../opencode/client.js"
import { truncate } from "../util/text.js"

export function formatHelpText(): string {
  return [
    "Commands:",
    "/start - show current context",
    "/help - show this help",
    "/current - show current server and session",
    "/servers - choose a registered server",
    "/use <server> - switch server",
    "/sessions - list recent sessions",
    "/new [title] - create a new session",
    "/session <id> - switch to a session",
    "/abort - abort the active session",
    "/refresh - refresh current status",
    "/prompt <text> - prompt the active session",
    "",
    "Plain text messages prompt the active session. If no session is active, the bot creates one automatically.",
  ].join("\n")
}

export function formatCurrentText(input: {
  server?: ServerConfig
  status?: ServerStatus
  session?: Session
}): string {
  const lines = ["Current context"]

  if (!input.server) {
    lines.push("Server: not selected")
    return lines.join("\n")
  }

  lines.push(`Server: ${input.server.name}`)
  lines.push(`URL: ${input.server.baseUrl}`)

  if (input.status?.health.healthy) {
    lines.push(`Health: healthy${input.status.health.version ? ` (${input.status.health.version})` : ""}`)
    if (input.status.directory) {
      lines.push(`Repo: ${input.status.directory}`)
    }
  } else if (input.status?.health.error) {
    lines.push(`Health: ${input.status.health.error}`)
  }

  if (input.session) {
    lines.push(`Session: ${input.session.title || "Untitled"}`)
    lines.push(`Session ID: ${input.session.id}`)
    lines.push(`Updated: ${new Date(input.session.time.updated).toLocaleString()}`)
  } else {
    lines.push("Session: none selected")
  }

  return lines.join("\n")
}

export function formatSessionsText(sessions: Session[]): string {
  if (sessions.length === 0) {
    return "No sessions found for this server."
  }

  return [
    "Recent sessions:",
    ...sessions.map((session, index) => {
      const title = truncate(session.title || "Untitled", 60)
      return `${index + 1}. ${title}\n${session.id}`
    }),
  ].join("\n\n")
}

export function formatPromptReply(input: {
  server: ServerConfig
  sessionId: string
  outputText: string
  errorText?: string
}): string {
  const body = input.outputText.trim() || "OpenCode returned no text output."
  const lines = [body, "", `Server: ${input.server.name}`, `Session: ${input.sessionId}`]

  if (input.errorText) {
    lines.push(`Error: ${input.errorText}`)
  }

  return lines.join("\n")
}
