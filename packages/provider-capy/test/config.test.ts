import { describe, expect, it } from "vite-plus/test";

import { CapyConfigError, parseConfig } from "../src/config.ts";

const baseEnv = {
  CAPY_API_KEY: "capy_test",
  CAPY_DEVICE_ID: "device_123",
};

describe("parseConfig", () => {
  it("reads the free model and defaults", () => {
    const config = parseConfig(baseEnv);

    expect(config.modelId).toBe("particle/particle-1");
    expect(config.apiBaseUrl).toBe("https://api.capy.ai/api/v1");
    expect(config.requestTimeoutMs).toBe(30_000);
    expect(config.projectId).toBeUndefined();
  });

  it("refuses to run without an API key", () => {
    expect(() => parseConfig({ CAPY_DEVICE_ID: "device_123" })).toThrow(CapyConfigError);
  });

  it("refuses to run without a device, because cloud threads bill machine time", () => {
    expect(() => parseConfig({ CAPY_API_KEY: "capy_test" })).toThrow(/machine time/i);
  });

  it("refuses a paid model", () => {
    expect(() =>
      parseConfig({ ...baseEnv, CAPY_MODEL_ID: "deepseek/deepseek-v4.1-flash-1017" }),
    ).toThrow(/verified free/i);
  });

  it("explains why a free-with-ads model cannot run", () => {
    expect(() =>
      parseConfig({ ...baseEnv, CAPY_MODEL_ID: "deepseek/deepseek-v4.1-flash-ads" }),
    ).toThrow(/never through the API/);
  });

  it("rejects an unknown reasoning mode", () => {
    expect(() => parseConfig({ ...baseEnv, CAPY_REASONING_MODE: "turbo" })).toThrow(
      /CAPY_REASONING_MODE/,
    );
  });
});
