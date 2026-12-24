import { describe, expect, it } from "vite-plus/test";

import { makeCapyApi } from "../src/capyApi.ts";
import { parseConfig } from "../src/config.ts";
import { CapyFreeModelError, CapySession, ModelCache, type TurnEmitter } from "../src/session.ts";

const encoder = new TextEncoder();

const threadResponse = (lastModelId: string): Response =>
  new Response(JSON.stringify({ id: "jam_1", status: "working", lastModelId }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const event = (name: string, data: unknown): string =>
  `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

const streamResponse = (frames: ReadonlyArray<string>): Response =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) controller.enqueue(encoder.encode(frame));
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );

interface FakeServerOptions {
  readonly lastModelId?: string;
  readonly frames: ReadonlyArray<string>;
}

const fakeServer = (options: FakeServerOptions) => {
  const calls: Array<string> = [];
  let threadCreated = false;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = `${init?.method ?? "GET"} ${url.pathname.replace("/api/v1", "")}`;
    calls.push(path);
    if (path === "POST /threads")
      return threadResponse(options.lastModelId ?? "particle/particle-1");
    if (path === "GET /threads/jam_1/stream") {
      threadCreated = true;
      return streamResponse(options.frames);
    }
    if (path === "POST /threads/jam_1/message") {
      return new Response(JSON.stringify({ id: "msg_1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (path === "POST /threads/jam_1/interrupt") {
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error(`Unexpected ${path} (created=${String(threadCreated)})`);
  }) as typeof fetch;
  return { calls, fetch: fetchImpl };
};

const sessionFor = (fetchImpl: typeof fetch, threadId?: string) => {
  const config = parseConfig({ CAPY_API_KEY: "capy_test", CAPY_DEVICE_ID: "device_123" });
  const api = makeCapyApi({
    apiKey: config.apiKey,
    baseUrl: config.apiBaseUrl,
    requestTimeoutMs: 5_000,
    fetch: fetchImpl,
  });
  return new CapySession({
    id: "session_1",
    cwd: "/repo",
    api,
    config,
    models: new ModelCache(api),
    threadId,
  });
};

const collector = () => {
  const events: Array<string> = [];
  const emitter: TurnEmitter = {
    chunk: async (text) => {
      events.push(`chunk:${text}`);
    },
    toolCallStarted: async (toolCallId, name, text) => {
      events.push(`tool-start:${toolCallId}:${name}:${text}`);
    },
    toolCallUpdated: async (toolCallId, text) => {
      events.push(`tool-update:${toolCallId}:${text}`);
    },
    toolCallFinished: async (toolCallId) => {
      events.push(`tool-finish:${toolCallId}`);
    },
  };
  return { events, emitter };
};

describe("CapySession", () => {
  it("creates a thread, forwards deltas, and ends the turn", async () => {
    const server = fakeServer({
      frames: [
        event("turn", { phase: "start" }),
        event("assistant", { callId: "a1", text: "Hel" }),
        event("assistant", { callId: "a1", text: "Hello" }),
        event("turn", { phase: "end", outcome: "settled" }),
      ],
    });
    const { events, emitter } = collector();

    const result = await sessionFor(server.fetch).runTurn("hi", emitter);

    expect(result).toEqual({ threadId: "jam_1", stopReason: "end_turn" });
    expect(events).toEqual(["chunk:Hel", "chunk:lo"]);
    expect(server.calls).toEqual(["POST /threads", "GET /threads/jam_1/stream"]);
  });

  it("does not duplicate cumulative assistant frames", async () => {
    const server = fakeServer({
      frames: [
        event("turn", { phase: "start" }),
        event("assistant", { callId: "a1", text: "Hello" }),
        event("assistant", { callId: "a1", text: "Hello world" }),
        event("status", { status: "idle" }),
      ],
    });
    const { events, emitter } = collector();

    const result = await sessionFor(server.fetch).runTurn("hi", emitter);

    expect(result.stopReason).toBe("end_turn");
    expect(events).toEqual(["chunk:Hello", "chunk: world"]);
  });

  it("marks a tool call started and finished", async () => {
    const server = fakeServer({
      frames: [
        event("turn", { phase: "start" }),
        event("tool_call", { callId: "t1", name: "bash", text: "ls" }),
        event("tool_call", { callId: "t1", name: "bash", text: "ls -la" }),
        event("turn", { phase: "end", outcome: "settled" }),
      ],
    });
    const { events, emitter } = collector();

    await sessionFor(server.fetch).runTurn("hi", emitter);

    expect(events).toEqual(["tool-start:t1:bash:ls", "tool-update:t1: -la", "tool-finish:t1"]);
  });

  it("stops the thread when Capy starts a different model", async () => {
    const server = fakeServer({
      lastModelId: "deepseek/deepseek-v4.1-flash-1017",
      frames: [],
    });
    const { emitter } = collector();

    await expect(sessionFor(server.fetch).runTurn("hi", emitter)).rejects.toBeInstanceOf(
      CapyFreeModelError,
    );
    expect(server.calls).toEqual(["POST /threads", "POST /threads/jam_1/interrupt"]);
  });

  it("sends the follow-up before reading the stream on an existing thread", async () => {
    const server = fakeServer({
      frames: [
        event("turn", { phase: "start" }),
        event("assistant", { callId: "a2", text: "again" }),
        event("turn", { phase: "end", outcome: "settled" }),
      ],
    });
    const { events, emitter } = collector();

    const result = await sessionFor(server.fetch, "jam_1").runTurn("more", emitter);

    expect(result.stopReason).toBe("end_turn");
    expect(events).toEqual(["chunk:again"]);
    expect(server.calls).toEqual(["GET /threads/jam_1/stream", "POST /threads/jam_1/message"]);
  });

  it("refuses a paid model before any request", async () => {
    const server = fakeServer({ frames: [] });
    const session = sessionFor(server.fetch);

    expect(() => session.setModel("openai/gpt-6-astra")).toThrow(CapyFreeModelError);
    expect(server.calls).toEqual([]);
  });
});
