import { truncate } from "../util/text.js"

export type ParsedCommand = {
  name: string
  args: string
}

export function parseCommand(text: string): ParsedCommand | undefined {
  const trimmed = text.trim()
  if (!trimmed.startsWith("/")) return undefined

  const firstSpace = trimmed.indexOf(" ")
  const rawCommand = firstSpace === -1 ? trimmed.slice(1) : trimmed.slice(1, firstSpace)
  const name = rawCommand.split("@")[0]?.toLowerCase()
  const args = firstSpace === -1 ? "" : trimmed.slice(firstSpace + 1).trim()

  if (!name) return undefined
  return { name, args }
}

export function sessionTitleFromPrompt(prompt: string): string {
  return truncate(prompt.replace(/\s+/g, " ").trim(), 60) || "Telegram session"
}
