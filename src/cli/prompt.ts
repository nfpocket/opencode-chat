import { createInterface } from "node:readline/promises"
import { stdin as input, stdout as output } from "node:process"

async function ask(label: string): Promise<string> {
  const rl = createInterface({ input, output })
  try {
    return (await rl.question(label)).trim()
  } finally {
    rl.close()
  }
}

export async function prompt(label: string, defaultValue?: string): Promise<string> {
  const suffix = defaultValue ? ` [${defaultValue}]` : ""
  const answer = await ask(`${label}${suffix}: `)
  return answer || defaultValue || ""
}

export async function promptOptional(label: string, defaultValue?: string): Promise<string | undefined> {
  const answer = await prompt(label, defaultValue)
  return answer || undefined
}

export async function promptYesNo(label: string, defaultValue: boolean): Promise<boolean> {
  const suffix = defaultValue ? " [Y/n]" : " [y/N]"
  const answer = (await ask(`${label}${suffix}: `)).toLowerCase()
  if (!answer) return defaultValue
  return answer === "y" || answer === "yes"
}
