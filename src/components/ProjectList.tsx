import { Action, ActionPanel, Alert, Form, Icon, List, confirmAlert, useNavigation, Keyboard } from "@raycast/api";
import { useState } from "react";

import { useEnvironments, useProjects } from "../lib/hooks";
import { envArg, t3 } from "../lib/t3";
import type { Environment, Project } from "../lib/types";
import { ConnectionEmptyView } from "./ConnectionEmptyView";
import { ScheduledTaskList } from "./ScheduledTaskList";
import { StartThreadForm } from "./StartThreadForm";
import { ThreadList } from "./ThreadList";
import { runWithToast } from "./ThreadForms";

export function ProjectList(props: { environmentId?: string }) {
  const { environments, localEnvironmentId, isLoading, error, revalidate } = useEnvironments();
  const [chosenEnvironmentId, setEnvironmentId] = useState(props.environmentId);
  const environmentId = chosenEnvironmentId ?? localEnvironmentId;
  if (environmentId === undefined) {
    if (error && !isLoading) {
      return (
        <List navigationTitle="Projects">
          <ConnectionEmptyView error={error} onRetry={revalidate} />
        </List>
      );
    }
    return <List isLoading />;
  }
  // Keyed so another machine's projects never show under actions aimed at this one.
  return (
    <EnvironmentProjects
      key={environmentId}
      environmentId={environmentId}
      localEnvironmentId={localEnvironmentId}
      environments={environments}
      switchEnvironment={setEnvironmentId}
    />
  );
}

function EnvironmentProjects(props: {
  environmentId: string;
  localEnvironmentId: string | undefined;
  environments: Environment[];
  switchEnvironment: (environmentId: string) => void;
}) {
  const { environmentId, localEnvironmentId, environments, switchEnvironment: setEnvironmentId } = props;
  const env = envArg(environmentId, localEnvironmentId);
  const { projects, isLoading, revalidate } = useProjects(env);
  const [showArchived, setShowArchived] = useState(false);
  const preset = environmentId !== localEnvironmentId ? { environmentId } : {};
  const environmentLabel = environments.find((entry) => entry.environmentId === environmentId)?.label;

  const update = (project: Project, fields: Record<string, unknown>, done: string) => async () => {
    const ok = await runWithToast(done, () => t3("t3_project_update", { ...env, projectId: project.id, ...fields }));
    if (ok) revalidate();
    return ok !== undefined;
  };

  const common = (
    <>
      <Action.Push
        title="New Project"
        icon={Icon.NewFolder}
        shortcut={Keyboard.Shortcut.Common.New}
        target={<NewProjectForm env={env} onDone={revalidate} />}
      />
      <Action.Push
        title="Clone Repository"
        icon={Icon.Download}
        shortcut={{ modifiers: ["cmd", "shift"], key: "n" }}
        target={<CloneProjectForm env={env} onDone={revalidate} />}
      />
      <Action
        title={showArchived ? "Hide Archived" : "Show Archived"}
        icon={Icon.Tray}
        onAction={() => setShowArchived((shown) => !shown)}
      />
      {environments.length > 1 ? (
        <ActionPanel.Submenu title="Switch Environment" icon={Icon.Desktop} shortcut={Keyboard.Shortcut.Common.Edit}>
          {environments.map((entry) => (
            <Action
              key={entry.environmentId}
              title={entry.local ? `${entry.label} (this server)` : entry.label}
              onAction={() => setEnvironmentId(entry.environmentId)}
            />
          ))}
        </ActionPanel.Submenu>
      ) : null}
      <Action
        title="Refresh"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={revalidate}
      />
    </>
  );

  const visible = projects
    .filter((project) => showArchived || !project.archived)
    .toSorted((a, b) => Number(b.pinned) - Number(a.pinned));
  return (
    <List
      isLoading={isLoading}
      navigationTitle={environments.length > 1 && environmentLabel ? `Projects · ${environmentLabel}` : "Projects"}
      searchBarPlaceholder="Filter projects"
    >
      <List.EmptyView icon={Icon.Folder} title="No projects" actions={<ActionPanel>{common}</ActionPanel>} />
      {visible.map((project) => (
        <List.Item
          key={project.id}
          title={project.title}
          subtitle={project.repositoryIdentity?.canonicalKey ?? undefined}
          icon={project.pinned ? Icon.Pin : project.archived ? Icon.Tray : Icon.Folder}
          keywords={[project.workspaceRoot]}
          accessories={[{ text: project.workspaceRoot, tooltip: project.workspaceRoot }]}
          actions={
            <ActionPanel title={project.title}>
              <ActionPanel.Section>
                <Action.Push
                  title="Start Thread Here"
                  icon={Icon.Plus}
                  target={<StartThreadForm preset={{ ...preset, projectId: project.id }} />}
                />
                <Action.Push
                  title="Show Threads"
                  icon={Icon.Bubble}
                  shortcut={{ modifiers: ["cmd"], key: "t" }}
                  target={
                    <ThreadList environmentId={environmentId} projectId={project.id} projectTitle={project.title} />
                  }
                />
                <Action.Push
                  title="Scheduled Tasks"
                  icon={Icon.Calendar}
                  target={<ScheduledTaskList environmentId={environmentId} projectId={project.id} />}
                />
              </ActionPanel.Section>
              <ActionPanel.Section title="Manage">
                <Action.Push
                  title="Rename"
                  icon={Icon.Pencil}
                  shortcut={{ modifiers: ["cmd", "shift"], key: "r" }}
                  target={
                    <TextForm
                      title="Rename Project"
                      field="Title"
                      initial={project.title}
                      onSubmit={(title) => update(project, { title }, "Renamed")()}
                    />
                  }
                />
                <Action
                  title={project.pinned ? "Unpin" : "Pin"}
                  icon={Icon.Pin}
                  shortcut={{ modifiers: ["cmd", "shift"], key: "p" }}
                  onAction={update(project, { pinned: !project.pinned }, project.pinned ? "Unpinned" : "Pinned")}
                />
                <Action
                  title={project.archived ? "Unarchive" : "Archive"}
                  icon={Icon.Tray}
                  onAction={update(
                    project,
                    { archived: !project.archived },
                    project.archived ? "Unarchived" : "Archived",
                  )}
                />
                <Action
                  title="Remove Project"
                  icon={Icon.Trash}
                  style={Action.Style.Destructive}
                  shortcut={{ modifiers: ["ctrl"], key: "x" }}
                  onAction={async () => {
                    const confirmed = await confirmAlert({
                      title: `Remove ${project.title}?`,
                      message: "T3 Code forgets the project and its threads. The folder on disk stays.",
                      primaryAction: { title: "Remove", style: Alert.ActionStyle.Destructive },
                    });
                    if (!confirmed) return;
                    if (
                      await runWithToast("Project removed", () =>
                        t3("t3_project_delete", { ...env, projectId: project.id, force: true }),
                      )
                    )
                      revalidate();
                  }}
                />
              </ActionPanel.Section>
              <ActionPanel.Section>
                <Action.CopyToClipboard title="Copy Path" content={project.workspaceRoot} />
                <Action.CopyToClipboard title="Copy Project ID" content={project.id} />
                {common}
              </ActionPanel.Section>
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

function TextForm(props: {
  title: string;
  field: string;
  initial?: string;
  onSubmit: (value: string) => Promise<boolean>;
}) {
  const { pop } = useNavigation();
  return (
    <Form
      navigationTitle={props.title}
      actions={
        <ActionPanel>
          <Action.SubmitForm<{ value: string }>
            title="Save"
            onSubmit={async ({ value }) => {
              if (!value.trim()) return;
              if (await props.onSubmit(value.trim())) pop();
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextField id="value" title={props.field} defaultValue={props.initial} autoFocus />
    </Form>
  );
}

function NewProjectForm(props: { env: Record<string, unknown>; onDone: () => void }) {
  const { pop } = useNavigation();
  return (
    <Form
      navigationTitle="New Project"
      actions={
        <ActionPanel>
          <Action.SubmitForm<{ title: string; workspaceRoot: string; create: boolean }>
            title="Create Project"
            onSubmit={async (values) => {
              if (!values.title.trim()) return;
              const root = values.workspaceRoot.trim();
              const ok = await runWithToast("Project created", () =>
                t3("t3_project_create", {
                  ...props.env,
                  title: values.title.trim(),
                  ...(root ? { workspaceRoot: root, createWorkspaceRootIfMissing: values.create } : {}),
                }),
              );
              if (ok) {
                props.onDone();
                pop();
              }
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextField id="title" title="Name" autoFocus />
      <Form.TextField
        id="workspaceRoot"
        title="Folder"
        placeholder="/path/on/the/server — empty makes a new git repo"
        info="A path on the machine running T3 Code, not this Mac."
      />
      <Form.Checkbox id="create" label="Create the folder if it is missing" defaultValue />
    </Form>
  );
}

function CloneProjectForm(props: { env: Record<string, unknown>; onDone: () => void }) {
  const { pop } = useNavigation();
  return (
    <Form
      navigationTitle="Clone Repository"
      actions={
        <ActionPanel>
          <Action.SubmitForm<{ repository: string; destinationPath: string; title: string }>
            title="Clone and Add Project"
            onSubmit={async (values) => {
              const repository = values.repository.trim();
              const destinationPath = values.destinationPath.trim();
              if (!repository || !destinationPath) return;
              const isUrl = /^(https?:\/\/|git@|ssh:\/\/)/.test(repository);
              const ok = await runWithToast("Repository cloned", async () => {
                const cloned = await t3<{ cwd: string }>("t3_project_clone", {
                  ...props.env,
                  destinationPath,
                  ...(isUrl ? { remoteUrl: repository } : { repository }),
                });
                await t3("t3_project_create", {
                  ...props.env,
                  title:
                    values.title.trim() ||
                    repository
                      .split("/")
                      .pop()
                      ?.replace(/\.git$/, "") ||
                    "Project",
                  workspaceRoot: cloned.cwd,
                });
              });
              if (ok) {
                props.onDone();
                pop();
              }
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextField id="repository" title="Repository" placeholder="owner/name or a clone URL" autoFocus />
      <Form.TextField
        id="destinationPath"
        title="Destination"
        placeholder="/path/on/the/server/name"
        info="A new or empty folder on the machine running T3 Code."
      />
      <Form.TextField id="title" title="Project name" placeholder="Optional" />
    </Form>
  );
}
