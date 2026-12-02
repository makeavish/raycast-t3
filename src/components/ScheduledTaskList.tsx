import {
  Action,
  ActionPanel,
  Alert,
  Form,
  Icon,
  List,
  Keyboard,
  Toast,
  confirmAlert,
  open,
  showToast,
  useNavigation,
} from "@raycast/api";
import { useState } from "react";

import { relativeTime } from "../lib/format";
import { useEnvironments, useProjects, useT3 } from "../lib/hooks";
import { newNonce, requestKey } from "../lib/launch";
import { envArg, t3, threadUrl } from "../lib/t3";
import type { Environment, ScheduledTask } from "../lib/types";
import { ConnectionEmptyView } from "./ConnectionEmptyView";
import { runWithToast } from "./ThreadForms";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function describe(schedule: ScheduledTask["schedule"]): string {
  switch (schedule.type) {
    case "interval": {
      const minutes = Math.round((schedule.everyMs ?? 0) / 60000);
      return minutes % 60 === 0 ? `Every ${minutes / 60}h` : `Every ${minutes}m`;
    }
    case "fixed_time": {
      const days = schedule.weekdays?.length ? schedule.weekdays.map((day) => WEEKDAYS[day]).join(", ") : "Daily";
      return `${days} at ${schedule.timeOfDay ?? "?"}`;
    }
    case "once":
      return schedule.runAt ? `Once, ${new Date(schedule.runAt).toLocaleString()}` : "Once";
    case "webhook":
      return "On webhook";
    default:
      return schedule.type;
  }
}

type ListProps = { environmentId?: string; projectId?: string };

export function ScheduledTaskList(props: ListProps) {
  const { environments, localEnvironmentId, isLoading, error, revalidate } = useEnvironments();
  const [chosenEnvironmentId, setEnvironmentId] = useState(props.environmentId);
  const environmentId = chosenEnvironmentId ?? localEnvironmentId;
  if (environmentId === undefined) {
    if (error && !isLoading) {
      return (
        <List navigationTitle="Scheduled Tasks">
          <ConnectionEmptyView error={error} onRetry={revalidate} />
        </List>
      );
    }
    return <List isLoading />;
  }
  // Keyed so another machine's tasks never show under actions aimed at this one.
  return (
    <EnvironmentTasks
      key={environmentId}
      projectId={props.projectId}
      environmentId={environmentId}
      localEnvironmentId={localEnvironmentId}
      environments={environments}
      switchEnvironment={setEnvironmentId}
    />
  );
}

function EnvironmentTasks(
  props: ListProps & {
    environmentId: string;
    localEnvironmentId: string | undefined;
    environments: Environment[];
    switchEnvironment: (environmentId: string) => void;
  },
) {
  const { environmentId, localEnvironmentId, environments, switchEnvironment: setEnvironmentId } = props;
  const env = envArg(environmentId, localEnvironmentId);
  const { data, isLoading, revalidate } = useT3<{ tasks: ScheduledTask[] }>("list_scheduled_tasks", {
    ...env,
    ...(props.projectId ? { projectId: props.projectId } : {}),
  });
  const { projects } = useProjects(env);
  const projectTitle = (id: string) => projects.find((project) => project.id === id)?.title ?? "";

  const common = (
    <>
      <Action.Push
        title="New Scheduled Task"
        icon={Icon.Plus}
        shortcut={Keyboard.Shortcut.Common.New}
        target={<ScheduledTaskForm env={env} projectId={props.projectId} onDone={revalidate} />}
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

  return (
    <List isLoading={isLoading} navigationTitle="Scheduled Tasks" searchBarPlaceholder="Filter scheduled tasks">
      <List.EmptyView icon={Icon.Calendar} title="No scheduled tasks" actions={<ActionPanel>{common}</ActionPanel>} />
      {(data?.tasks ?? []).map((task) => (
        <List.Item
          key={task.scheduledTaskId}
          title={task.title}
          subtitle={props.projectId ? undefined : projectTitle(task.projectId)}
          icon={task.enabled ? Icon.Calendar : Icon.Pause}
          keywords={[task.prompt]}
          accessories={[
            ...(task.blockedByPolicy ? [{ icon: Icon.Lock, tooltip: task.blockedByPolicy }] : []),
            { tag: describe(task.schedule) },
            ...(task.enabled && task.nextRunAt
              ? [
                  {
                    text: relativeTime(task.nextRunAt),
                    tooltip: `Next run ${new Date(task.nextRunAt).toLocaleString()}`,
                  },
                ]
              : [{ text: task.enabled ? "" : "Paused" }]),
          ]}
          actions={
            <ActionPanel title={task.title}>
              <Action
                title="Run Now"
                icon={Icon.Play}
                onAction={async () => {
                  const run = await runWithToast("Task started", async () => {
                    const result = await t3<RunNowResult>("run_scheduled_task_now", {
                      ...env,
                      taskId: task.scheduledTaskId,
                    });
                    // A run that could not start still answers successfully, with no thread and its error.
                    if (!result?.threadId) throw new Error(result?.lastRunError ?? "The task did not start.");
                    return { threadId: result.threadId, link: result.link };
                  });
                  revalidate();
                  if (run) await open(threadUrl(run.value, environmentId));
                }}
              />
              {task.boundThreadId ? (
                <Action.Open
                  title="Open Its Thread"
                  icon={Icon.Window}
                  target={threadUrl({ threadId: task.boundThreadId }, environmentId)}
                />
              ) : null}
              <Action.Push
                title="Edit"
                icon={Icon.Pencil}
                shortcut={{ modifiers: ["cmd", "shift"], key: "e" }}
                target={<ScheduledTaskForm env={env} task={task} onDone={revalidate} />}
              />
              <Action
                title={task.enabled ? "Pause" : "Resume"}
                icon={task.enabled ? Icon.Pause : Icon.Play}
                shortcut={{ modifiers: ["cmd", "shift"], key: "p" }}
                onAction={async () => {
                  if (
                    await runWithToast(task.enabled ? "Paused" : "Resumed", () =>
                      t3("schedule_task", { ...env, scheduledTaskId: task.scheduledTaskId, enabled: !task.enabled }),
                    )
                  )
                    revalidate();
                }}
              />
              <Action
                title="Delete"
                icon={Icon.Trash}
                style={Action.Style.Destructive}
                shortcut={{ modifiers: ["ctrl"], key: "x" }}
                onAction={async () => {
                  const confirmed = await confirmAlert({
                    title: `Delete ${task.title}?`,
                    message: "It stops at once. Pause it instead to keep it.",
                    primaryAction: { title: "Delete", style: Alert.ActionStyle.Destructive },
                  });
                  if (!confirmed) return;
                  if (
                    await runWithToast("Deleted", () =>
                      t3("delete_scheduled_task", { ...env, scheduledTaskId: task.scheduledTaskId }),
                    )
                  )
                    revalidate();
                }}
              />
              <Action.CopyToClipboard title="Copy Prompt" content={task.prompt} />
              {common}
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

type RunNowResult = { threadId: string | null; link?: string; lastRunError?: string | null } | null;

type ScheduleType = "interval" | "fixed_time" | "once";

function ScheduledTaskForm(props: {
  env: Record<string, unknown>;
  projectId?: string;
  task?: ScheduledTask;
  onDone: () => void;
}) {
  const { pop } = useNavigation();
  const { projects, isLoading } = useProjects(props.env);
  const task = props.task;
  const initialType: ScheduleType =
    task?.schedule.type === "interval" || task?.schedule.type === "once" ? task.schedule.type : "fixed_time";
  const [type, setType] = useState<ScheduleType>(initialType);
  const editingWebhook = task?.schedule.type === "webhook";
  const [nonce] = useState(newNonce);
  return (
    <Form
      isLoading={isLoading}
      navigationTitle={task ? "Edit Scheduled Task" : "New Scheduled Task"}
      actions={
        <ActionPanel>
          <Action.SubmitForm<{
            title: string;
            projectId: string;
            prompt: string;
            everyMinutes: string;
            timeOfDay: string;
            weekdays: string[];
            runAt: Date | null;
          }>
            title={task ? "Save" : "Create"}
            onSubmit={async (values) => {
              const minutes = Number(values.everyMinutes);
              const problem = !values.prompt.trim()
                ? "Write a prompt"
                : !task && !values.projectId
                  ? "Pick a project"
                  : editingWebhook
                    ? undefined
                    : type === "interval" && !(Number.isInteger(minutes) && minutes >= 1)
                      ? "Every needs a whole number of minutes, at least 1"
                      : type === "once" && !(values.runAt && values.runAt.getTime() > Date.now())
                        ? "Pick a time in the future"
                        : type === "fixed_time" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(values.timeOfDay.trim())
                          ? "Time is 24-hour HH:MM, like 09:00"
                          : undefined;
              if (problem) {
                await showToast({ style: Toast.Style.Failure, title: problem });
                return;
              }
              const schedule = editingWebhook
                ? undefined
                : type === "interval"
                  ? { type, everyMs: minutes * 60000 }
                  : type === "once"
                    ? { type, runAt: values.runAt?.toISOString() }
                    : {
                        type,
                        timeOfDay: values.timeOfDay.trim(),
                        ...(values.weekdays.length > 0 ? { weekdays: values.weekdays.map(Number) } : {}),
                      };
              const save = {
                ...props.env,
                ...(task ? { scheduledTaskId: task.scheduledTaskId } : { projectId: values.projectId }),
                ...(values.title.trim() ? { title: values.title.trim() } : {}),
                prompt: values.prompt,
                ...(schedule ? { schedule } : {}),
              };
              // A double submit or a retry after a lost reply creates the task once.
              const ok = await runWithToast(task ? "Saved" : "Scheduled", () =>
                t3("schedule_task", { ...save, clientRequestId: requestKey(nonce, save) }),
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
      <Form.TextArea id="prompt" title="Prompt" defaultValue={task?.prompt} autoFocus />
      <Form.TextField id="title" title="Title" defaultValue={task?.title} placeholder="Optional" />
      {task ? null : (
        <Form.Dropdown id="projectId" title="Project" defaultValue={props.projectId}>
          {projects
            .filter((project) => !project.archived)
            .map((project) => (
              <Form.Dropdown.Item key={project.id} value={project.id} title={project.title} />
            ))}
        </Form.Dropdown>
      )}
      {editingWebhook ? (
        <Form.Description text="This task runs on a webhook. Change its trigger in T3 Code's settings." />
      ) : (
        <>
          <Form.Dropdown id="type" title="Runs" value={type} onChange={(next) => setType(next as ScheduleType)}>
            <Form.Dropdown.Item value="fixed_time" title="At a time of day" />
            <Form.Dropdown.Item value="interval" title="Every few minutes or hours" />
            <Form.Dropdown.Item value="once" title="Once" />
          </Form.Dropdown>
          {type === "interval" ? (
            <Form.TextField
              id="everyMinutes"
              title="Every (minutes)"
              defaultValue={task?.schedule.everyMs ? String(task.schedule.everyMs / 60000) : "60"}
            />
          ) : null}
          {type === "fixed_time" ? (
            <>
              <Form.TextField
                id="timeOfDay"
                title="Time"
                placeholder="09:00"
                defaultValue={task?.schedule.timeOfDay ?? "09:00"}
                info="24-hour time on the server's clock."
              />
              <Form.TagPicker
                id="weekdays"
                title="Days"
                placeholder="Every day"
                defaultValue={task?.schedule.weekdays?.map(String)}
              >
                {WEEKDAYS.map((day, index) => (
                  <Form.TagPicker.Item key={day} value={String(index)} title={day} />
                ))}
              </Form.TagPicker>
            </>
          ) : null}
          {type === "once" ? (
            <Form.DatePicker
              id="runAt"
              title="At"
              defaultValue={task?.schedule.runAt ? new Date(task.schedule.runAt) : undefined}
            />
          ) : null}
        </>
      )}
    </Form>
  );
}
