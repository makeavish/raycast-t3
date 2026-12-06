// What Start Thread carries from one run to the next. No Raycast imports, so unit tests can run it.

export type PresetLocation = { origin?: string; environmentId?: string; projectId?: string };

/**
 * Start Thread remembers only where the last thread ran: its server, machine and project. The model,
 * its options, permissions, plan mode and workspace are left out, so each new thread gets T3 Code's
 * own defaults (the project's, else Settings) unless they are picked in the form or a Quicklink.
 */
export function rememberedPart<T extends PresetLocation>(preset: T): PresetLocation {
  return {
    ...(preset.origin ? { origin: preset.origin } : {}),
    ...(preset.environmentId ? { environmentId: preset.environmentId } : {}),
    ...(preset.projectId ? { projectId: preset.projectId } : {}),
  };
}
