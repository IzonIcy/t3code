// @effect-diagnostics extendsNativeError:off cryptoRandomUUID:off
import { CapyApi, CapyApiError, type CapyModelEntry, type CapyThreadStream } from "./capyApi.ts";
import type { CapyConfig } from "./config.ts";
import { isFreeCapyModelId } from "./freeModels.ts";

export type CapyStopReason = "end_turn" | "cancelled" | "error";

export interface TurnEmitter {
  readonly chunk: (text: string) => Promise<void>;
  readonly toolCallStarted: (toolCallId: string, name: string, text: string) => Promise<void>;
  readonly toolCallUpdated: (toolCallId: string, text: string) => Promise<void>;
  readonly toolCallFinished: (toolCallId: string) => Promise<void>;
}

export interface TurnResult {
  readonly stopReason: CapyStopReason;
  readonly threadId: string;
}

export class CapyFreeModelError extends Error {
  override readonly name = "CapyFreeModelError";
}

const readJson = (data: string): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = JSON.parse(data);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

const readString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/**
 * Tracks how much of a provider-owned text buffer has already been forwarded.
 * Capy's live frames may carry either deltas or the growing full text; both
 * produce one forward-only stream here.
 */
class TextCursor {
  #emitted = "";

  next(text: string): string {
    const previous = this.#emitted;
    if (text.startsWith(previous)) {
      this.#emitted = text;
      return text.slice(previous.length);
    }
    if (previous.startsWith(text)) return "";
    this.#emitted = text;
    return text;
  }
}

/** Models Capy reports for this key, cached until an explicit refresh. */
export class ModelCache {
  readonly #api: CapyApi;
  #models: ReadonlyArray<CapyModelEntry> | undefined;

  constructor(api: CapyApi) {
    this.#api = api;
  }

  async load(): Promise<ReadonlyArray<CapyModelEntry>> {
    this.#models ??= await this.#api.listModels();
    return this.#models;
  }

  async refresh(): Promise<ReadonlyArray<CapyModelEntry>> {
    this.#models = await this.#api.listModels();
    return this.#models;
  }

  ids(): ReadonlyArray<string> {
    return (this.#models ?? []).map((model) => model.id);
  }
}

export class CapySession {
  readonly id: string;
  readonly cwd: string;

  readonly #api: CapyApi;
  readonly #config: CapyConfig;
  readonly #models: ModelCache;
  #threadId: string | null;
  #modelId: string;
  #active: AbortController | null = null;
  #closed = false;

  constructor(options: {
    readonly id: string;
    readonly cwd: string;
    readonly api: CapyApi;
    readonly config: CapyConfig;
    readonly models: ModelCache;
    readonly threadId?: string | undefined;
  }) {
    this.id = options.id;
    this.cwd = options.cwd;
    this.#api = options.api;
    this.#config = options.config;
    this.#models = options.models;
    this.#threadId = options.threadId ?? null;
    this.#modelId = options.config.modelId;
  }

  get modelId(): string {
    return this.#modelId;
  }

  get threadId(): string | null {
    return this.#threadId;
  }

  get closed(): boolean {
    return this.#closed;
  }

  setModel(modelId: string): void {
    if (!isFreeCapyModelId(modelId)) {
      throw new CapyFreeModelError(
        `${modelId} is not a verified free Capy model, so this provider will not run it.`,
      );
    }
    const known = this.#models.ids();
    if (known.length > 0 && !known.includes(modelId)) {
      throw new CapyFreeModelError(`Capy does not offer ${modelId} to this API key.`);
    }
    this.#modelId = modelId;
  }

  async cancel(): Promise<void> {
    this.#active?.abort();
    if (this.#threadId !== null) {
      await this.#api.interrupt(this.#threadId).catch(() => undefined);
    }
  }

  close(): void {
    this.#closed = true;
    this.#active?.abort();
  }

  async runTurn(text: string, emit: TurnEmitter): Promise<TurnResult> {
    if (this.#closed) throw new CapyFreeModelError("This session is closed.");
    this.setModel(this.#modelId);

    const controller = new AbortController();
    this.#active = controller;

    const assistantCursors = new Map<string, TextCursor>();
    const toolCursors = new Map<string, TextCursor>();
    const openToolCalls = new Set<string>();
    let liveTextForwarded = false;
    let transcriptFallback = "";
    let stream: CapyThreadStream | undefined;

    const forwardAssistant = async (callId: string, value: string) => {
      let cursor = assistantCursors.get(callId);
      if (cursor === undefined) {
        cursor = new TextCursor();
        assistantCursors.set(callId, cursor);
      }
      const delta = cursor.next(value);
      if (delta.length === 0) return;
      liveTextForwarded = true;
      await emit.chunk(delta);
    };

    const forwardToolCall = async (callId: string, name: string, value: string) => {
      const cursor = toolCursors.get(callId);
      if (cursor === undefined) {
        const created = new TextCursor();
        toolCursors.set(callId, created);
        openToolCalls.add(callId);
        await emit.toolCallStarted(callId, name, created.next(value));
        return;
      }
      const delta = cursor.next(value);
      if (delta.length > 0) await emit.toolCallUpdated(callId, delta);
    };

    try {
      const { threadId, created } = await this.#ensureThread(text, controller.signal);
      stream = await this.#api.openThreadStream(threadId, controller.signal);
      if (!created) {
        await this.#api.sendMessage(
          threadId,
          text,
          { modelId: this.#modelId, reasoningMode: this.#config.reasoningMode },
          controller.signal,
        );
      }

      let active = created;
      for await (const event of stream.events) {
        if (controller.signal.aborted) break;

        if (event.event === "turn") {
          const frame = readJson(event.data);
          if (frame?.["phase"] === "start") {
            active = true;
            continue;
          }
          if (frame?.["phase"] === "end" && active) {
            const outcome = readString(frame["outcome"]) ?? "settled";
            return {
              threadId,
              stopReason:
                outcome === "aborted" ? "cancelled" : outcome === "dropped" ? "error" : "end_turn",
            };
          }
          continue;
        }

        if (event.event === "assistant" && active) {
          const frame = readJson(event.data);
          const callId = readString(frame?.["callId"]);
          const value = readString(frame?.["text"]);
          if (callId !== undefined && value !== undefined) await forwardAssistant(callId, value);
          continue;
        }

        if (event.event === "tool_call" && active) {
          const frame = readJson(event.data);
          const callId = readString(frame?.["callId"]);
          const name = readString(frame?.["name"]);
          const value = readString(frame?.["text"]);
          if (callId !== undefined && name !== undefined && value !== undefined) {
            await forwardToolCall(callId, name, value);
          }
          continue;
        }

        if (event.event === "transcript") {
          const frame = readJson(event.data);
          if (frame === undefined) continue;
          const kind = readString(frame["kind"]) ?? readString(frame["role"]);
          const value = readString(frame["text"]);
          if (kind === "assistant" && value !== undefined) transcriptFallback = value;
          continue;
        }

        if (event.event === "status" && active) {
          const frame = readJson(event.data);
          const status = readString(frame?.["status"]);
          if (status === "idle") return { threadId, stopReason: "end_turn" };
          if (status === "failed") return { threadId, stopReason: "error" };
          continue;
        }

        if (event.event === "error") {
          const frame = readJson(event.data);
          const message = readString(frame?.["message"]) ?? "Capy reported a stream error.";
          throw new CapyApiError(message, {
            status: 502,
            tag: `capy/${readString(frame?.["code"]) ?? "StreamError"}`,
          });
        }
      }

      if (controller.signal.aborted) return { threadId, stopReason: "cancelled" };
      if (!liveTextForwarded && transcriptFallback.length > 0) {
        await emit.chunk(transcriptFallback);
      }
      return { threadId, stopReason: "end_turn" };
    } finally {
      for (const toolCallId of openToolCalls) {
        await emit.toolCallFinished(toolCallId).catch(() => undefined);
      }
      stream?.close();
      if (this.#active === controller) this.#active = null;
    }
  }

  async #ensureThread(
    text: string,
    signal: AbortSignal,
  ): Promise<{ readonly threadId: string; readonly created: boolean }> {
    if (this.#threadId !== null) return { threadId: this.#threadId, created: false };

    const created = await this.#api.createThread(
      {
        requestId: crypto.randomUUID(),
        message: text,
        model: { modelId: this.#modelId, reasoningMode: this.#config.reasoningMode },
        deviceId: this.#config.deviceId,
        workspace: { kind: "linked", root: this.cwd },
        projectId: this.#config.projectId,
      },
      signal,
    );

    if (created.lastModelId !== undefined && created.lastModelId !== this.#modelId) {
      await this.#api.interrupt(created.id).catch(() => undefined);
      throw new CapyFreeModelError(
        `Capy started ${created.lastModelId} instead of the free model ${this.#modelId}. The provider stopped the thread instead of letting a billable model run.`,
      );
    }

    this.#threadId = created.id;
    return { threadId: created.id, created: true };
  }
}
