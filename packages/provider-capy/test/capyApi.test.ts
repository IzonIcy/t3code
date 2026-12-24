import { describe, expect, it } from "vite-plus/test";

import { CapyApiError, makeCapyApi } from "../src/capyApi.ts";

interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const sseResponse = (chunks: ReadonlyArray<string>): Response => {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
};

const recorder = (responses: ReadonlyArray<Response>) => {
  const requests: Array<RecordedRequest> = [];
  let index = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const response = responses[index];
    index += 1;
    if (response === undefined) throw new Error("Unexpected request");
    return response;
  }) as typeof fetch;
  return { requests, fetch: fetchImpl };
};

const apiFor = (fetchImpl: typeof fetch) =>
  makeCapyApi({
    apiKey: "capy_test",
    baseUrl: "https://api.capy.ai/api/v1",
    requestTimeoutMs: 5_000,
    fetch: fetchImpl,
  });

describe("CapyApi", () => {
  it("sends the device workspace with a free model when creating a thread", async () => {
    const { requests, fetch } = recorder([
      jsonResponse({ id: "jam_1", status: "working", lastModelId: "particle/particle-1" }),
    ]);

    const thread = await apiFor(fetch).createThread({
      requestId: "req_1",
      message: "hello",
      model: { modelId: "particle/particle-1", reasoningMode: "high" },
      deviceId: "device_123",
      workspace: { kind: "linked", root: "/repo" },
      projectId: undefined,
    });

    expect(thread).toEqual({ id: "jam_1", status: "working", lastModelId: "particle/particle-1" });
    expect(requests[0]?.url).toBe("https://api.capy.ai/api/v1/threads");
    expect(requests[0]?.body).toEqual({
      requestId: "req_1",
      message: "hello",
      model: { modelId: "particle/particle-1", reasoningMode: "high" },
      device: { deviceId: "device_123", workspace: { kind: "linked", root: "/repo" } },
    });
  });

  it("maps a 401 to an unauthorized error", async () => {
    const { fetch } = recorder([jsonResponse({ _tag: "capy/Unauthorized" }, 401)]);

    const error = await apiFor(fetch)
      .listModels()
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CapyApiError);
    expect((error as CapyApiError).status).toBe(401);
    expect((error as CapyApiError).tag).toBe("capy/Unauthorized");
  });

  it("reads the retry hint from a 429 body", async () => {
    const { fetch } = recorder([
      jsonResponse({ _tag: "capy/RateLimited", retryAfterSeconds: 12 }, 429),
    ]);

    const error = await apiFor(fetch)
      .listModels()
      .catch((caught: unknown) => caught);

    expect((error as CapyApiError).retryAfterSeconds).toBe(12);
  });

  it("skips entries that are not models", async () => {
    const { fetch } = recorder([
      jsonResponse({ items: [{ id: "particle/particle-1", name: "Particle-1" }, { id: 7 }] }),
    ]);

    const models = await apiFor(fetch).listModels();

    expect(models).toEqual([
      { id: "particle/particle-1", name: "Particle-1", billing: "unknown", route: "unknown" },
    ]);
  });

  it("streams parsed SSE events", async () => {
    const { fetch } = recorder([
      sseResponse(['event: turn\ndata: {"phase":"start"}\n\n', "event: heartbeat\ndata: 1\n\n"]),
    ]);
    const controller = new AbortController();
    const stream = await apiFor(fetch).openThreadStream("jam_1", controller.signal);

    const events: Array<string> = [];
    for await (const event of stream.events) events.push(`${event.event}:${event.data}`);

    expect(events).toEqual(['turn:{"phase":"start"}', "heartbeat:1"]);
  });
});
