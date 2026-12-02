import {
  Action,
  ActionPanel,
  Detail,
  Form,
  Icon,
  Keyboard,
  Toast,
  getPreferenceValues,
  open,
  openExtensionPreferences,
  popToRoot,
  showToast,
} from "@raycast/api";
import { createDeeplink, showFailureToast } from "@raycast/utils";
import { useRef, useState } from "react";

import { useEnvironments, useProjects } from "../lib/hooks";
import { type LaunchedThread, type ThreadPreset, launchThread, newNonce, rememberPreset } from "../lib/launch";
import { LocalDisconnectedError, LocalServerNotRunningError, envArg, origin, reconnect, threadUrl } from "../lib/t3";
import { type RuntimeMode, optionsMap } from "../lib/types";
import {
  type ModelChoice,
  ModelDropdown,
  ModelOptionFields,
  allowedRuntimeModes,
  defaultModel,
  useModelCatalog,
} from "./ModelFields";

const SCRATCH = "";
const DEFAULT_MODE = "";

export function StartThreadForm(props: { preset?: ThreadPreset; prompt?: string }) {
  const preset = props.preset ?? {};
  const {
    environments,
    localEnvironmentId,
    isLoading: loadingEnvironments,
    error: envError,
    revalidate: revalidateEnvironments,
  } = useEnvironments();
  const [chosenEnvironmentId, setEnvironmentId] = useState(preset.environmentId);
  const environmentId = chosenEnvironmentId ?? localEnvironmentId;
  // A saved preset can name a machine that has since been unlinked; say so instead of launching elsewhere.
  const environmentKnown = environments.some((entry) => entry.environmentId === environmentId);
  const env = envArg(environmentId, localEnvironmentId);
  const ready = environmentKnown;

  const { projects, isLoading: loadingProjects } = useProjects(env, { execute: ready, keepPreviousData: false });
  const [projectId, setProjectId] = useState(preset.projectId ?? SCRATCH);
  const project = projects.find((entry) => entry.id === projectId);
  const projectMissing = projectId !== SCRATCH && !loadingProjects && !project;

  const catalog = useModelCatalog(env, ready);
  const [chosenModel, setChosenModel] = useState<ModelChoice | undefined>(
    preset.model ? { instanceId: preset.instanceId, model: preset.model, options: preset.options ?? {} } : undefined,
  );
  const projectDefault = project?.defaultModelSelection;
  const projectModel = projectDefault?.instanceId
    ? {
        instanceId: projectDefault.instanceId,
        model: projectDefault.model,
        options: optionsMap(projectDefault.options),
      }
    : undefined;
  const model = chosenModel ?? projectModel ?? defaultModel(catalog.providers);
  const provider = catalog.find(model).provider;

  const modes = allowedRuntimeModes(catalog.ceiling, provider);
  const [chosenMode, setChosenMode] = useState<RuntimeMode | typeof DEFAULT_MODE>(preset.runtimeMode ?? DEFAULT_MODE);
  // An explicit mode this sign-in or model cannot use blocks the launch; dropping it could broaden it.
  const modeUnavailable =
    chosenMode !== DEFAULT_MODE && catalog.loaded && !modes.some((mode) => mode.id === chosenMode);
  const runtimeMode = chosenMode === DEFAULT_MODE ? undefined : chosenMode;

  const [plan, setPlan] = useState(preset.plan ?? false);
  const [workspace, setWorkspace] = useState<"default" | "root" | "worktree">(preset.workspace ?? "default");
  const [baseRef, setBaseRef] = useState(preset.baseRef ?? "");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState(props.prompt ?? "");
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const [nonce] = useState(newNonce);
  const [formOrigin] = useState(origin);

  const current: ThreadPreset = {
    ...(formOrigin ? { origin: formOrigin } : {}),
    ...(environmentId && environmentId !== localEnvironmentId ? { environmentId } : {}),
    ...(projectId ? { projectId } : {}),
    ...(model.model ? { instanceId: model.instanceId, model: model.model, options: model.options } : {}),
    ...(runtimeMode ? { runtimeMode } : {}),
    ...(plan ? { plan } : {}),
    ...(projectId && workspace !== "default" ? { workspace } : {}),
    ...(projectId && workspace === "worktree" && baseRef.trim() ? { baseRef: baseRef.trim() } : {}),
  };
  const environmentLabel = environments.find((entry) => entry.environmentId === environmentId)?.label;
  const modelLabel = catalog.find(model).model?.label ?? model.model ?? "Default model";
  const quicklinkName = `Threadshuttle: ${modelLabel}${project ? ` in ${project.title}` : ""}${
    environments.length > 1 && environmentLabel ? ` on ${environmentLabel}` : ""
  }`;

  function blocker(): string | undefined {
    if (envError) return envError.message;
    const liveOrigin = origin();
    if (!liveOrigin) return "T3 Code isn't running on this Mac.";
    if (!formOrigin || liveOrigin !== formOrigin) {
      return "T3 Code's server changed since this form opened. Reopen Start Thread and try again.";
    }
    if (preset.origin && preset.origin !== liveOrigin) {
      return "This preset was saved for another server. Reopen Start Thread and try again.";
    }
    if (!environmentKnown) {
      return loadingEnvironments ? "Still connecting to T3 Code" : "That machine is not linked. Pick an environment.";
    }
    if (projectId && loadingProjects) return "Still loading projects";
    if (projectMissing) return "That project no longer exists. Pick a project.";
    if (!catalog.loaded) return "Still loading models";
    if (!model.model) return "Pick a model first";
    if (modeUnavailable) return "This model or sign-in cannot use those permissions. Pick others.";
    if (current.workspace === "worktree" && !current.baseRef) return "Name the base branch for the worktree";
    return undefined;
  }

  async function submit(openAfter: boolean) {
    if (inFlight.current) return;
    const problem = blocker();
    if (problem) {
      await showToast({ style: Toast.Style.Failure, title: problem });
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    const toast = await showToast({ style: Toast.Style.Animated, title: "Starting thread…" });
    let thread: LaunchedThread;
    try {
      thread = await launchThread({ preset: current, localEnvironmentId, prompt, title, nonce });
    } catch (error) {
      await toast.hide();
      await showFailureToast(error, {
        title: "Could not start the thread",
        ...(error instanceof LocalDisconnectedError
          ? {
              primaryAction: {
                title: "Reconnect to Local T3 Code",
                onAction: async () => {
                  await reconnect();
                  revalidateEnvironments();
                },
              },
            }
          : {}),
      });
      inFlight.current = false;
      setSubmitting(false);
      return;
    }
    // From here the thread exists; a later failure must not invite a second launch.
    const url = threadUrl(thread, environmentId ?? localEnvironmentId ?? "");
    toast.style = Toast.Style.Success;
    toast.title = prompt.trim() ? "Thread started" : "Thread created";
    toast.primaryAction = { title: "Open in T3 Code", onAction: () => open(url) };
    try {
      await rememberPreset(current);
      if (openAfter) await open(url);
      await popToRoot({ clearSearchBar: true });
    } catch (error) {
      await showFailureToast(error, {
        title: "Thread started, but Threadshuttle could not finish",
        primaryAction: { title: "Open in T3 Code", onAction: () => open(url) },
      });
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  if (environments.length === 0 && envError && !loadingEnvironments) {
    const disconnected = envError instanceof LocalDisconnectedError;
    const localStopped = envError instanceof LocalServerNotRunningError;
    return (
      <Detail
        navigationTitle="Start Thread"
        markdown={
          disconnected
            ? "# Disconnected from T3 Code\n\nLocal auto-sign-in is paused. Reconnect to resume using T3 Code on this Mac."
            : localStopped
              ? "# T3 Code isn't running on this Mac\n\nOpen T3 Code Desktop, or set a remote **Remote T3 Code Address (Optional)** in Extension Preferences."
              : `# Could not connect to T3 Code\n\n${envError.message}`
        }
        actions={
          <ActionPanel>
            {disconnected ? (
              <Action
                title="Reconnect to Local T3 Code"
                icon={Icon.Plug}
                onAction={async () => {
                  await reconnect();
                  revalidateEnvironments();
                }}
              />
            ) : null}
            {localStopped ? <Action.Open title="Open T3 Code" icon={Icon.Window} target="t3code://" /> : null}
            {!disconnected ? (
              <Action title="Retry" icon={Icon.ArrowClockwise} onAction={revalidateEnvironments} />
            ) : null}
            <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
          </ActionPanel>
        }
      />
    );
  }

  const { openAfterStart } = getPreferenceValues<Preferences>();
  return (
    <Form
      isLoading={submitting || loadingEnvironments || loadingProjects || catalog.isLoading}
      navigationTitle="Start Thread"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title={openAfterStart ? "Start and Open Thread" : "Start Thread"}
            icon={Icon.Play}
            onSubmit={() => submit(openAfterStart)}
          />
          <Action.SubmitForm
            title={openAfterStart ? "Start Without Opening" : "Start and Open Thread"}
            icon={Icon.ArrowNe}
            shortcut={{ modifiers: ["cmd", "shift"], key: "enter" }}
            onSubmit={() => submit(!openAfterStart)}
          />
          <Action.CreateQuicklink
            title="Save Settings as Quicklink"
            shortcut={Keyboard.Shortcut.Common.Save}
            quicklink={{ name: quicklinkName, link: createDeeplink({ command: "start-thread", context: current }) }}
          />
          <Action
            title="Refresh Models"
            icon={Icon.ArrowClockwise}
            shortcut={Keyboard.Shortcut.Common.Refresh}
            onAction={catalog.revalidate}
          />
        </ActionPanel>
      }
    >
      <Form.TextArea
        id="prompt"
        title="Prompt"
        placeholder="What should the agent do? Leave empty for an idle thread."
        value={prompt}
        onChange={setPrompt}
        autoFocus
        enableMarkdown
      />
      {environments.length > 1 || (environmentId && !environmentKnown && !loadingEnvironments) ? (
        <Form.Dropdown
          id="environment"
          title="Environment"
          value={environmentId ?? ""}
          onChange={(next) => {
            if (next === environmentId) return;
            // Projects and models differ per machine.
            setEnvironmentId(next);
            setProjectId(SCRATCH);
            setChosenModel(undefined);
          }}
        >
          {environmentId && !environmentKnown ? (
            <Form.Dropdown.Item value={environmentId} title="Unavailable machine" icon={Icon.Warning} />
          ) : null}
          {environments.map((entry) => (
            <Form.Dropdown.Item
              key={entry.environmentId}
              value={entry.environmentId}
              title={entry.local ? `${entry.label} (this server)` : entry.label}
              icon={entry.local || entry.link?.status === "reachable" ? Icon.Desktop : Icon.Warning}
            />
          ))}
        </Form.Dropdown>
      ) : null}
      <Form.Dropdown id="project" title="Project" value={projectId} onChange={setProjectId}>
        <Form.Dropdown.Item value={SCRATCH} title="Scratch (no project)" icon={Icon.Document} />
        {projectId !== SCRATCH && !project ? (
          <Form.Dropdown.Item
            value={projectId}
            title={projectMissing ? "Unavailable project" : "Loading…"}
            icon={projectMissing ? Icon.Warning : Icon.Folder}
          />
        ) : null}
        {projects
          .filter((entry) => !entry.archived)
          .toSorted((a, b) => Number(b.pinned) - Number(a.pinned))
          .map((entry) => (
            <Form.Dropdown.Item
              key={entry.id}
              value={entry.id}
              title={entry.title}
              icon={entry.pinned ? Icon.Pin : Icon.Folder}
              keywords={[entry.workspaceRoot]}
            />
          ))}
      </Form.Dropdown>
      <ModelDropdown catalog={catalog} value={model} onChange={setChosenModel} />
      <ModelOptionFields catalog={catalog} value={model} onChange={setChosenModel} />
      <Form.Dropdown
        id="runtimeMode"
        title="Permissions"
        value={chosenMode}
        error={modeUnavailable ? "Not available for this model or sign-in" : undefined}
        onChange={(next) => setChosenMode(next as RuntimeMode | typeof DEFAULT_MODE)}
        info="Capped by the access you granted Threadshuttle when signing in."
      >
        <Form.Dropdown.Item value={DEFAULT_MODE} title={project ? "Project default" : "Default"} />
        {modeUnavailable ? (
          <Form.Dropdown.Item value={chosenMode} title={`${chosenMode} (not available)`} icon={Icon.Warning} />
        ) : null}
        {modes.map((mode) => (
          <Form.Dropdown.Item key={mode.id} value={mode.id} title={mode.title} />
        ))}
      </Form.Dropdown>
      <Form.Checkbox id="plan" label="Plan mode" value={plan} onChange={setPlan} />
      {projectId ? (
        <>
          <Form.Dropdown
            id="workspace"
            title="Workspace"
            value={workspace}
            onChange={(next) => setWorkspace(next as typeof workspace)}
          >
            <Form.Dropdown.Item value="default" title="Project default" />
            <Form.Dropdown.Item value="root" title="Project folder" />
            <Form.Dropdown.Item value="worktree" title="New worktree" />
          </Form.Dropdown>
          {workspace === "worktree" ? (
            <Form.TextField
              id="baseRef"
              title="Base branch"
              placeholder="origin/main"
              value={baseRef}
              onChange={setBaseRef}
            />
          ) : null}
        </>
      ) : null}
      <Form.TextField
        id="title"
        title="Title"
        placeholder="Optional. T3 Code names it from the prompt."
        value={title}
        onChange={setTitle}
      />
    </Form>
  );
}
