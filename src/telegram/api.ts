export async function verifyTelegramToken(botToken: string): Promise<
  | { ok: true; userName?: string }
  | { ok: false; error: string }
> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/getMe`)
    const body = (await response.json()) as { ok: boolean; result?: { username?: string }; description?: string }
    if (!response.ok || !body.ok) {
      return { ok: false, error: body.description ?? `HTTP ${response.status}` }
    }

    return { ok: true, userName: body.result?.username }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
