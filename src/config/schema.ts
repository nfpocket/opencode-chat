import { z } from "zod"

export const serverConfigSchema = z.object({
  name: z.string().min(1),
  baseUrl: z.string().url(),
  username: z.string().min(1).default("opencode"),
  passwordEnv: z.string().min(1).optional(),
})

export const botConfigSchema = z.object({
  telegram: z.object({
    botToken: z.string().min(1),
    allowedUserId: z.union([z.string().min(1), z.number().int()]).transform(String),
  }),
  defaultServer: z.string().min(1).optional(),
  servers: z.array(serverConfigSchema).default([]),
})

export const chatSelectionSchema = z.object({
  serverName: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  sessionMenu: z.array(z.string().min(1)).max(12).default([]),
})

export const runtimeStateSchema = z.object({
  chats: z.record(z.string(), chatSelectionSchema).default({}),
})

export type ServerConfig = z.infer<typeof serverConfigSchema>
export type BotConfig = z.infer<typeof botConfigSchema>
export type ChatSelection = z.infer<typeof chatSelectionSchema>
export type RuntimeState = z.infer<typeof runtimeStateSchema>
