import { createHash } from "node:crypto";

import { LocalStorage } from "@raycast/api";

import { rememberedPart } from "./preset";
import { envArg, origin, t3 } from "./t3";
import type { OptionValue, RuntimeMode } from "./types";

/** Everything about a new thread except its prompt; also the launch context of a saved Quicklink. */
export type ThreadPreset = {
  /** The server the preset was made on; a Quicklink refuses to run against another. */
  origin?: string;
  environmentId?: string;
  /** Absent: a new Scratch folder. */
  projectId?: string;
  instanceId?: string;
  model?: string;
  options?: Record<string, OptionValue>;
  /** Absent: the project's default mode. */
  runtimeMode?: RuntimeMode;
  plan?: boolean;
  /** Absent: the project's own default (its "new threads in a worktree" setting). */
  workspace?: "root" | "worktree";
  /** Required by `worktree`. */
  baseRef?: string;
};

const lastPresetKey = () => {
  const current = origin();
  return current ? `last-thread-preset:${current}` : undefined;
};

export async function lastPreset(): Promise<ThreadPreset | undefined> {
  const key = lastPresetKey();
  if (!key) return undefined;
  const raw = await LocalStorage.getItem<string>(key);
  if (!raw) return undefined;
  try {
    // Earlier versions saved the model and permissions too; only the location carries over.
    return rememberedPart(JSON.parse(raw) as ThreadPreset);
  } catch {
    return undefined;
  }
}

export async function rememberPreset(preset: ThreadPreset): Promise<void> {
  const targetOrigin = preset.origin ?? origin();
  if (!targetOrigin) return;
  await LocalStorage.setItem(`last-thread-preset:${targetOrigin}`, JSON.stringify(rememberedPart(preset)));
}

function titleFrom(prompt: string): string {
  const line = prompt.trim().split("\n")[0]?.trim() ?? "";
  return line.length === 0 ? "New thread" : line.length > 60 ? `${line.slice(0, 57)}…` : line;
}

export const newNonce = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * The same request from the same form gets the same id, so a retry after a lost reply or a double
 * submit returns the first thread instead of starting a second run. Changing anything makes a new one.
 */
export function requestKey(nonce: string, request: unknown): string {
  const digest = createHash("sha256").update(JSON.stringify(request)).digest("base64url").slice(0, 22);
  return `raycast-${nonce}-${digest}`;
}

export type LaunchedThread = { threadId: string; link?: string; projectId: string };

export async function launchThread(input: {
  preset: ThreadPreset;
  localEnvironmentId: string | undefined;
  prompt: string;
  title?: string;
  nonce: string;
}): Promise<LaunchedThread> {
  const { preset, prompt } = input;
  const title = input.title?.trim();
  const args = {
    ...envArg(preset.environmentId, input.localEnvironmentId),
    ...(preset.projectId ? { projectId: preset.projectId } : { scratch: true }),
    title: title || titleFrom(prompt),
    // A prompt's first line is a poor title; let T3 Code write one unless the user did.
    generateTitle: !title && prompt.trim().length > 0,
    ...(preset.model && preset.instanceId
      ? {
          modelSelection: {
            instanceId: preset.instanceId,
            model: preset.model,
            ...(preset.options && Object.keys(preset.options).length > 0 ? { options: preset.options } : {}),
          },
        }
      : {}),
    runtimeMode: preset.runtimeMode,
    interactionMode: preset.plan ? "plan" : "default",
    ...(preset.projectId && preset.workspace === "root" ? { workspaceStrategy: { type: "root" } } : {}),
    ...(preset.projectId && preset.workspace === "worktree"
      ? { workspaceStrategy: { type: "worktree", baseRef: preset.baseRef?.trim() } }
      : {}),
    ...(prompt.trim() ? { message: prompt } : {}),
  };
  return t3<LaunchedThread>(
    "t3_thread_launch",
    { ...args, clientRequestId: requestKey(input.nonce, args) },
    preset.origin ? { expectedOrigin: preset.origin } : undefined,
  );
}
