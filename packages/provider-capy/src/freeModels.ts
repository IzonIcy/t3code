/**
 * Capy's zero-cost models from https://docs.capy.ai/models-and-pricing.
 * A model belongs here only when Capy lists $0.00 input and $0.00 output and
 * allows it from API-created turns; free-with-ads variants are excluded because
 * Capy runs them only from its own apps, never through the API.
 */

export interface CapyFreeModel {
  readonly id: string;
  readonly name: string;
  readonly contextWindow: number;
}

export interface CapyBlockedFreeModel extends CapyFreeModel {
  readonly reason: string;
}

export const FREE_CAPY_MODELS: ReadonlyArray<CapyFreeModel> = [
  {
    id: "particle/particle-1",
    name: "Particle-1",
    contextWindow: 1_050_000,
  },
];

export const API_BLOCKED_FREE_MODELS: ReadonlyArray<CapyBlockedFreeModel> = [
  {
    id: "deepseek/deepseek-v4.1-flash-ads",
    name: "DeepSeek V4.1 Flash 1017 (free with ads)",
    contextWindow: 1_050_000,
    reason:
      "Capy runs free-with-ads models only from its own web and desktop apps, never through the API.",
  },
  {
    id: "zai/glm-5.3-flash-ads",
    name: "GLM-5.3-Flash (free with ads)",
    contextWindow: 1_050_000,
    reason:
      "Capy runs free-with-ads models only from its own web and desktop apps, never through the API.",
  },
];

export const DEFAULT_FREE_MODEL_ID = "particle/particle-1";

const FREE_MODEL_IDS = new Set(FREE_CAPY_MODELS.map((model) => model.id));

export const isFreeCapyModelId = (modelId: string): boolean => FREE_MODEL_IDS.has(modelId);

export const describeBlockedModel = (modelId: string): string | undefined =>
  API_BLOCKED_FREE_MODELS.find((model) => model.id === modelId)?.reason;

/**
 * The models to offer in the picker: the free catalog entries the account's
 * own model list actually reports. Capy's catalog decides availability, so a
 * retired or ungranted model disappears without a code change.
 */
export const availableFreeModels = (
  catalogIds: ReadonlyArray<string>,
): ReadonlyArray<CapyFreeModel> => {
  const reported = new Set(catalogIds);
  return FREE_CAPY_MODELS.filter((model) => reported.has(model.id));
};
