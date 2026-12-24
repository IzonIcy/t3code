// @effect-diagnostics nodeBuiltinImport:off - Drives the real capy-acp subprocess against a local mock server.
import * as NodeChildProcess from "node:child_process";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeURL from "node:url";

import { afterEach, describe, expect, it } from "vite-plus/test";

const mainPath = NodeURL.fileURLToPath(new URL("../src/main.ts", import.meta.url));
const sse = (frames: ReadonlyArray<string>): string => frames.join("");

interface MockCapy {
  readonly url: string;
  readonly requests: Array<{ path: string; body: unknown }>;
  readonly close: () => Promise<void>;
}

const startMockCapy = async (options: {
  readonly models: ReadonlyArray<string>;
  readonly lastModelId?: string;
}): Promise<MockCapy> => {
  const requests: Array<{ path: string; body: unknown }> = [];
  const server = NodeHttp.createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body: unknown = raw.length === 0 ? undefined : JSON.parse(raw);
      requests.push({ path: `${request.method ?? "GET"} ${request.url ?? ""}`, body });

      if (request.url === "/api/v1/models") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            items: options.models.map((id) => ({
              id,
              name: id,
              billing: "Capy API",
              route: "capy",
              reasoningModes: ["none"],
              fast: false,
              pro: false,
              ultrafast: false,
            })),
          }),
        );
        return;
      }

      if (request.method === "POST" && request.url === "/api/v1/threads") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            id: "jam_1",
            status: "working",
            lastModelId: options.lastModelId ?? "particle/particle-1",
          }),
        );
        return;
      }

      if (request.method === "GET" && request.url === "/api/v1/threads/jam_1/stream") {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.end(
          sse([
            'event: turn\ndata: {"phase":"start"}\n\n',
            'event: assistant\ndata: {"callId":"a1","text":"pong"}\n\n',
            'event: turn\ndata: {"phase":"end","outcome":"settled"}\n\n',
          ]),
        );
        return;
      }

      if (request.method === "POST" && request.url === "/api/v1/threads/jam_1/interrupt") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end("{}");
        return;
      }

      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ _tag: "capy/NotFound" }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as NodeNet.AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/api/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error === undefined ? resolve() : reject(error))),
      ),
  };
};

interface RpcClient {
  readonly request: (method: string, params: unknown) => Promise<Record<string, unknown>>;
  readonly notifications: Array<{ method: string; params: Record<string, unknown> }>;
  readonly stop: () => void;
}

const startAgent = (env: Readonly<Record<string, string>>): RpcClient => {
  const child: NodeChildProcess.ChildProcessWithoutNullStreams = NodeChildProcess.spawn(
    process.execPath,
    [mainPath],
    {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const pending = new Map<number, (value: Record<string, unknown>) => void>();
  const notifications: Array<{ method: string; params: Record<string, unknown> }> = [];
  let buffer = "";
  let nextId = 1;

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    for (;;) {
      const newline = buffer.indexOf("\n");
      if (newline === -1) break;
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line.length === 0) continue;
      const message = JSON.parse(line) as Record<string, unknown>;
      if (typeof message["id"] === "number" && pending.has(message["id"])) {
        pending.get(message["id"])?.(message);
        pending.delete(message["id"]);
        continue;
      }
      if (typeof message["method"] === "string") {
        notifications.push({
          method: message["method"],
          params: (message["params"] ?? {}) as Record<string, unknown>,
        });
      }
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", () => undefined);

  return {
    request: (method, params) =>
      new Promise((resolve, reject) => {
        const id = nextId;
        nextId += 1;
        const timeout = AbortSignal.timeout(15_000);
        const onAbort = () => {
          pending.delete(id);
          reject(new Error(`Timed out waiting for ${method}`));
        };
        timeout.addEventListener("abort", onAbort, { once: true });
        pending.set(id, (message) => {
          timeout.removeEventListener("abort", onAbort);
          resolve(message);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      }),
    notifications,
    stop: () => child.kill("SIGKILL"),
  };
};

describe("capy-acp", () => {
  let mock: MockCapy | undefined;
  let agent: RpcClient | undefined;

  afterEach(async () => {
    agent?.stop();
    agent = undefined;
    await mock?.close();
    mock = undefined;
  });

  it("serves Particle-1 and streams a turn", async () => {
    mock = await startMockCapy({
      models: ["particle/particle-1", "openai/gpt-6-astra"],
    });
    agent = startAgent({
      CAPY_API_KEY: "capy_test",
      CAPY_DEVICE_ID: "device_123",
      CAPY_API_BASE_URL: mock.url,
    });

    const initialized = await agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "test-client", version: "1.0.0" },
      clientCapabilities: {},
    });
    expect(initialized["error"]).toBeUndefined();
    expect((initialized["result"] as Record<string, unknown>)["protocolVersion"]).toBe(2);

    const created = await agent.request("session/new", {
      sessionId: "sess_1",
      cwd: "/repo",
      mcpServers: [],
    });
    expect(created["error"]).toBeUndefined();
    const result = created["result"] as Record<string, unknown>;
    const sessionId = result["sessionId"] as string;
    expect(sessionId.length).toBeGreaterThan(0);
    const configOptions = result["configOptions"] as ReadonlyArray<Record<string, unknown>>;
    const modelOption = configOptions.find((option) => option["configId"] === "model");
    expect(modelOption?.["options"]).toEqual([
      { value: "particle/particle-1", name: "Particle-1" },
    ]);

    const prompted = await agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "ping" }],
    });
    expect(prompted["error"]).toBeUndefined();

    const chunks = agent.notifications
      .filter(
        (notification) =>
          notification.method === "session/update" &&
          (notification.params["update"] as Record<string, unknown>)["sessionUpdate"] ===
            "agent_message_chunk",
      )
      .map(
        (notification) =>
          (notification.params["update"] as Record<string, unknown>)["content"] as Record<
            string,
            unknown
          >,
      );
    expect(chunks.map((content) => content["text"])).toEqual(["pong"]);

    const threadRequest = mock.requests.find((request) => request.path === "POST /api/v1/threads");
    expect(threadRequest?.body).toMatchObject({
      model: { modelId: "particle/particle-1" },
      device: { deviceId: "device_123", workspace: { kind: "linked", root: "/repo" } },
    });
  });

  it("refuses a paid model before touching the network", async () => {
    mock = await startMockCapy({ models: ["particle/particle-1"] });
    agent = startAgent({
      CAPY_API_KEY: "capy_test",
      CAPY_DEVICE_ID: "device_123",
      CAPY_MODEL_ID: "openai/gpt-6-astra",
      CAPY_API_BASE_URL: mock.url,
    });

    const created = await agent.request("session/new", {
      sessionId: "sess_1",
      cwd: "/repo",
      mcpServers: [],
    });

    const error = created["error"] as Record<string, unknown>;
    expect(String(error["message"])).toContain("verified free");
    expect(mock.requests).toEqual([]);
  });

  it("surfaces a missing API key as an invalid configuration", async () => {
    mock = await startMockCapy({ models: ["particle/particle-1"] });
    agent = startAgent({
      CAPY_DEVICE_ID: "device_123",
      CAPY_API_BASE_URL: mock.url,
    });

    const created = await agent.request("session/new", {
      sessionId: "sess_1",
      cwd: "/repo",
      mcpServers: [],
    });

    const error = created["error"] as Record<string, unknown>;
    expect(String(error["message"])).toContain("CAPY_API_KEY");
  });
});
