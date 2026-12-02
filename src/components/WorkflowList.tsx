import {
  Action,
  ActionPanel,
  Alert,
  Color,
  Detail,
  Form,
  Icon,
  List,
  confirmAlert,
  useNavigation,
  Keyboard,
} from "@raycast/api";
import { useState } from "react";

import { relativeTime } from "../lib/format";
import { useEnvironments, useT3 } from "../lib/hooks";
import { newNonce, requestKey } from "../lib/launch";
import { t3, threadUrl } from "../lib/t3";
import type { WorkflowQuestion, WorkflowRun, WorkflowStep } from "../lib/types";
import { ConnectionEmptyView } from "./ConnectionEmptyView";
import { runWithToast } from "./ThreadForms";

type Filter = "open" | WorkflowRun["status"];
const OPEN: WorkflowRun["status"][] = ["running", "waiting", "paused"];
const STATUS_COLOR: Record<WorkflowRun["status"], Color> = {
  running: Color.Blue,
  waiting: Color.Orange,
  paused: Color.Yellow,
  completed: Color.Green,
  stopped: Color.Red,
  skipped: Color.SecondaryText,
  cancelled: Color.SecondaryText,
};

/** Runs on the signed-in server only: `t3_workflow` takes no environment. */
export function WorkflowList() {
  const {
    localEnvironmentId,
    isLoading: loadingEnvironments,
    error: envError,
    revalidate: revalidateEnvironments,
  } = useEnvironments();
  const environmentId = localEnvironmentId ?? "";
  const ready = localEnvironmentId !== undefined;
  const [filter, setFilter] = useState<Filter>("open");
  const runs = useT3<{ runs?: WorkflowRun[] }>(
    "t3_workflow",
    { action: "list", ...(filter === "open" ? {} : { status: filter }) },
    { execute: ready },
  );
  const questions = useT3<{ questions?: WorkflowQuestion[] }>(
    "t3_workflow",
    { action: "questions" },
    { execute: ready },
  );
  if (!ready && envError && !loadingEnvironments) {
    return (
      <List navigationTitle="Workflows">
        <ConnectionEmptyView error={envError} onRetry={revalidateEnvironments} />
      </List>
    );
  }
  const refresh = () => {
    revalidateEnvironments();
    runs.revalidate();
    questions.revalidate();
  };
  const shown = (runs.data?.runs ?? []).filter((run) => filter !== "open" || OPEN.includes(run.status));
  const start = (
    <Action.Push
      title="Start Workflow"
      icon={Icon.Play}
      shortcut={Keyboard.Shortcut.Common.New}
      target={<StartWorkflowForm onDone={refresh} />}
    />
  );
  const refreshAction = (
    <Action title="Refresh" icon={Icon.ArrowClockwise} shortcut={Keyboard.Shortcut.Common.Refresh} onAction={refresh} />
  );
  return (
    <List
      isLoading={runs.isLoading || questions.isLoading}
      navigationTitle="Workflows"
      searchBarPlaceholder="Filter runs"
      searchBarAccessory={
        <List.Dropdown tooltip="Runs" value={filter} onChange={(next) => setFilter(next as Filter)}>
          <List.Dropdown.Item value="open" title="Open" />
          {Object.keys(STATUS_COLOR).map((status) => (
            <List.Dropdown.Item key={status} value={status} title={status.charAt(0).toUpperCase() + status.slice(1)} />
          ))}
        </List.Dropdown>
      }
    >
      <List.EmptyView
        icon={Icon.Bolt}
        title={runs.error ? "Workflows unavailable" : "No workflow runs"}
        description={runs.error?.message}
        actions={
          <ActionPanel>
            {start}
            {refreshAction}
          </ActionPanel>
        }
      />
      <List.Section title="Questions">
        {(questions.data?.questions ?? []).map((question) => (
          <List.Item
            key={`${question.runId}:${question.name}`}
            icon={{ source: Icon.QuestionMarkCircle, tintColor: Color.Orange }}
            title={questionTitle(question)}
            subtitle={question.kind}
            accessories={[{ text: relativeTime(question.askedAt) }]}
            actions={
              <ActionPanel>
                <Action.Push
                  title="Answer"
                  icon={Icon.Reply}
                  target={<AnswerWorkflowForm question={question} onDone={refresh} />}
                />
                {question.thread ? (
                  <Action.Open
                    title="Open Its Thread"
                    icon={Icon.Window}
                    target={threadUrl(
                      { threadId: question.thread.threadId },
                      question.thread.environmentId ?? environmentId,
                    )}
                  />
                ) : null}
                <Action
                  title="Withdraw Question"
                  icon={Icon.XMarkCircle}
                  style={Action.Style.Destructive}
                  onAction={async () => {
                    const confirmed = await confirmAlert({
                      title: "Withdraw this question?",
                      message: "The run carries on as if nobody answered in time.",
                      primaryAction: { title: "Withdraw", style: Alert.ActionStyle.Destructive },
                    });
                    if (!confirmed) return;
                    if (
                      await runWithToast("Question withdrawn", () =>
                        t3("t3_workflow", { action: "withdraw", runId: question.runId, wait: question.name }),
                      )
                    )
                      refresh();
                  }}
                />
                {refreshAction}
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
      <List.Section title="Runs">
        {shown.map((run) => (
          <List.Item
            key={run.runId}
            title={run.title || run.workflow}
            subtitle={run.title ? run.workflow : undefined}
            keywords={[run.workflow, ...(run.tags ?? []), run.subject?.title ?? ""]}
            icon={{ source: Icon.Bolt, tintColor: STATUS_COLOR[run.status] }}
            accessories={[
              ...(run.detail ? [{ icon: Icon.Info, tooltip: run.detail }] : []),
              { tag: { value: run.status, color: STATUS_COLOR[run.status] } },
              { text: relativeTime(run.updatedAt) },
            ]}
            actions={
              <ActionPanel title={run.title || run.workflow}>
                <Action.Push
                  title="Show Run"
                  icon={Icon.Eye}
                  target={<WorkflowRunDetail runId={run.runId} environmentId={environmentId} />}
                />
                {run.subject?.url ? <Action.OpenInBrowser title="Open Subject" url={run.subject.url} /> : null}
                {run.status === "paused" ? (
                  <Action
                    title="Resume"
                    icon={Icon.Play}
                    onAction={async () => {
                      if (
                        await runWithToast("Resumed", () => t3("t3_workflow", { action: "resume", runId: run.runId }))
                      )
                        refresh();
                    }}
                  />
                ) : null}
                {OPEN.includes(run.status) ? (
                  <Action
                    title="Cancel Run"
                    icon={Icon.Stop}
                    style={Action.Style.Destructive}
                    shortcut={{ modifiers: ["ctrl"], key: "x" }}
                    onAction={async () => {
                      const confirmed = await confirmAlert({
                        title: "Cancel this run?",
                        primaryAction: { title: "Cancel Run", style: Alert.ActionStyle.Destructive },
                      });
                      if (!confirmed) return;
                      if (
                        await runWithToast("Run canceled", () =>
                          t3("t3_workflow", { action: "cancel", runId: run.runId }),
                        )
                      )
                        refresh();
                    }}
                  />
                ) : null}
                {start}
                <Action.CopyToClipboard title="Copy Run ID" content={run.runId} />
                {refreshAction}
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
    </List>
  );
}

/** What a workflow's `ask` sends: plain choice values, with descriptions alongside. */
type AskRequest = {
  title?: string;
  choices?: string[];
  choiceDetails?: { value: string; description?: string; requireReason?: boolean }[];
  links?: { label: string; url: string }[];
};

function questionTitle(question: WorkflowQuestion): string {
  return ((question.request ?? {}) as AskRequest).title ?? question.name;
}

function AnswerWorkflowForm(props: { question: WorkflowQuestion; onDone: () => void }) {
  const { pop } = useNavigation();
  const request = (props.question.request ?? {}) as AskRequest;
  const choices = Array.isArray(request.choices) ? request.choices : [];
  const detail = (choice: string) => request.choiceDetails?.find((entry) => entry.value === choice);
  return (
    <Form
      navigationTitle="Answer Workflow"
      actions={
        <ActionPanel>
          <Action.SubmitForm<{ choice: string; reason: string }>
            title="Send Answer"
            onSubmit={async ({ choice, reason }) => {
              if (!choice.trim()) return;
              const ok = await runWithToast("Answer sent", () =>
                t3("t3_workflow", {
                  action: "signal",
                  runId: props.question.runId,
                  wait: props.question.name,
                  value: { choice, ...(reason.trim() ? { reason: reason.trim() } : {}) },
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
      <Form.Description title={props.question.kind ?? "Question"} text={questionTitle(props.question)} />
      {choices.length > 0 ? (
        <Form.Dropdown
          id="choice"
          title="Choice"
          info={request.choiceDetails
            ?.map(
              (entry) => `${entry.value}: ${entry.description ?? ""}${entry.requireReason ? " (needs a reason)" : ""}`,
            )
            .join("\n")}
        >
          {choices.map((choice) => (
            <Form.Dropdown.Item
              key={choice}
              value={choice}
              title={detail(choice)?.requireReason ? `${choice} (needs a reason)` : choice}
            />
          ))}
        </Form.Dropdown>
      ) : (
        <Form.TextField id="choice" title="Answer" autoFocus />
      )}
      <Form.TextArea id="reason" title="Reason" placeholder="Optional unless the choice needs one" />
      {(request.links ?? []).map((link) => (
        <Form.Description key={link.url} title={link.label} text={link.url} />
      ))}
    </Form>
  );
}

function StartWorkflowForm(props: { onDone: () => void }) {
  const { pop } = useNavigation();
  const [nonce] = useState(newNonce);
  return (
    <Form
      navigationTitle="Start Workflow"
      actions={
        <ActionPanel>
          <Action.SubmitForm<{ workflow: string; input: string }>
            title="Start"
            onSubmit={async ({ workflow, input }) => {
              if (!workflow.trim()) return;
              let parsed: unknown = undefined;
              if (input.trim()) {
                try {
                  parsed = JSON.parse(input);
                } catch {
                  parsed = input;
                }
              }
              const start = { workflow: workflow.trim(), ...(parsed === undefined ? {} : { input: parsed }) };
              // Same workflow and input from this form: a retry after a lost reply reuses the first run.
              const ok = await runWithToast("Workflow started", () =>
                t3("t3_workflow", { action: "start", ...start, idempotencyKey: requestKey(nonce, start) }),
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
      <Form.TextField id="workflow" title="Workflow" placeholder="Name as registered on the server" autoFocus />
      <Form.TextArea id="input" title="Input" placeholder='JSON, e.g. {"issue": 123}, or plain text' />
    </Form>
  );
}

function WorkflowRunDetail(props: { runId: string; environmentId: string }) {
  const { data, isLoading, revalidate } = useT3<{ run?: WorkflowRun; steps?: WorkflowStep[] }>("t3_workflow", {
    action: "read",
    runId: props.runId,
  });
  const run = data?.run;
  const steps = data?.steps ?? [];
  const markdown = run
    ? [
        `# ${run.title || run.workflow}`,
        run.detail ? `> ${run.detail}` : "",
        "## Steps",
        ...steps.map(
          (step) =>
            `- **${step.name}** · ${step.kind} · ${step.status}${step.detail ? ` — ${step.detail}` : ""}${
              step.said ? `\n\n  ${step.said.split("\n").join("\n  ")}` : ""
            }`,
        ),
        run.result === null || run.result === undefined
          ? ""
          : `## Result\n\n\`\`\`json\n${JSON.stringify(run.result, null, 2)}\n\`\`\``,
      ]
        .filter(Boolean)
        .join("\n\n")
    : "";
  const agentSteps = steps.filter((step) => step.threadId);
  return (
    <Detail
      isLoading={isLoading}
      markdown={markdown}
      navigationTitle={run?.workflow ?? "Workflow Run"}
      metadata={
        run ? (
          <Detail.Metadata>
            <Detail.Metadata.TagList title="Status">
              <Detail.Metadata.TagList.Item text={run.status} color={STATUS_COLOR[run.status]} />
            </Detail.Metadata.TagList>
            <Detail.Metadata.Label title="Workflow" text={run.workflow} />
            <Detail.Metadata.Label title="Started" text={new Date(run.startedAt).toLocaleString()} />
            {run.endedAt ? <Detail.Metadata.Label title="Ended" text={new Date(run.endedAt).toLocaleString()} /> : null}
            {run.subject?.url ? (
              <Detail.Metadata.Link
                title="Subject"
                target={run.subject.url}
                text={run.subject.title || run.subject.url}
              />
            ) : null}
          </Detail.Metadata>
        ) : undefined
      }
      actions={
        <ActionPanel>
          {agentSteps.map((step) => (
            <Action.Open
              key={`${step.name}:${step.threadId}`}
              title={`Open Thread: ${step.name}`}
              icon={Icon.Window}
              target={threadUrl({ threadId: step.threadId ?? "" }, step.environmentId ?? props.environmentId)}
            />
          ))}
          <Action
            title="Refresh"
            icon={Icon.ArrowClockwise}
            shortcut={Keyboard.Shortcut.Common.Refresh}
            onAction={revalidate}
          />
        </ActionPanel>
      }
    />
  );
}
