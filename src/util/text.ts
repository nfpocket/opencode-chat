export function chunkText(input: string, maxLength = 3500): string[] {
  if (input.length <= maxLength) return [input]

  const chunks: string[] = []
  let remaining = input

  while (remaining.length > maxLength) {
    let splitAt = remaining.lastIndexOf("\n\n", maxLength)
    if (splitAt < maxLength / 2) splitAt = remaining.lastIndexOf("\n", maxLength)
    if (splitAt < maxLength / 2) splitAt = maxLength

    chunks.push(remaining.slice(0, splitAt).trim())
    remaining = remaining.slice(splitAt).trim()
  }

  if (remaining) chunks.push(remaining)
  return chunks
}

export function truncate(input: string, maxLength: number): string {
  if (input.length <= maxLength) return input
  return `${input.slice(0, Math.max(0, maxLength - 3))}...`
}

export function escapeTelegramMarkdown(input: string): string {
  return input.replace(/([_\*\[\]()~`>#+\-=|{}.!\\])/g, "\\$1")
}
