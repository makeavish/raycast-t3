import { Action, ActionPanel, Alert, Icon, Keyboard, List, Toast, confirmAlert, showToast } from "@raycast/api";
import { type ReactNode, useState } from "react";

import { isActive, relativeTime, statusIcon, statusLabel } from "../lib/format";
import { useEnvironments, useProjects, useScoped, useT3 } from "../lib/hooks";
import { envArg, t3, threadUrl } from "../lib/t3";
import type { Environment, Thread, ThreadSearchMatch } from "../lib/types";
import { ConnectionEmptyView } from "./ConnectionEmptyView";
import { QueueList } from "./QueueList";
import { StartThreadForm } from "./StartThreadForm";
import { ThreadConversation } from "./ThreadConversation";
import {
  AnswerQuestionsForm,
  ChangeModelForm,
  RenameThreadForm,
  SendMessageForm,
  SnoozeForm,
  runWithToast,
} from "./ThreadForms";

type View = "active" | "pinned" | "snoozed" | "settled";
const VIEWS: { id: View; title: string; args: Record<string, unknown> }[] = [
  { id: "active", title: "Active", args: { settled: false, snoozed: false } },
  { id: "pinned", title: "Pinned", args: {} },
  { id: "snoozed", title: "Snoozed", args: { snoozed: true } },
  { id: "settled", title: "Settled", args: { settled: true } },
];

type ListProps = { environmentId?: string; projectId?: string; projectTitle?: string };

export function ThreadList(props: ListProps) {
  const { environments, localEnvironmentId, isLoading, error, revalidate } = useEnvironments();
  const [chosenEnvironmentId, setEnvironmentId] = useState(props.environmentId);
  const environmentId = chosenEnvironmentId ?? localEnvironmentId;
  if (environmentId === undefined) {
    if (error && !isLoading) {
      return (
        <List navigationTitle="Threads">
          <ConnectionEmptyView error={error} onRetry={revalidate} />
        </List>
      );
    }
    return <List isLoading />;
  }
  // Keyed so another machine's rows never show under actions aimed at this one.
  return (
    <EnvironmentThreads
      key={environmentId}
      {...props}
      environmentId={environmentId}
      localEnvironmentId={localEnvironmentId}
      environments={environments}
      switchEnvironment={setEnvironmentId}
    />
  );
}

function EnvironmentThreads(
  props: ListProps & {
    environmentId: string;
    localEnvironmentId: string | undefined;
    environments: Environment[];
    switchEnvironment: (environmentId: string) => void;
  },
) {
  const { environments, localEnvironmentId, environmentId, switchEnvironment: setEnvironmentId } = props;
  const env = envArg(environmentId, localEnvironmentId);
  const [view, setView] = useState<View>("active");
  const [search, setSearch] = useState("");
  const [showingDetail, setShowingDetail] = useState(false);

  const scope = props.projectId ? { projectId: props.projectId } : { allProjects: true };
  const listed = useScoped(
    "threads",
    async (args: Record<string, unknown>, allPages: boolean) => {
      const threads: Thread[] = [];
      let cursor: number | null | undefined;
      // Pinned has no server filter, so it reads every page; other views show the newest 100.
      for (let page = 0; page < (allPages ? 20 : 1); page++) {
        const result = await t3<{ threads: Thread[]; nextCursor: number | null }>("t3_thread_list", {
          ...args,
          ...(cursor === undefined ? {} : { cursor }),
        });
        threads.push(...result.threads);
        cursor = result.nextCursor;
        if (cursor === null) break;
      }
      return { threads };
    },
    [{ ...env, ...scope, ...VIEWS.find((entry) => entry.id === view)?.args, limit: 100 }, view === "pinned"],
  );
  const searching = search.trim().length > 0;
  const searched = useT3<{ matches: ThreadSearchMatch[] }>(
    "t3_thread_search",
    { ...env, query: search.trim(), limit: 50, ...(props.projectId ? { projectId: props.projectId } : {}) },
    { execute: searching },
  );
  const { projects } = useProjects(env);
  const projectTitle = (id: string) => projects.find((project) => project.id === id)?.title ?? "";

  const threads = (listed.data?.threads ?? []).filter((thread) => view !== "pinned" || thread.pinned);
  const byId = new Map(threads.map((thread) => [thread.threadId, thread]));
  const environmentLabel = environments.find((entry) => entry.environmentId === environmentId)?.label;
  const refresh = () => {
    listed.revalidate();
    if (searching) searched.revalidate();
  };

  const environmentActions =
    environments.length > 1 ? (
      <ActionPanel.Submenu title="Switch Environment" icon={Icon.Desktop} shortcut={Keyboard.Shortcut.Common.Edit}>
        {environments.map((entry) => (
          <Action
            key={entry.environmentId}
            title={entry.local ? `${entry.label} (this server)` : entry.label}
            onAction={() => setEnvironmentId(entry.environmentId)}
          />
        ))}
      </ActionPanel.Submenu>
    ) : null;

  const common = (
    <>
      <Action.Push
        title="Start Thread"
        icon={Icon.Plus}
        shortcut={Keyboard.Shortcut.Common.New}
        target={
          <StartThreadForm
            preset={{
              ...(environmentId !== localEnvironmentId ? { environmentId } : {}),
              ...(props.projectId ? { projectId: props.projectId } : {}),
            }}
          />
        }
      />
      {environmentActions}
      <Action
        title="Refresh"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={refresh}
      />
    </>
  );

  const item = (thread: Thread) => (
    <List.Item
      key={thread.threadId}
      title={thread.title}
      subtitle={props.projectId ? undefined : projectTitle(thread.projectId)}
      icon={{ value: statusIcon(thread.status), tooltip: statusLabel(thread.status) }}
      keywords={[thread.model, projectTitle(thread.projectId)]}
      accessories={
        showingDetail
          ? undefined
          : [
              ...(thread.pinned ? [{ icon: Icon.Pin, tooltip: "Pinned" }] : []),
              ...(thread.openPullRequestCount
                ? [{ icon: Icon.Code, text: String(thread.openPullRequestCount), tooltip: "Open pull requests" }]
                : []),
              { tag: thread.model },
              { text: relativeTime(thread.updatedAt), tooltip: new Date(thread.updatedAt).toLocaleString() },
            ]
      }
      detail={
        <List.Item.Detail
          metadata={
            <List.Item.Detail.Metadata>
              <List.Item.Detail.Metadata.Label
                title="Status"
                text={statusLabel(thread.status)}
                icon={statusIcon(thread.status)}
              />
              <List.Item.Detail.Metadata.Label title="Project" text={projectTitle(thread.projectId)} />
              <List.Item.Detail.Metadata.Label title="Model" text={thread.model} />
              <List.Item.Detail.Metadata.Label title="Provider" text={thread.providerInstanceId} />
              <List.Item.Detail.Metadata.Label title="Permissions" text={thread.runtimeMode} />
              <List.Item.Detail.Metadata.Label title="Mode" text={thread.interactionMode} />
              {thread.snoozedUntil ? (
                <List.Item.Detail.Metadata.Label
                  title="Snoozed until"
                  text={new Date(thread.snoozedUntil).toLocaleString()}
                />
              ) : null}
              {(thread.pullRequests ?? []).map((pr) => (
                <List.Item.Detail.Metadata.Link
                  key={pr.url}
                  title={pr.state ? `Pull request (${pr.state})` : "Pull request"}
                  target={pr.url}
                  text={`${pr.repository ?? ""}#${pr.number}`}
                />
              ))}
              <List.Item.Detail.Metadata.Separator />
              <List.Item.Detail.Metadata.Label title="Created" text={new Date(thread.createdAt).toLocaleString()} />
              <List.Item.Detail.Metadata.Label title="Updated" text={new Date(thread.updatedAt).toLocaleString()} />
            </List.Item.Detail.Metadata>
          }
        />
      }
      actions={
        <ThreadActions
          env={env}
          environmentId={environmentId ?? ""}
          thread={thread}
          onChange={refresh}
          toggleDetail={() => setShowingDetail((shown) => !shown)}
          common={common}
        />
      }
    />
  );

  const title = [props.projectTitle, environments.length > 1 ? environmentLabel : undefined]
    .filter(Boolean)
    .join(" · ");
  return (
    <List
      isLoading={listed.isLoading || (searching && searched.isLoading)}
      isShowingDetail={showingDetail}
      navigationTitle={title ? `Threads · ${title}` : "Threads"}
      searchBarPlaceholder="Search threads by title, branch, PR or message"
      onSearchTextChange={setSearch}
      throttle
      searchBarAccessory={
        searching ? undefined : (
          <List.Dropdown tooltip="Show" value={view} onChange={(next) => setView(next as View)}>
            {VIEWS.map((entry) => (
              <List.Dropdown.Item key={entry.id} value={entry.id} title={entry.title} />
            ))}
          </List.Dropdown>
        )
      }
    >
      {searching ? (
        (searched.data?.matches ?? []).map((match) => {
          const known = byId.get(match.threadId);
          if (known) return item(known);
          const url = threadUrl(match, environmentId ?? localEnvironmentId ?? "");
          return (
            <List.Item
              key={match.threadId}
              title={match.title}
              subtitle={projectTitle(match.projectId)}
              accessories={[{ tag: `matched ${match.source}` }]}
              actions={
                <ActionPanel>
                  <Action.Open title="Open in T3 Code" icon={Icon.Window} target={url} />
                  <Action.Push
                    title="Show Conversation"
                    icon={Icon.Bubble}
                    target={<ThreadConversation env={env} threadId={match.threadId} url={url} />}
                  />
                  <Action.CopyToClipboard title="Copy Link" content={url} />
                  {common}
                </ActionPanel>
              }
            />
          );
        })
      ) : (
        <>
          <List.Section title="Needs attention">
            {threads.filter((thread) => thread.status === "waiting" || thread.status === "failed").map(item)}
          </List.Section>
          <List.Section title="Working">
            {threads
              .filter((thread) => ["running", "starting", "preparing", "queued"].includes(thread.status ?? ""))
              .map(item)}
          </List.Section>
          <List.Section title="Recent">
            {threads
              .filter(
                (thread) =>
                  !["waiting", "failed", "running", "starting", "preparing", "queued"].includes(thread.status ?? ""),
              )
              .map(item)}
          </List.Section>
        </>
      )}
      <List.EmptyView
        icon={Icon.Bubble}
        title={searching ? "No matching threads" : "No threads here"}
        actions={<ActionPanel>{common}</ActionPanel>}
      />
    </List>
  );
}

function ThreadActions(props: {
  env: Record<string, unknown>;
  environmentId: string;
  thread: Thread;
  onChange: () => void;
  toggleDetail: () => void;
  common: ReactNode;
}) {
  const { env, thread, onChange } = props;
  const url = threadUrl(thread, props.environmentId);
  const target = { env, thread, onDone: onChange };
  const organize = (action: string, done: string) => async () => {
    if (await runWithToast(done, () => t3("t3_thread_organize", { ...env, threadId: thread.threadId, action })))
      onChange();
  };
  const busy = isActive(thread.status) || thread.status === "waiting";
  return (
    <ActionPanel title={thread.title}>
      <ActionPanel.Section>
        <Action.Open title="Open in T3 Code" icon={Icon.Window} target={url} />
        <Action.Push
          title="Show Conversation"
          icon={Icon.Bubble}
          target={<ThreadConversation env={env} threadId={thread.threadId} url={url} />}
        />
        <Action.Push
          title="Send Message"
          icon={Icon.Message}
          shortcut={{ modifiers: ["cmd"], key: "m" }}
          target={<SendMessageForm {...target} />}
        />
        <Action.Push
          title="Answer Question"
          icon={Icon.QuestionMarkCircle}
          shortcut={{ modifiers: ["cmd", "shift"], key: "a" }}
          target={<AnswerQuestionsForm {...target} />}
        />
        {busy ? (
          <Action
            title="Interrupt"
            icon={Icon.Stop}
            shortcut={{ modifiers: ["cmd", "shift"], key: "." }}
            onAction={async () => {
              const result = await runWithToast("Interrupt sent", () =>
                t3<{ status: string }>("t3_thread_interrupt", { ...env, threadId: thread.threadId }),
              );
              if (result && result.value.status !== "interrupt_requested") {
                await showToast({
                  style: Toast.Style.Failure,
                  title:
                    result.value.status === "no_active_run"
                      ? "Nothing was running"
                      : `Turn already ${result.value.status}`,
                });
              }
              onChange();
            }}
          />
        ) : null}
        <Action
          title="Toggle Details"
          icon={Icon.Sidebar}
          shortcut={{ modifiers: ["cmd"], key: "d" }}
          onAction={props.toggleDetail}
        />
      </ActionPanel.Section>
      <ActionPanel.Section title="Organize">
        <Action
          title={thread.pinned ? "Unpin" : "Pin"}
          icon={Icon.Pin}
          shortcut={Keyboard.Shortcut.Common.Pin}
          onAction={organize(thread.pinned ? "unpin" : "pin", thread.pinned ? "Unpinned" : "Pinned")}
        />
        <Action
          title={thread.settled ? "Unsettle" : "Settle"}
          icon={Icon.CheckCircle}
          shortcut={{ modifiers: ["cmd", "shift"], key: "d" }}
          onAction={organize(thread.settled ? "unsettle" : "settle", thread.settled ? "Unsettled" : "Settled")}
        />
        {thread.snoozed ? (
          <Action title="Unsnooze" icon={Icon.Alarm} onAction={organize("unsnooze", "Unsnoozed")} />
        ) : (
          <ActionPanel.Submenu title="Snooze" icon={Icon.Alarm} shortcut={{ modifiers: ["cmd", "shift"], key: "z" }}>
            {[
              { title: "1 Hour", ms: 3_600_000 },
              { title: "4 Hours", ms: 4 * 3_600_000 },
              { title: "1 Day", ms: 86_400_000 },
              { title: "1 Week", ms: 7 * 86_400_000 },
            ].map((choice) => (
              <Action
                key={choice.title}
                title={choice.title}
                onAction={async () => {
                  const snoozedUntil = new Date(Date.now() + choice.ms).toISOString();
                  if (
                    await runWithToast("Snoozed", () =>
                      t3("t3_thread_organize", { ...env, threadId: thread.threadId, action: "snooze", snoozedUntil }),
                    )
                  )
                    onChange();
                }}
              />
            ))}
            <Action.Push title="Pick a Time…" target={<SnoozeForm {...target} />} />
          </ActionPanel.Submenu>
        )}
        <Action title="Mark Unread" icon={Icon.Eye} onAction={organize("mark_unread", "Marked unread")} />
        <Action.Push
          title="Rename"
          icon={Icon.Pencil}
          shortcut={{ modifiers: ["cmd", "shift"], key: "r" }}
          target={<RenameThreadForm {...target} />}
        />
        <Action
          title="Regenerate Title"
          icon={Icon.Wand}
          onAction={async () => {
            if (
              await runWithToast("Title regenerating", () =>
                t3("t3_thread_update", { ...env, threadId: thread.threadId, action: "regenerate_title" }),
              )
            )
              onChange();
          }}
        />
        <Action.Push title="Change Model" icon={Icon.Switch} target={<ChangeModelForm {...target} />} />
        <Action.Push title="Queued Messages" icon={Icon.List} target={<QueueList env={env} thread={thread} />} />
        <Action
          title="Archive"
          icon={Icon.Tray}
          style={Action.Style.Destructive}
          shortcut={{ modifiers: ["ctrl"], key: "x" }}
          onAction={async () => {
            const confirmed = await confirmAlert({
              title: "Archive this thread?",
              message: "You can unarchive it in T3 Code.",
              primaryAction: { title: "Archive", style: Alert.ActionStyle.Destructive },
            });
            if (confirmed) await organize("archive", "Archived")();
          }}
        />
      </ActionPanel.Section>
      <ActionPanel.Section>
        <Action.CopyToClipboard title="Copy Link" content={url} shortcut={Keyboard.Shortcut.Common.Copy} />
        <Action.CopyToClipboard title="Copy Thread ID" content={thread.threadId} />
        {props.common}
      </ActionPanel.Section>
    </ActionPanel>
  );
}
