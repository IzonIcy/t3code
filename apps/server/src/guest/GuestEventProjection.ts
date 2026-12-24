import type {
  OrchestrationV2AppThread,
  OrchestrationV2DomainEvent,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";

/**
 * The events the guest page draws: runs, attempts, nodes, plans, turn items and the share's
 * view. Every other event type carries owner-only state (working directories, subagent prompts,
 * checkpoints, context handoffs, runtime requests, pull-request links), so it is dropped before
 * it leaves the server.
 */
export const GUEST_VISIBLE_EVENT_TYPES: ReadonlySet<OrchestrationV2DomainEvent["type"]> = new Set<
  OrchestrationV2DomainEvent["type"]
>([
  "thread.created",
  "thread.archived",
  "thread.unarchived",
  "thread.deleted",
  "thread.settled",
  "thread.unsettled",
  "thread.snoozed",
  "thread.unsnoozed",
  "thread.pinned",
  "thread.unpinned",
  "thread.auto-settle-set",
  "thread.pin-reordered",
  "thread.active-reordered",
  "thread.tags-updated",
  "thread.visited",
  "thread.marked-unread",
  "thread.metadata-updated",
  "thread.runtime-mode-updated",
  "thread.interaction-mode-updated",
  "thread.model-selection-updated",
  "thread.provider-switched",
  "thread.guest-share-updated",
  "run.created",
  "run.updated",
  "run.background-work-cancelled",
  "run-attempt.created",
  "run-attempt.updated",
  "node.updated",
  "turn-item.updated",
  "plan.updated",
]);

type ThreadPayloadEvent = Extract<
  OrchestrationV2DomainEvent,
  { readonly payload: OrchestrationV2AppThread }
>;

/** Only the thread events carry a thread record; `thread.pull-request-link-updated` does not. */
const isThreadPayloadEvent = (event: OrchestrationV2DomainEvent): event is ThreadPayloadEvent =>
  "worktreePath" in event.payload;

/**
 * The thread record loses the fields that describe the owner's machine and repositories. The
 * guest page reads the title, the model selection, the provider instance and the share itself,
 * so nothing it draws is affected.
 */
export function redactThreadForGuest(thread: OrchestrationV2AppThread): OrchestrationV2AppThread {
  return {
    ...thread,
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    linkedPullRequest: null,
    branchPullRequest: null,
    pullRequests: [],
  };
}

/** The event a guest may receive, or `null` when the guest page would not draw it. */
export function projectDomainEventForGuest(
  event: OrchestrationV2DomainEvent,
): OrchestrationV2DomainEvent | null {
  if (!GUEST_VISIBLE_EVENT_TYPES.has(event.type)) return null;
  return isThreadPayloadEvent(event)
    ? { ...event, payload: redactThreadForGuest(event.payload) }
    : event;
}

/**
 * The same filtering for a projection read from storage. The bounded snapshot builder projects
 * the result for the wire, so this only drops the collections the guest page never draws and
 * redacts the thread.
 */
export function projectThreadProjectionForGuest(
  projection: OrchestrationV2ThreadProjection,
): OrchestrationV2ThreadProjection {
  return {
    ...projection,
    thread: redactThreadForGuest(projection.thread),
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages: [],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
  };
}
