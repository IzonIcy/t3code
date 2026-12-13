import { describe, expect, it } from "vite-plus/test";
import {
  MessageId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { wakeWorkStartedAt } from "./Orchestrator.ts";

const threadId = ThreadId.make("thread-wake");
const instanceId = ProviderInstanceId.make("claudeAgent");
const modelSelection = { instanceId, model: "claude-haiku-4-5" };
const oldStart = DateTime.makeUnsafe(Date.parse("2026-12-09T00:33:47.005Z"));

const run = (ordinal: number, overrides: Partial<OrchestrationV2Run> = {}): OrchestrationV2Run => ({
  id: RunId.make(`run-${ordinal}`),
  threadId,
  ordinal,
  providerInstanceId: instanceId,
  modelSelection,
  providerThreadId: null,
  userMessageId: MessageId.make(`message-${ordinal}`),
  rootNodeId: null,
  activeAttemptId: null,
  status: "completed",
  requestedAt: oldStart,
  startedAt: oldStart,
  completedAt: oldStart,
  checkpointId: null,
  contextHandoffId: null,
  ...overrides,
});

const notificationWake = {
  createdBy: "user" as const,
  creationSource: "web" as const,
  senderThreadId: undefined,
  notification: {},
};

const projection = (runs: OrchestrationV2Run[]) => ({ runs, subagents: [] });

describe("wakeWorkStartedAt", () => {
  it("starts a new clock when the last run already finished", () => {
    expect(
      wakeWorkStartedAt(projection([run(1, { workStartedAt: oldStart })]), notificationWake),
    ).toEqual({});
  });

  it("keeps the clock of a run that is still live", () => {
    const live = run(2, {
      status: "running",
      completedAt: null,
      workStartedAt: oldStart,
    });
    expect(wakeWorkStartedAt(projection([live]), notificationWake)).toEqual({
      workStartedAt: oldStart,
    });
  });

  it("starts a new clock after a cancelled run", () => {
    expect(
      wakeWorkStartedAt(
        projection([run(3, { status: "cancelled", workStartedAt: oldStart })]),
        notificationWake,
      ),
    ).toEqual({});
  });

  it("never inherits for a message that is not a wake", () => {
    const live = run(4, {
      status: "running",
      completedAt: null,
      workStartedAt: oldStart,
    });
    expect(
      wakeWorkStartedAt(projection([live]), {
        createdBy: "user",
        creationSource: "web",
        senderThreadId: undefined,
      }),
    ).toEqual({});
  });
});
