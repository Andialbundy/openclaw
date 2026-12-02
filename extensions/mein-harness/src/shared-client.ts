// Globaler Client/Connection Pool für den Harness
let sharedClient: unknown = null;

export async function getSharedMeinClient(): Promise<unknown> {
  if (!sharedClient) {
    // TODO: Initialisiere deinen Client (HTTP, WebSocket, SDK, etc.)
    sharedClient = { /* client instance */ };
  }
  return sharedClient;
}

export async function clearSharedMeinClient(): Promise<void> {
  if (sharedClient) {
    // TODO: Cleanup (close connections, clear intervals, etc.)
    // await sharedClient.close();
    sharedClient = null;
  }
}