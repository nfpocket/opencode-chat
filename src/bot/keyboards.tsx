/** @jsxImportSource chat */

import { Actions, Button, Card, CardText, Field, Fields } from "chat"
import type { Session } from "@opencode-ai/sdk"

import type { ServerConfig } from "../config/schema.js"
import type { ServerStatus } from "../opencode/client.js"
import { truncate } from "../util/text.js"

export function currentContextCard(input: {
  server?: ServerConfig
  status?: ServerStatus
  session?: Session
}) {
  return (
    <Card title="OpenCode Telegram">
      <CardText>Current server and session context.</CardText>
      <Fields>
        <Field label="Server" value={input.server?.name ?? "Not selected"} />
        <Field label="Health" value={input.status?.health.healthy ? "healthy" : input.status?.health.error ?? "unknown"} />
        <Field label="Repo" value={input.status?.directory ?? "unknown"} />
        <Field label="Session" value={input.session ? truncate(input.session.title || input.session.id, 40) : "None"} />
      </Fields>
      <Actions>
        <Button id="show_servers">Servers</Button>
        <Button id="show_sessions">Sessions</Button>
        <Button id="new_session" style="primary">New Session</Button>
        <Button id="refresh_context">Refresh</Button>
        <Button id="abort_session" style="danger">Abort</Button>
      </Actions>
    </Card>
  )
}

export function serversCard(servers: ServerConfig[], currentName?: string) {
  return (
    <Card title="Registered Servers">
      <CardText>Select the repo/server to use.</CardText>
      <Fields>
        {servers.map((server) => (
          <Field key={server.name} label={server.name} value={server.name === currentName ? `${server.baseUrl} (current)` : server.baseUrl} />
        ))}
      </Fields>
      <Actions>
        {servers.map((server, index) => (
          <Button key={server.name} id="pick_server" value={String(index)} style={server.name === currentName ? "primary" : undefined}>
            {truncate(server.name, 20)}
          </Button>
        ))}
      </Actions>
    </Card>
  )
}

export function sessionsCard(sessions: Session[], currentSessionId?: string) {
  return (
    <Card title="Recent Sessions">
      <CardText>Pick a session or create a new one.</CardText>
      <Fields>
        {sessions.map((session, index) => (
          <Field
            key={session.id}
            label={`${index + 1}. ${truncate(session.title || "Untitled", 32)}`}
            value={session.id === currentSessionId ? `${session.id} (current)` : session.id}
          />
        ))}
      </Fields>
      <Actions>
        {sessions.map((session, index) => (
          <Button key={session.id} id="pick_session" value={String(index)} style={session.id === currentSessionId ? "primary" : undefined}>
            {String(index + 1)}
          </Button>
        ))}
        <Button id="new_session" style="primary">New</Button>
      </Actions>
    </Card>
  )
}
