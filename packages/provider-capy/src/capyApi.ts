// @effect-diagnostics extendsNativeError:off
import { SseParser, type SseEvent } from "./sse.ts";
import type { CapyReasoningMode } from "./config.ts";

export interface CapyModelEntry {
  readonly id: string;
  readonly name: string;
  readonly billing: string;
  readonly route: string;
}

export interface CapyThread {
  readonly id: string;
  readonly status: string;
  readonly lastModelId: string | undefined;
}

export interface CapyDeviceWorkspace {
  readonly kind: "linked";
  readonly root: string;
}

export interface CapyModelSelection {
  readonly modelId: string;
  readonly reasoningMode: CapyReasoningMode | undefined;
}

export interface CreateCapyThreadRequest {
  readonly requestId: string;
  readonly message: string;
  readonly model: CapyModelSelection;
  readonly deviceId: string;
  readonly workspace: CapyDeviceWorkspace;
  readonly projectId: string | undefined;
}

export interface CapyThreadStream {
  readonly close: () => void;
  readonly events: AsyncIterable<SseEvent>;
}

export class CapyApiError extends Error {
  override readonly name = "CapyApiError";
  readonly status: number;
  readonly tag: string;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    message: string,
    options: {
      readonly status: number;
      readonly tag?: string;
      readonly retryAfterSeconds?: number | undefined;
    },
  ) {
    super(message);
    this.status = options.status;
    this.tag = options.tag ?? "capy/Unknown";
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export interface CapyApiOptions {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly requestTimeoutMs: number;
  readonly fetch: typeof fetch;
}

interface CapyApiDeps {
  readonly fetch: typeof fetch;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly requestTimeoutMs: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const readString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const readThread = (value: unknown): CapyThread => {
  if (!isRecord(value))
    throw new CapyApiError("Capy returned a thread that was not an object.", { status: 502 });
  const id = readString(value["id"]);
  const status = readString(value["status"]);
  if (id === undefined || status === undefined) {
    throw new CapyApiError("Capy returned a thread without an id or status.", { status: 502 });
  }
  return { id, status, lastModelId: readString(value["lastModelId"]) };
};

const readModels = (value: unknown): ReadonlyArray<CapyModelEntry> => {
  if (!isRecord(value) || !Array.isArray(value["items"])) {
    throw new CapyApiError("Capy returned a model list that was not an object with items.", {
      status: 502,
    });
  }
  const models: Array<CapyModelEntry> = [];
  for (const item of value["items"]) {
    if (!isRecord(item)) continue;
    const id = readString(item["id"]);
    const name = readString(item["name"]);
    if (id === undefined || name === undefined) continue;
    models.push({
      id,
      name,
      billing: readString(item["billing"]) ?? "unknown",
      route: readString(item["route"]) ?? "unknown",
    });
  }
  return models;
};

const errorFromResponse = async (response: Response): Promise<CapyApiError> => {
  let tag = "capy/Unknown";
  let message = `${response.status} ${response.statusText}`.trim();
  let retryAfterSeconds: number | undefined;

  try {
    const body: unknown = await response.json();
    if (isRecord(body)) {
      tag = readString(body["_tag"]) ?? tag;
      message = readString(body["message"]) ?? message;
      const retryAfter = body["retryAfterSeconds"];
      if (typeof retryAfter === "number") retryAfterSeconds = retryAfter;
    }
  } catch {
    // A non-JSON body keeps the status line as the message.
  }

  const headerRetryAfter = response.headers.get("retry-after");
  if (retryAfterSeconds === undefined && headerRetryAfter !== null) {
    const parsed = Number.parseInt(headerRetryAfter, 10);
    if (Number.isFinite(parsed)) retryAfterSeconds = parsed;
  }

  return new CapyApiError(message, {
    status: response.status,
    tag,
    retryAfterSeconds,
  });
};

const requestSignal = (timeoutMs: number, parent: AbortSignal | undefined): AbortSignal => {
  const timeout = AbortSignal.timeout(timeoutMs);
  return parent === undefined ? timeout : AbortSignal.any([timeout, parent]);
};

export class CapyApi {
  readonly #deps: CapyApiDeps;

  constructor(deps: CapyApiDeps) {
    this.#deps = deps;
  }

  #url(path: string): string {
    return `${this.#deps.baseUrl.replace(/\/+$/, "")}${path}`;
  }

  async #request(
    path: string,
    init: RequestInit,
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    const response = await this.#deps.fetch(this.#url(path), {
      ...init,
      headers: {
        authorization: `Bearer ${this.#deps.apiKey}`,
        "content-type": "application/json",
        accept: "application/json",
        ...init.headers,
      },
      signal: requestSignal(this.#deps.requestTimeoutMs, signal),
    });
    if (!response.ok) throw await errorFromResponse(response);
    return response;
  }

  async listModels(signal?: AbortSignal): Promise<ReadonlyArray<CapyModelEntry>> {
    const response = await this.#request("/models", { method: "GET" }, signal);
    return readModels(await response.json());
  }

  async createThread(request: CreateCapyThreadRequest, signal?: AbortSignal): Promise<CapyThread> {
    const response = await this.#request(
      "/threads",
      {
        method: "POST",
        body: JSON.stringify({
          requestId: request.requestId,
          message: request.message,
          model: this.#modelSelection(request.model),
          device: {
            deviceId: request.deviceId,
            workspace: request.workspace,
          },
          ...(request.projectId === undefined ? {} : { projectId: request.projectId }),
        }),
      },
      signal,
    );
    return readThread(await response.json());
  }

  async sendMessage(
    threadId: string,
    text: string,
    model: CapyModelSelection,
    signal?: AbortSignal,
  ): Promise<{ readonly id: string | undefined }> {
    const response = await this.#request(
      `/threads/${encodeURIComponent(threadId)}/message`,
      {
        method: "POST",
        body: JSON.stringify({ text, model: this.#modelSelection(model) }),
      },
      signal,
    );
    const body: unknown = await response.json().catch(() => undefined);
    return { id: isRecord(body) ? readString(body["id"]) : undefined };
  }

  async interrupt(threadId: string, signal?: AbortSignal): Promise<void> {
    await this.#request(
      `/threads/${encodeURIComponent(threadId)}/interrupt`,
      { method: "POST", body: "{}" },
      signal,
    );
  }

  /**
   * Opens the thread's SSE stream and resolves once the server has accepted
   * the request, so a caller can open the stream before sending a message
   * without racing the first frames.
   */
  async openThreadStream(threadId: string, signal: AbortSignal): Promise<CapyThreadStream> {
    const response = await this.#deps.fetch(
      this.#url(`/threads/${encodeURIComponent(threadId)}/stream`),
      {
        method: "GET",
        headers: {
          authorization: `Bearer ${this.#deps.apiKey}`,
          accept: "text/event-stream",
        },
        signal,
      },
    );
    if (!response.ok) throw await errorFromResponse(response);
    const body = response.body;
    if (body === null) {
      throw new CapyApiError("Capy returned an empty event stream.", { status: 502 });
    }

    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });

    return {
      close: () => {
        signal.removeEventListener("abort", abort);
        controller.abort();
      },
      events: sseEvents(body, controller.signal),
    };
  }

  #modelSelection(selection: CapyModelSelection): Record<string, string> {
    return {
      modelId: selection.modelId,
      ...(selection.reasoningMode === undefined ? {} : { reasoningMode: selection.reasoningMode }),
    };
  }
}

const sseEvents = async function* (
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    for (;;) {
      if (signal.aborted) return;
      const { done, value } = await reader.read();
      if (done) {
        for (const event of parser.end()) yield event;
        return;
      }
      for (const event of parser.push(decoder.decode(value, { stream: true }))) {
        yield event;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
};

export const makeCapyApi = (options: CapyApiOptions): CapyApi =>
  new CapyApi({
    apiKey: options.apiKey,
    baseUrl: options.baseUrl,
    requestTimeoutMs: options.requestTimeoutMs,
    fetch: options.fetch,
  });
