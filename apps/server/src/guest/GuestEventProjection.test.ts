import {
  EventId,
  NodeId,
  OrchestrationV2ProviderSession,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ThreadId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import {
  GUEST_VISIBLE_EVENT_TYPES,
  projectDomainEventForGuest,
  projectThreadProjectionForGuest,
  redactThreadForGuest,
} from "./GuestEventProjection.ts";

const now = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
const nowIso = DateTime.formatIso(now);
const decodeProviderSession = Schema.decodeSync(OrchestrationV2ProviderSession);
const threadId = ThreadId.make("thread:guest-projection");
const providerInstanceId = ProviderInstanceId.make("guest-projection");
const modelSelection = { instanceId: providerInstanceId, model: "gpt-5.1-codex" } as const;

const ownerWorktreePath = "/Users/owner/Developer/private-repo";
const ownerBranch = "feature/private-branch";

const providerCapabilities = {
  sessions: {
    supportsMultipleProviderThreadsPerSession: false,
    supportsModelSwitchInSession: false,
    supportsProviderSwitchingViaHandoff: true,
    supportsRuntimeModeSwitchInSession: false,
    pendingRequestsSurviveRestart: false,
  },
  threads: {
    canCreateEmptyThread: true,
    canReadThreadSnapshot: false,
    canRollbackThread: true,
    canForkThread: false,
    canForkFromTurn: false,
    canForkFromSubagentThread: false,
    exposesNativeThreadId: true,
  },
  turns: {
    exposesNativeTurnId: false,
    emitsTurnStarted: true,
    emitsTurnCompleted: true,
    supportsInterrupt: true,
    supportsActiveSteering: false,
    supportsSteeringByInterruptRestart: true,
    supportsQueuedMessages: true,
    terminalStatusQuality: "strong",
  },
  streaming: {
    streamsAssistantText: true,
    streamsReasoning: true,
    streamsToolOutput: true,
    streamsPlanText: false,
    emitsMessageCompleted: true,
  },
  tools: {
    exposesToolItemIds: true,
    emitsToolStarted: true,
    emitsToolCompleted: true,
    emitsToolOutput: true,
    supportsMcpTools: false,
    supportsDynamicToolCallbacks: false,
  },
  approvals: {
    supportsCommandApproval: true,
    supportsFileReadApproval: true,
    supportsFileChangeApproval: true,
    supportsApplyPatchApproval: false,
    approvalsHaveNativeRequestIds: false,
    approvalCallbacksAreLiveOnly: true,
    approvalsCanOriginateFromSubagents: false,
  },
  planning: {
    emitsPlanUpdated: true,
    emitsTodoList: true,
    emitsProposedPlan: false,
    supportsStructuredQuestions: true,
    planDeltasHaveItemIds: false,
  },
  subagents: {
    supportsSubagents: false,
    exposesSubagentThreadIds: false,
    emitsSubagentLifecycle: false,
    canWaitForSubagents: false,
    canCloseSubagents: false,
    canForkSubagentThread: false,
  },
  context: {
    acceptsSystemContext: false,
    acceptsDeveloperContext: false,
    acceptsSyntheticUserContext: true,
    canGenerateSummaries: true,
    canConsumeHandoffSummaries: true,
    supportsDeltaHandoff: true,
    supportsFullThreadHandoff: true,
    maxRecommendedHandoffChars: null,
  },
  checkpointing: {
    appCanCheckpointFilesystem: true,
    supportsNestedCheckpointScopes: true,
    providerCanRollbackConversation: true,
    providerRollbackReturnsSnapshot: true,
    providerCanReadConversationSnapshot: false,
  },
  identity: {
    nativeThreadIds: "strong",
    nativeTurnIds: "weak",
    nativeItemIds: "weak",
    nativeRequestIds: "weak",
  },
} as const;

const thread: OrchestrationV2AppThread = {
  createdBy: "user",
  creationSource: "web",
  id: threadId,
  projectId: ProjectId.make("project:guest-projection"),
  title: "Review me",
  providerInstanceId,
  modelSelection,
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: ownerBranch,
  worktreePath: ownerWorktreePath,
  activeProviderThreadId: null,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
  forkedFrom: null,
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
  pullRequests: [
    {
      host: "github.com",
      repository: "owner/private-repo",
      number: 4321,
      url: "https://github.com/owner/private-repo/pull/4321",
      source: "manual",
      linkedAt: nowIso,
      snapshot: {
        state: "open",
        title: "Private work",
        headBranch: ownerBranch,
        baseBranch: "main",
        isDraft: false,
        updatedAt: nowIso,
        syncedAt: nowIso,
      },
      stack: null,
    },
  ],
};

const eventBase = {
  id: EventId.make("event:guest-projection"),
  threadId,
  occurredAt: now,
  providerInstanceId,
} as const;

const threadEvent = {
  ...eventBase,
  type: "thread.created",
  payload: thread,
} satisfies OrchestrationV2DomainEvent;

describe("the guest event whitelist", () => {
  it("keeps the events the guest page draws", () => {
    for (const type of [
      "thread.created",
      "thread.archived",
      "thread.guest-share-updated",
      "run.created",
      "run.updated",
      "run-attempt.created",
      "node.updated",
      "turn-item.updated",
      "plan.updated",
    ] as const) {
      expect(GUEST_VISIBLE_EVENT_TYPES.has(type), type).toBe(true);
    }
  });

  it("drops the events that carry owner-only state", () => {
    for (const type of [
      "subagent.updated",
      "checkpoint-scope.created",
      "checkpoint.captured",
      "checkpoint.rollback-requested",
      "context-handoff.updated",
      "context-transfer.created",
      "context-transfer.updated",
      "runtime-request.updated",
      "provider-session.attached",
      "provider-session.updated",
      "provider-session.detached",
      "provider-thread.updated",
      "provider-turn.updated",
      "message.updated",
      "thread.pull-request-link-updated",
      "thread.pull-request-synced",
    ] as const) {
      expect(GUEST_VISIBLE_EVENT_TYPES.has(type), type).toBe(false);
    }
  });
});

describe("redactThreadForGuest", () => {
  it("drops the owner's machine and repository details", () => {
    const redacted = redactThreadForGuest(thread);
    expect(redacted.worktreePath).toBeNull();
    expect(redacted.branch).toBeNull();
    expect(redacted.pullRequests).toEqual([]);
    expect(redacted.activeProviderThreadId).toBeNull();
  });

  it("keeps what the guest page reads", () => {
    const redacted = redactThreadForGuest(thread);
    expect(redacted.id).toBe(thread.id);
    expect(redacted.title).toBe(thread.title);
    expect(redacted.modelSelection).toEqual(thread.modelSelection);
    expect(redacted.providerInstanceId).toBe(thread.providerInstanceId);
  });
});

describe("projectDomainEventForGuest", () => {
  it("redacts a thread event instead of dropping it", () => {
    const projected = projectDomainEventForGuest(threadEvent);
    expect(projected).not.toBeNull();
    expect(projected?.type).toBe("thread.created");
    const serialized = JSON.stringify(projected);
    expect(serialized).not.toContain(ownerWorktreePath);
    expect(serialized).not.toContain(ownerBranch);
  });

  it("drops a subagent event with its prompt and result", () => {
    const event = {
      ...eventBase,
      type: "subagent.updated",
      payload: {
        id: NodeId.make("node:subagent"),
        threadId,
        runId: null,
        parentNodeId: null,
        title: "Investigate",
        prompt: "Read the owner's private notes at /Users/owner/notes",
        result: "The notes say the launch is Friday.",
        status: "completed",
        createdAt: now,
        updatedAt: now,
      },
    } as unknown as OrchestrationV2DomainEvent;
    expect(projectDomainEventForGuest(event)).toBeNull();
  });

  it("drops a provider session event carrying the owner's working directory", () => {
    const event = {
      ...eventBase,
      type: "provider-session.attached",
      payload: decodeProviderSession({
        id: ProviderSessionId.make("session:guest-projection"),
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId,
        status: "ready",
        cwd: ownerWorktreePath,
        model: "gpt-5.1-codex",
        capabilities: providerCapabilities,
        createdAt: now,
        updatedAt: now,
        lastError: null,
      }),
    } as unknown as OrchestrationV2DomainEvent;
    expect(projectDomainEventForGuest(event)).toBeNull();
  });
});

describe("projectThreadProjectionForGuest", () => {
  it("empties the collections the guest page never draws", () => {
    const projection: OrchestrationV2ThreadProjection = {
      thread,
      runs: [],
      attempts: [],
      nodes: [],
      subagents: [],
      providerSessions: [],
      providerThreads: [],
      providerTurns: [],
      runtimeRequests: [],
      messages: [],
      plans: [],
      turnItems: [],
      checkpointScopes: [],
      checkpoints: [],
      contextHandoffs: [],
      contextTransfers: [],
      visibleTurnItems: [],
      updatedAt: now,
    };
    const projected = projectThreadProjectionForGuest(projection);
    expect(projected.thread.worktreePath).toBeNull();
    expect(projected.thread.branch).toBeNull();
    expect(projected.subagents).toEqual([]);
    expect(projected.checkpoints).toEqual([]);
    expect(projected.contextHandoffs).toEqual([]);
    expect(projected.providerSessions).toEqual([]);
    expect(projected.runtimeRequests).toEqual([]);
  });
});
