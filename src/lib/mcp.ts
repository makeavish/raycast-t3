// Plain-fetch MCP client for a T3 Code environment's `/mcp` endpoint. No Raycast imports,
// so `scripts/smoke.ts` can drive it from Node.

const PROTOCOL_VERSION = "2025-06-18";

/** The server has no such tool for this sign-in, e.g. one behind a Labs setting that is off. */
export const isToolMissing = (error: unknown) =>
  error instanceof McpError && error.code === "-32602" && /^Tool '.*' not found$/.test(error.message);

export class McpError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;
  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Envelope = {
  jsonrpc?: string;
  id?: string | number;
  method?: string;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

type CallToolResult = {
  content?: ReadonlyArray<{ type: string; text?: string }>;
  structuredContent?: unknown;
  isError?: boolean;
};

async function* payloadsOf(response: Response): AsyncGenerator<Envelope> {
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("text/event-stream")) {
    const text = await response.text();
    if (text.trim() === "") return;
    const parsed = JSON.parse(text) as Envelope | Envelope[];
    yield* Array.isArray(parsed) ? parsed : [parsed];
    return;
  }
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    let boundary: number;
    while ((boundary = buffer.search(/\r?\n\r?\n/)) !== -1) {
      const event = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary).replace(/^\r?\n\r?\n/, "");
      const data = event
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (data !== "") yield JSON.parse(data) as Envelope;
    }
    if (done) return;
  }
}

export class McpSession {
  #sessionId: string | undefined;
  #protocolVersion: string | undefined;
  #nextId = 0;
  #ready: Promise<void> | undefined;

  readonly endpoint: string;
  readonly accessToken: string;

  constructor(endpoint: string, accessToken: string) {
    this.endpoint = endpoint;
    this.accessToken = accessToken;
  }

  #headers(): Record<string, string> {
    return {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      authorization: `Bearer ${this.accessToken}`,
      ...(this.#sessionId ? { "mcp-session-id": this.#sessionId } : {}),
      ...(this.#protocolVersion ? { "mcp-protocol-version": this.#protocolVersion } : {}),
    };
  }

  async #send(message: Envelope): Promise<Envelope[]> {
    const response = await fetch(this.endpoint, {
      method: "POST",
      headers: this.#headers(),
      body: JSON.stringify(message),
      // A redirect could carry the token or request to another origin.
      redirect: "error",
    });
    this.#sessionId = response.headers.get("mcp-session-id") ?? this.#sessionId;
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new McpError(
        response.status === 401
          ? "T3 Code rejected the sign-in. Sign in again."
          : `T3 Code answered HTTP ${response.status}${body ? `: ${body.slice(0, 300)}` : ""}`,
        response.status,
      );
    }
    const replies: Envelope[] = [];
    for await (const payload of payloadsOf(response)) {
      if (payload.id !== undefined && typeof payload.method === "string") {
        // Server-to-client requests (ping, elicitation): answer so the call can finish.
        await this.#send(
          payload.method === "ping"
            ? { jsonrpc: "2.0", id: payload.id, result: {} }
            : { jsonrpc: "2.0", id: payload.id, error: { code: -32601, message: "Not supported" } },
        );
        continue;
      }
      replies.push(payload);
    }
    return replies;
  }

  async #request(method: string, params: unknown): Promise<unknown> {
    const id = `threadshuttle-${this.#nextId++}`;
    const replies = await this.#send({ jsonrpc: "2.0", id, method, params } as Envelope);
    const reply = replies.find((entry) => entry.id === id);
    if (!reply) throw new McpError(`T3 Code sent no reply to ${method}.`);
    if (reply.error) throw new McpError(reply.error.message, undefined, String(reply.error.code));
    if (reply.result === undefined) throw new McpError(`T3 Code sent an empty reply to ${method}.`);
    return reply.result;
  }

  #initialize(): Promise<void> {
    this.#ready ??= (async () => {
      const result = (await this.#request("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "Threadshuttle", version: "1.0.0" },
      })) as { protocolVersion?: string };
      this.#protocolVersion = result.protocolVersion ?? PROTOCOL_VERSION;
      await this.#send({ jsonrpc: "2.0", method: "notifications/initialized" });
    })().catch((error: unknown) => {
      this.#ready = undefined;
      throw error;
    });
    return this.#ready;
  }

  async listTools(): Promise<ReadonlyArray<{ name: string; description?: string; inputSchema?: unknown }>> {
    await this.#initialize();
    const result = (await this.#request("tools/list", {})) as {
      tools: ReadonlyArray<{ name: string; description?: string; inputSchema?: unknown }>;
    };
    return result.tools;
  }

  /** Calls a tool and returns its structured result, throwing the tool's own message on failure. */
  async call<T = unknown>(tool: string, args: Record<string, unknown> = {}): Promise<T> {
    let result: CallToolResult;
    for (let attempt = 0; ; attempt++) {
      await this.#initialize();
      const sentSession = this.#sessionId;
      try {
        result = (await this.#request("tools/call", {
          name: tool,
          arguments: stripUndefined(args),
        })) as CallToolResult;
        break;
      } catch (error) {
        // A restarted server forgets MCP sessions and answers 404; the call never ran, so start over once.
        if (attempt > 0 || !(error instanceof McpError) || error.status !== 404) throw error;
        // Concurrent calls share one reset: only the first to fail drops the session; all await the new one.
        if (this.#sessionId === sentSession) {
          this.#sessionId = undefined;
          this.#ready = undefined;
        }
      }
    }
    const text = result.content
      ?.map((part) => part.text ?? "")
      .join("\n")
      .trim();
    if (result.isError) {
      const failure = (result.structuredContent ?? parseJson(text)) as
        { message?: unknown; code?: unknown } | undefined;
      throw new McpError(
        typeof failure?.message === "string" ? failure.message : text || `${tool} failed.`,
        undefined,
        typeof failure?.code === "string" ? failure.code : undefined,
      );
    }
    if (result.structuredContent !== undefined) return result.structuredContent as T;
    if (text) {
      try {
        return JSON.parse(text) as T;
      } catch {
        return text as T;
      }
    }
    return undefined as T;
  }

  async close(): Promise<void> {
    if (!this.#sessionId) return;
    await fetch(this.endpoint, { method: "DELETE", headers: this.#headers(), redirect: "error" }).catch(
      () => undefined,
    );
    this.#sessionId = undefined;
    this.#ready = undefined;
  }
}

function parseJson(text: string | undefined): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function stripUndefined(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined));
}

function isLoopbackAddress(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]" || hostname === "::1";
}

/**
 * Normalizes and validates a pasted address (`host:port`, `https://host/`, `https://host/mcp`).
 * Requires `https://`, except `http://` on loopback (`localhost`, `127.0.0.1`, `[::1]`).
 */
export function serverOrigin(address: string): string {
  const trimmed = address.trim().replace(/\/+$/, "");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `${/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/i.test(trimmed) ? "http" : "https"}://${trimmed}`;
  const url = new URL(withScheme);
  const allowed = url.protocol === "https:" || (url.protocol === "http:" && isLoopbackAddress(url.hostname));
  if (!allowed) {
    throw new Error("T3 Code addresses must use https:// (plain http:// is allowed only for localhost/loopback).");
  }
  return url.origin;
}
