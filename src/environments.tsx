import {
  Action,
  ActionPanel,
  Alert,
  Color,
  Icon,
  Keyboard,
  List,
  Toast,
  confirmAlert,
  popToRoot,
  showToast,
} from "@raycast/api";

import { ConnectionEmptyView } from "./components/ConnectionEmptyView";
import { ProjectList } from "./components/ProjectList";
import { ScheduledTaskList } from "./components/ScheduledTaskList";
import { StartThreadForm } from "./components/StartThreadForm";
import { ThreadList } from "./components/ThreadList";
import { WorkflowList } from "./components/WorkflowList";
import { relativeTime } from "./lib/format";
import { useEnvironments, useScoped } from "./lib/hooks";
import { envArg, isLocalMode, serverDisplayOrigin, signOut, t3 } from "./lib/t3";
import type { Environment, EnvironmentInfo } from "./lib/types";

const PRESSURE_COLOR: Record<string, Color> = { none: Color.Green, elevated: Color.Yellow, severe: Color.Red };
const amount = (value: number | null, unit: string) => (value === null ? "Unavailable" : `${value}${unit}`);

export default function Command() {
  const { environments, localEnvironmentId, isLoading, error, revalidate } = useEnvironments();
  // Each machine's load, read through this server for linked ones.
  const details = useScoped(
    "machine-details",
    async (ids: string[], local: string | undefined) =>
      Object.fromEntries(
        await Promise.all(
          ids.map(async (id) => [
            id,
            await t3<EnvironmentInfo>("t3_environment_read", envArg(id, local)).catch((error: unknown) =>
              error instanceof Error ? error.message : String(error),
            ),
          ]),
        ),
      ) as Record<string, EnvironmentInfo | string>,
    [environments.map((entry) => entry.environmentId), localEnvironmentId],
    { execute: environments.length > 0, keepPreviousData: false },
  );

  return (
    <List
      isLoading={isLoading || details.isLoading}
      isShowingDetail={environments.length > 0}
      navigationTitle="Environments"
    >
      {environments.length === 0 && error ? <ConnectionEmptyView error={error} onRetry={revalidate} /> : null}
      {environments.map((environment) => (
        <EnvironmentItem
          key={environment.environmentId}
          environment={environment}
          read={details.data?.[environment.environmentId]}
          localEnvironmentId={localEnvironmentId}
          refresh={() => {
            revalidate();
            details.revalidate();
          }}
        />
      ))}
    </List>
  );
}

function EnvironmentItem(props: {
  environment: Environment;
  /** The machine's details, or why they could not be read. */
  read: EnvironmentInfo | string | undefined;
  localEnvironmentId: string | undefined;
  refresh: () => void;
}) {
  const { environment, read } = props;
  const info = typeof read === "string" ? undefined : read;
  const id = environment.environmentId;
  const preset = environment.local ? {} : { environmentId: id };
  const status = environment.local ? "This server" : (environment.link?.status ?? "");
  return (
    <List.Item
      title={environment.label}
      icon={environment.local || environment.link?.status === "reachable" ? Icon.Desktop : Icon.Warning}
      accessories={[{ text: status }]}
      detail={
        <List.Item.Detail
          metadata={
            <List.Item.Detail.Metadata>
              <List.Item.Detail.Metadata.Label title="Name" text={environment.label} />
              {environment.local ? (
                <List.Item.Detail.Metadata.Label title="Address" text={serverDisplayOrigin()} />
              ) : null}
              {typeof read === "string" ? <List.Item.Detail.Metadata.Label title="Unreachable" text={read} /> : null}
              {info?.serverVersion ? (
                <List.Item.Detail.Metadata.Label title="Version" text={info.serverVersion} />
              ) : null}
              {info?.platform ? (
                <List.Item.Detail.Metadata.Label title="Platform" text={`${info.platform.os} ${info.platform.arch}`} />
              ) : null}
              {environment.link ? (
                <>
                  <List.Item.Detail.Metadata.Label title="Link" text={environment.link.status} />
                  <List.Item.Detail.Metadata.Label title="Agents may" text={environment.link.access} />
                  <List.Item.Detail.Metadata.Label
                    title="Link expires"
                    text={relativeTime(environment.link.expiresAt)}
                  />
                  {environment.link.lastError ? (
                    <List.Item.Detail.Metadata.Label title="Last error" text={environment.link.lastError} />
                  ) : null}
                </>
              ) : null}
              {info?.machine ? (
                <>
                  <List.Item.Detail.Metadata.Separator />
                  <List.Item.Detail.Metadata.Label
                    title="CPU"
                    text={`${amount(info.machine.cpuUsedPercent, "%")} of ${info.machine.cpuCount} cores`}
                  />
                  <List.Item.Detail.Metadata.Label
                    title="Memory free"
                    text={`${info.machine.memoryAvailableGb} of ${info.machine.memoryTotalGb} GB`}
                  />
                  <List.Item.Detail.Metadata.Label title="Disk free" text={amount(info.machine.diskFreeGb, " GB")} />
                  <List.Item.Detail.Metadata.TagList title="Pressure">
                    {Object.entries(info.machine.pressure).map(([kind, level]) => (
                      <List.Item.Detail.Metadata.TagList.Item
                        key={kind}
                        text={`${kind}: ${level}`}
                        color={PRESSURE_COLOR[level] ?? Color.SecondaryText}
                      />
                    ))}
                  </List.Item.Detail.Metadata.TagList>
                </>
              ) : null}
            </List.Item.Detail.Metadata>
          }
        />
      }
      actions={
        <ActionPanel title={environment.label}>
          <Action.Push title="Start Thread Here" icon={Icon.Plus} target={<StartThreadForm preset={preset} />} />
          <Action.Push
            title="Threads"
            icon={Icon.Bubble}
            shortcut={{ modifiers: ["cmd"], key: "t" }}
            target={<ThreadList environmentId={id} />}
          />
          <Action.Push
            title="Projects"
            icon={Icon.Folder}
            shortcut={{ modifiers: ["cmd", "shift"], key: "p" }}
            target={<ProjectList environmentId={id} />}
          />
          <Action.Push title="Scheduled Tasks" icon={Icon.Calendar} target={<ScheduledTaskList environmentId={id} />} />
          {/* Workflows run only on the server Raycast is signed in to; the tool cannot reach linked machines. */}
          {environment.local ? <Action.Push title="Workflows" icon={Icon.Bolt} target={<WorkflowList />} /> : null}
          <Action.CopyToClipboard title="Copy Environment ID" content={id} />
          <Action
            title="Refresh"
            icon={Icon.ArrowClockwise}
            shortcut={Keyboard.Shortcut.Common.Refresh}
            onAction={props.refresh}
          />
          {environment.local ? (
            <Action
              title={isLocalMode() ? "Disconnect from T3 Code" : "Sign out"}
              icon={Icon.Logout}
              style={Action.Style.Destructive}
              onAction={async () => {
                const local = isLocalMode();
                const confirmed = await confirmAlert({
                  title: local ? "Disconnect from T3 Code?" : "Sign out of T3 Code?",
                  message: local
                    ? "Threadshuttle revokes its current sign-in and pauses local auto-sign-in until you reconnect."
                    : "Threadshuttle forgets and revokes its sign-in. The next command asks you to approve it again.",
                  primaryAction: { title: local ? "Disconnect" : "Sign Out", style: Alert.ActionStyle.Destructive },
                });
                if (!confirmed) return;
                const revoked = await signOut();
                await showToast({
                  style: revoked ? Toast.Style.Success : Toast.Style.Failure,
                  title: revoked
                    ? local
                      ? "Disconnected from T3 Code"
                      : "Signed out"
                    : local
                      ? "Disconnected locally only"
                      : "Signed out here only",
                  message: revoked
                    ? local
                      ? "Local auto-sign-in is paused until you reconnect."
                      : undefined
                    : local
                      ? "Local auto-sign-in is paused until you reconnect. Also revoke in Settings → Sharing & access."
                      : "Revoke the sign-in in Settings → Sharing & access.",
                });
                // Leave the command: refreshing would prompt or show the disconnected state immediately.
                await popToRoot({ clearSearchBar: true });
              }}
            />
          ) : null}
        </ActionPanel>
      }
    />
  );
}
