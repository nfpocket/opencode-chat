import { createBot } from "./bot/index.js"

const { bot, telegram } = await createBot()
await bot.initialize()

console.log(`Telegram bot running in ${telegram.runtimeMode} mode`)
