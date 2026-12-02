import { useCachedPromise } from "@raycast/utils";
import type { DependencyList } from "react";

import { isToolMissing } from "./mcp";
import { cacheScope, t3 } from "./t3";
import type { Capabilities, Environment, EnvironmentInfo, EnvironmentLink, Project } from "./types";

type Options = { execute?: boolean; keepPreviousData?: boolean };

/**
 * useCachedPromise keyed by the server and sign-in. Each result records the sign-in it was read
 * under and is hidden once that sign-in ends, even where `keepPreviousData` would carry it over.
 */
export function useScoped<Args extends DependencyList, T>(
  /** Names the read in the cache key; every caller shares this one useCachedPromise function. */
  name: string,
  fetch: (...args: Args) => Promise<T>,
  args: Args,
  options: Options = {},
) {
  const scope = cacheScope();
  const result = useCachedPromise(
    async (readScope: string, _name: string, json: string) => ({
      scope: readScope,
      value: await fetch(...(JSON.parse(json) as Args)),
    }),
    [scope, name, JSON.stringify(args)],
    { keepPreviousData: options.keepPreviousData ?? true, execute: options.execute ?? true },
  );
  return { ...result, data: result.data?.scope === scope ? result.data.value : undefined };
}

/**
 * A cached tool call: lists open instantly from the last result, then refresh. The cache key
 * includes the server and sign-in, so neither another server nor a signed-out session shows here.
 */
export function useT3<T>(tool: string, args: Record<string, unknown> = {}, options: Options = {}) {
  return useScoped(tool, (input: Record<string, unknown>) => t3<T>(tool, input), [args], options);
}

/** This server plus its linked environments (Settings → Labs → Linked environments). */
export function useEnvironments() {
  const result = useScoped(
    "environments",
    async () => {
      const [local, links] = await Promise.all([
        t3<EnvironmentInfo>("t3_environment_read"),
        t3<{ links: EnvironmentLink[] }>("t3_environment_links").catch((error: unknown) => {
          // Hidden while linked environments are off.
          if (isToolMissing(error)) return { links: [] };
          throw error;
        }),
      ]);
      const environments: Environment[] = [
        { environmentId: local.environmentId, label: local.label, local: true },
        ...links.links.map((link) => ({
          environmentId: link.environmentId,
          label: link.label,
          local: false,
          link,
        })),
      ];
      return { local, environments };
    },
    [],
  );
  return {
    ...result,
    localEnvironmentId: result.data?.local.environmentId,
    environments: result.data?.environments ?? [],
  };
}

type WireProject = Omit<Project, "pinned" | "archived"> & { pinnedAt?: string | null; archivedAt?: string | null };

export function useProjects(env: Record<string, unknown>, options: Options = {}) {
  const result = useScoped(
    "projects",
    async (args: Record<string, unknown>) => {
      // The server pages at 100; a missing project must mean deleted, not past the first page.
      const projects: WireProject[] = [];
      let cursor: number | null | undefined;
      for (let page = 0; page < 50 && cursor !== null; page++) {
        const result = await t3<{ projects: WireProject[]; nextCursor: number | null }>("t3_project_list", {
          ...args,
          limit: 100,
          ...(cursor === undefined ? {} : { cursor }),
        });
        projects.push(...result.projects);
        cursor = result.nextCursor;
      }
      return { projects };
    },
    [env],
    options,
  );
  const projects: Project[] = (result.data?.projects ?? []).map((project) => ({
    ...project,
    pinned: Boolean(project.pinnedAt),
    archived: Boolean(project.archivedAt),
  }));
  return { ...result, projects };
}

export function useCapabilities(env: Record<string, unknown>, search: string, options: Options = {}) {
  return useT3<Capabilities>(
    "orchestrator_capabilities",
    { ...env, ...(search.trim() ? { search: search.trim() } : {}) },
    options,
  );
}
