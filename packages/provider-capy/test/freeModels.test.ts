import { describe, expect, it } from "vite-plus/test";

import {
  API_BLOCKED_FREE_MODELS,
  FREE_CAPY_MODELS,
  availableFreeModels,
  describeBlockedModel,
  isFreeCapyModelId,
} from "../src/freeModels.ts";

describe("free Capy models", () => {
  it("offers Particle-1 when the account reports it", () => {
    const models = availableFreeModels(["particle/particle-1", "openai/gpt-6-astra"]);

    expect(models.map((model) => model.id)).toEqual(["particle/particle-1"]);
  });

  it("never offers a paid model even when Capy reports it", () => {
    const models = availableFreeModels([
      "deepseek/deepseek-v4.1-flash-1017",
      "zai/glm-5.3-flash",
      "anthropic/claude-opus-5-5",
    ]);

    expect(models).toEqual([]);
  });

  it("keeps free-with-ads models out of the API catalog", () => {
    for (const model of API_BLOCKED_FREE_MODELS) {
      expect(isFreeCapyModelId(model.id)).toBe(false);
      expect(describeBlockedModel(model.id)).toContain("never through the API");
    }
  });

  it("ships only models documented at $0.00 input and output", () => {
    expect(FREE_CAPY_MODELS.map((model) => model.id)).toEqual(["particle/particle-1"]);
  });
});
