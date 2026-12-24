// @effect-diagnostics extendsNativeError:off
import { DEFAULT_FREE_MODEL_ID, describeBlockedModel, isFreeCapyModelId } from "./freeModels.ts";

export const CAPY_REASONING_MODES = [
  "none",
  "instant",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type CapyReasoningMode = (typeof CAPY_REASONING_MODES)[number];

export interface CapyConfig {
  readonly apiKey: string;
  readonly apiBaseUrl: string;
  readonly deviceId: string;
  readonly projectId: string | undefined;
  readonly modelId: string;
  readonly reasoningMode: CapyReasoningMode | undefined;
  readonly requestTimeoutMs: number;
}

export class CapyConfigError extends Error {
  override readonly name = "CapyConfigError";
}

const DEFAULT_API_BASE_URL = "https://api.capy.ai/api/v1";
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

const readTrimmed = (
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined => {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
};

const isReasoningMode = (value: string): value is CapyReasoningMode =>
  (CAPY_REASONING_MODES as ReadonlyArray<string>).includes(value);

/**
 * The device id is not optional. A thread created without one runs on a Capy
 * cloud machine, which bills machine time; threads on your own computer do
 * not. Refusing to start keeps "free" true instead of silently spending.
 */
export const parseConfig = (env: Readonly<Record<string, string | undefined>>): CapyConfig => {
  const apiKey = readTrimmed(env, "CAPY_API_KEY");
  if (apiKey === undefined) {
    throw new CapyConfigError(
      "CAPY_API_KEY is not set. Add your Capy API key in the provider's environment settings.",
    );
  }

  const deviceId = readTrimmed(env, "CAPY_DEVICE_ID");
  if (deviceId === undefined) {
    throw new CapyConfigError(
      "CAPY_DEVICE_ID is not set. Capy bills machine time for cloud threads, so this provider only runs threads on your own paired computer and needs its device id.",
    );
  }

  const modelId = readTrimmed(env, "CAPY_MODEL_ID") ?? DEFAULT_FREE_MODEL_ID;
  if (!isFreeCapyModelId(modelId)) {
    const blocked = describeBlockedModel(modelId);
    throw new CapyConfigError(
      blocked === undefined
        ? `${modelId} is not a verified free Capy model. This provider only runs models with $0.00 input and output.`
        : `${modelId} cannot run from the API: ${blocked}`,
    );
  }

  const reasoningMode = readTrimmed(env, "CAPY_REASONING_MODE");
  if (reasoningMode !== undefined && !isReasoningMode(reasoningMode)) {
    throw new CapyConfigError(
      `CAPY_REASONING_MODE must be one of ${CAPY_REASONING_MODES.join(", ")}.`,
    );
  }

  const timeout = readTrimmed(env, "CAPY_REQUEST_TIMEOUT_MS");
  const requestTimeoutMs =
    timeout === undefined ? DEFAULT_REQUEST_TIMEOUT_MS : Number.parseInt(timeout, 10);
  if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new CapyConfigError("CAPY_REQUEST_TIMEOUT_MS must be a positive integer.");
  }

  return {
    apiKey,
    apiBaseUrl: readTrimmed(env, "CAPY_API_BASE_URL") ?? DEFAULT_API_BASE_URL,
    deviceId,
    projectId: readTrimmed(env, "CAPY_PROJECT_ID"),
    modelId,
    reasoningMode,
    requestTimeoutMs,
  };
};
