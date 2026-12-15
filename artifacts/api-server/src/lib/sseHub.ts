import type { Response } from "express";

type EventName = "new_report" | "report_status_changed" | "new_admin_comment";
type Client = { response: Response; userId: string; isAdmin: boolean };

const clients = new Set<Client>();

function write(client: Client, event: EventName, payload: unknown): void {
  if (client.response.writableEnded) {
    clients.delete(client);
    return;
  }
  client.response.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

export function subscribeToReportEvents(
  response: Response,
  userId: string,
  isAdmin: boolean,
): () => void {
  const client: Client = { response, userId, isAdmin };
  clients.add(client);
  response.write(`event: connected\ndata: ${JSON.stringify({ userId })}\n\n`);
  return () => clients.delete(client);
}

export function publishToUser(
  userId: string,
  event: EventName,
  payload: unknown,
): void {
  for (const client of clients) {
    if (client.isAdmin || client.userId === userId) {
      write(client, event, payload);
    }
  }
}

export function publishToAdmins(event: EventName, payload: unknown): void {
  for (const client of clients) {
    if (client.isAdmin) write(client, event, payload);
  }
}
