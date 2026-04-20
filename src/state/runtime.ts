import { type ChatSelection, type RuntimeState } from "../config/schema.js"
import { loadRuntimeState, saveRuntimeState } from "../config/store.js"

export class RuntimeStateStore {
  private statePromise: Promise<RuntimeState>
  private writeQueue: Promise<void>

  constructor() {
    this.statePromise = loadRuntimeState()
    this.writeQueue = Promise.resolve()
  }

  private async getState(): Promise<RuntimeState> {
    return this.statePromise
  }

  async getChat(chatKey: string): Promise<ChatSelection> {
    const state = await this.getState()
    return state.chats[chatKey] ?? { sessionMenu: [] }
  }

  async updateChat(chatKey: string, updater: (current: ChatSelection) => ChatSelection): Promise<ChatSelection> {
    let nextChat: ChatSelection = { sessionMenu: [] }

    this.writeQueue = this.writeQueue.then(async () => {
      const state = await this.getState()
      const current = state.chats[chatKey] ?? { sessionMenu: [] }
      nextChat = updater(current)
      state.chats[chatKey] = nextChat
      await saveRuntimeState(state)
      this.statePromise = Promise.resolve(state)
    })

    await this.writeQueue
    return nextChat
  }

  async clearSession(chatKey: string): Promise<void> {
    await this.updateChat(chatKey, (current) => ({
      ...current,
      sessionId: undefined,
      sessionMenu: [],
    }))
  }
}
