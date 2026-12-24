// @effect-diagnostics runEffectInsideEffect:off cryptoRandomUUIDInEffect:off
import * as Effect from "effect/Effect";
import * as EffectAcpAgent from "effect-acp/agent";
import * as AcpError from "effect-acp/errors";
import type * as AcpSchema from "effect-acp/schema";

import { CapyApiError, makeCapyApi } from "./capyApi.ts";
import { CapyConfigError, parseConfig, type CapyConfig } from "./config.ts";
import { availableFreeModels, type CapyFreeModel } from "./freeModels.ts";
import { CapyFreeModelError, CapySession, ModelCache, type TurnEmitter } from "./session.ts";

const AGENT_NAME = "capy-acp";
const AGENT_VERSION = "1.0.0";

export interface CapyAgentOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: typeof fetch;
}

interface SessionEntry {
  readonly session: CapySession;
  readonly config: CapyConfig;
  readonly freeModels: ReadonlyArray<CapyFreeModel>;
}

const acpError = (error: unknown): AcpError.AcpRequestError => {
  if (error instanceof CapyConfigError || error instanceof CapyFreeModelError) {
    return AcpError.AcpRequestError.invalidParams(error.message);
  }
  if (error instanceof CapyApiError) {
    if (error.status === 401) return AcpError.AcpRequestError.authRequired();
    if (error.status === 429) {
      const retry =
        error.retryAfterSeconds === undefined ? "" : `, retry after ${error.retryAfterSeconds}s`;
      return AcpError.AcpRequestError.internalError(
        `Capy rate limited this request${retry}: ${error.message}`,
      );
    }
    return AcpError.AcpRequestError.internalError(error.message);
  }
  return AcpError.AcpRequestError.internalError(
    error instanceof Error ? error.message : "Capy request failed.",
  );
};

const promptText = (prompt: ReadonlyArray<AcpSchema.ContentBlock>): string => {
  const parts: Array<string> = [];
  for (const block of prompt) {
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    } else if (block.type === "resource_link") {
      const label =
        typeof block.name === "string"
          ? block.name
          : typeof block.uri === "string"
            ? block.uri
            : undefined;
      if (label !== undefined) parts.push(label);
    }
  }
  return parts.join("\n\n").trim();
};

const modelConfigOptions = (
  session: CapySession,
  freeModels: ReadonlyArray<CapyFreeModel>,
): ReadonlyArray<AcpSchema.SessionConfigOption> => [
  {
    configId: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: session.modelId,
    options: freeModels.map((model) => ({ value: model.id, name: model.name })),
  },
];

export const makeCapyAgentProgram = Effect.fn("makeCapyAgentProgram")(function* (
  options: CapyAgentOptions,
) {
  const agent = yield* EffectAcpAgent.AcpAgent;
  const sessions = new Map<string, SessionEntry>();
  let models: ModelCache | undefined;

  const sessionFor = (sessionId: string): SessionEntry => {
    const found = sessions.get(sessionId);
    if (found === undefined) {
      throw AcpError.AcpRequestError.invalidParams(`Unknown session ${sessionId}.`);
    }
    return found;
  };

  const sendUpdate = (sessionId: string, update: AcpSchema.SessionUpdate) =>
    agent.client.sessionUpdate({ sessionId, update });

  const emitterFor = (sessionId: string): TurnEmitter => ({
    chunk: (text) =>
      Effect.runPromise(
        sendUpdate(sessionId, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text },
        }),
      ),
    toolCallStarted: (toolCallId, name, text) =>
      Effect.runPromise(
        sendUpdate(sessionId, {
          sessionUpdate: "tool_call",
          toolCallId,
          title: name,
          kind: "other",
          status: "in_progress",
          ...(text.length === 0
            ? {}
            : { content: [{ type: "content", content: { type: "text", text } }] }),
        }),
      ),
    toolCallUpdated: (toolCallId, text) =>
      Effect.runPromise(
        sendUpdate(sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: "in_progress",
          ...(text.length === 0
            ? {}
            : { content: [{ type: "content", content: { type: "text", text } }] }),
        }),
      ),
    toolCallFinished: (toolCallId) =>
      Effect.runPromise(
        sendUpdate(sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: "completed",
        }),
      ),
  });

  const finish = (sessionId: string, stopReason: "end_turn" | "cancelled" | "error") =>
    sendUpdate(sessionId, { sessionUpdate: "state_update", state: "idle", stopReason });

  yield* agent.handleInitialize(() =>
    Effect.succeed({
      protocolVersion: 2,
      info: { name: AGENT_NAME, version: AGENT_VERSION },
      capabilities: {},
    }),
  );

  yield* agent.handleAuthenticate(() =>
    Effect.try({
      try: () => {
        parseConfig(options.env);
        return {};
      },
      catch: acpError,
    }),
  );

  yield* agent.handleCreateSession((request) =>
    Effect.gen(function* () {
      const config = yield* Effect.try({
        try: () => parseConfig(options.env),
        catch: acpError,
      });
      const cache =
        models ??
        new ModelCache(
          makeCapyApi({
            apiKey: config.apiKey,
            baseUrl: config.apiBaseUrl,
            requestTimeoutMs: config.requestTimeoutMs,
            fetch: options.fetch,
          }),
        );
      models = cache;
      const catalog = yield* Effect.tryPromise({
        try: () => cache.load(),
        catch: acpError,
      });
      const free = availableFreeModels(catalog.map((model) => model.id));
      if (free.length === 0) {
        return yield* AcpError.AcpRequestError.invalidParams(
          "Capy does not report any verified free model for this API key. This provider never falls back to a paid model.",
        );
      }

      const sessionId = `capy_${crypto.randomUUID()}`;
      const session = new CapySession({
        id: sessionId,
        cwd: request.cwd,
        api: makeCapyApi({
          apiKey: config.apiKey,
          baseUrl: config.apiBaseUrl,
          requestTimeoutMs: config.requestTimeoutMs,
          fetch: options.fetch,
        }),
        config,
        models: cache,
      });
      if (!free.some((model) => model.id === session.modelId)) {
        session.setModel(free[0]!.id);
      }
      sessions.set(sessionId, { session, config, freeModels: free });

      return {
        sessionId,
        configOptions: modelConfigOptions(session, free),
      };
    }),
  );

  yield* agent.handlePrompt((request) =>
    Effect.gen(function* () {
      const { session } = sessionFor(request.sessionId);
      const text = promptText(request.prompt);
      if (text.length === 0) {
        return yield* AcpError.AcpRequestError.invalidParams(
          "Send text to Capy; empty prompts are not sent.",
        );
      }

      const result = yield* Effect.tryPromise({
        try: () => session.runTurn(text, emitterFor(request.sessionId)),
        catch: acpError,
      });
      yield* finish(request.sessionId, result.stopReason);
      return {};
    }),
  );

  yield* agent.handleCancel(({ sessionId }) =>
    Effect.promise(async () => {
      const found = sessions.get(sessionId);
      if (found !== undefined) await found.session.cancel();
    }),
  );

  yield* agent.handleCloseSession((request) =>
    Effect.sync(() => {
      sessions.get(request.sessionId)?.session.close();
      sessions.delete(request.sessionId);
      return {};
    }),
  );

  yield* agent.handleSetSessionConfigOption((request) =>
    Effect.gen(function* () {
      const { session, freeModels } = sessionFor(request.sessionId);
      if (request.configId !== "model") {
        return yield* AcpError.AcpRequestError.invalidParams(
          `Unknown config option ${request.configId}.`,
        );
      }
      if (request.type !== "id" || typeof request.value !== "string") {
        return yield* AcpError.AcpRequestError.invalidParams("The model option takes a model id.");
      }
      yield* Effect.try({
        try: () => session.setModel(request.value as string),
        catch: acpError,
      });
      return { configOptions: modelConfigOptions(session, freeModels) };
    }),
  );

  return yield* Effect.never;
});
