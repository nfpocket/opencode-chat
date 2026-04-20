import os from "node:os"
import path from "node:path"

export const APP_DIR_NAME = "opencode-telegram-bot"

export function getAppDir(): string {
  return path.join(os.homedir(), ".config", APP_DIR_NAME)
}

export function getConfigPath(): string {
  return path.join(getAppDir(), "config.json")
}

export function getRuntimeStatePath(): string {
  return path.join(getAppDir(), "runtime-state.json")
}
