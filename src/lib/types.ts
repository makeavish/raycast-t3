// Shapes of the T3 Code MCP tool results this extension reads. Only the fields used here.

export type RuntimeMode = "approval-required" | "auto-accept-edits" | "auto" | "full-access";
export const RUNTIME_MODES: ReadonlyArray<{ id: RuntimeMode; title: string }> = [
  { id: "approval-required", title: "Supervised" },
  { id: "auto-accept-edits", title: "Auto-accept edits" },
  { id: "auto", title: "Auto" },
  { id: "full-access", title: "Full access" },
];

export type OptionValue = string | boolean;
/** Model options as the server sends them: a list, or the older object map. */
export type WireOptions = { id: string; value: OptionValue }[] | Record<string, OptionValue>;

export function optionsMap(options: WireOptions | null | undefined): Record<string, OptionValue> {
  if (!options) return {};
  return Array.isArray(options) ? Object.fromEntries(options.map((option) => [option.id, option.value])) : options;
}

export type ModelOption = { id: string; values: OptionValue[]; default?: OptionValue };
export type CapabilityModel = { id: string; label?: string; options?: ModelOption[]; favorite?: true };
export type CapabilityProvider = {
  providerInstanceId: string;
  driverKind: string;
  displayName: string | null;
  models: CapabilityModel[];
  omittedModels?: number;
  runtimeModes?: RuntimeMode[];
  constraints: string[];
};
export type Capabilities = { runtimeMode: RuntimeMode; providers: CapabilityProvider[] };

export type EnvironmentInfo = {
  environmentId: string;
  label: string;
  serverVersion?: string;
  platform?: { os: string; arch: string };
  machine?: {
    cpuCount: number;
    cpuUsedPercent: number | null;
    memoryAvailableGb: number;
    memoryTotalGb: number;
    diskFreeGb: number | null;
    pressure: Record<string, "none" | "elevated" | "severe">;
  };
};
export type EnvironmentLink = {
  environmentId: string;
  label: string;
  status: "reachable" | "unreachable" | "expired";
  access: string;
  expiresAt: string;
  lastError: string | null;
};
export type Environment = { environmentId: string; label: string; local: boolean; link?: EnvironmentLink };

export type Project = {
  id: string;
  title: string;
  workspaceRoot: string;
  pinned: boolean;
  archived: boolean;
  repositoryIdentity?: { canonicalKey?: string } | null;
  defaultModelSelection?: { instanceId?: string; model: string; options?: WireOptions } | null;
};

export type ThreadStatus =
  | "idle"
  | "preparing"
  | "queued"
  | "starting"
  | "running"
  | "waiting"
  | "completed"
  | "interrupted"
  | "failed"
  | "cancelled"
  | "rolled_back";

export type PullRequestRef = { repository?: string; number: number; url: string; state: string | null };

export type Thread = {
  threadId: string;
  projectId: string;
  title: string;
  link?: string;
  status: ThreadStatus | null;
  latestRunId: string | null;
  providerInstanceId: string;
  model: string;
  runtimeMode: RuntimeMode;
  interactionMode: "default" | "plan";
  pullRequests?: PullRequestRef[];
  openPullRequestCount?: number;
  settled: boolean;
  snoozed: boolean;
  snoozedUntil: string | null;
  pinned: boolean;
  itemCount?: number;
  createdAt: string;
  updatedAt: string;
};
export type ThreadSearchMatch = {
  threadId: string;
  projectId: string;
  title: string;
  link?: string;
  source: string;
};

export type Question = {
  id: string;
  header: string;
  question: string;
  options: { label: string; description: string; value?: string }[];
  multiSelect?: boolean;
  allowCustomAnswer?: boolean;
  initialAnswer?: string;
  required?: boolean;
};

export type ScheduledTask = {
  scheduledTaskId: string;
  title: string;
  prompt: string;
  enabled: boolean;
  projectId: string;
  boundThreadId: string | null;
  schedule: { type: string; everyMs?: number; timeOfDay?: string; weekdays?: number[]; runAt?: string };
  nextRunAt: string | null;
  lastRunStatus: unknown;
  blockedByPolicy?: string;
};

export type WorkflowRun = {
  runId: string;
  workflow: string;
  title: string;
  status: "running" | "waiting" | "paused" | "completed" | "stopped" | "skipped" | "cancelled";
  detail: string | null;
  result: unknown;
  tags?: string[];
  subject?: { kind: string; title: string; url: string | null };
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
};
export type WorkflowStep = {
  name: string;
  kind: string;
  status: "running" | "completed" | "failed";
  detail: string | null;
  threadId: string | null;
  environmentId: string | null;
  said: string | null;
  result: unknown;
  startedAt: string;
};
export type WorkflowQuestion = {
  runId: string;
  name: string;
  request: unknown;
  kind?: string;
  askedAt: string;
  thread: { threadId: string; environmentId: string | null } | null;
};
