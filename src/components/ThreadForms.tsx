import { Action, ActionPanel, Form, Icon, Toast, showToast, useNavigation } from "@raycast/api";
import { showFailureToast, usePromise } from "@raycast/utils";
import { useState } from "react";

import { newNonce, requestKey } from "../lib/launch";
import { t3 } from "../lib/t3";
import { type Question, type Thread, type WireOptions, optionsMap } from "../lib/types";
import { type ModelChoice, ModelDropdown, ModelOptionFields, useModelCatalog } from "./ModelFields";

type Target = { env: Record<string, unknown>; thread: Pick<Thread, "threadId" | "title">; onDone?: () => void };

/** Runs a change with progress and failure toasts. Resolves to `{ value }` on success, else undefined. */
async function run<T>(title: string, action: () => Promise<T>): Promise<{ value: T } | undefined> {
  const toast = await showToast({ style: Toast.Style.Animated, title: `${title}…` });
  try {
    const value = await action();
    toast.style = Toast.Style.Success;
    toast.title = title;
    return { value };
  } catch (error) {
    await toast.hide();
    await showFailureToast(error, { title: `${title} failed` });
    return undefined;
  }
}

export function SendMessageForm(props: Target) {
  const { pop } = useNavigation();
  const [mode, setMode] = useState("auto");
  const [nonce] = useState(newNonce);
  return (
    <Form
      navigationTitle={`Send to ${props.thread.title}`}
      actions={
        <ActionPanel>
          <Action.SubmitForm<{ message: string; freshContext: boolean }>
            title="Send Message"
            icon={Icon.Message}
            onSubmit={async (values) => {
              if (!values.message.trim()) return;
              const sent = await run("Message sent", () => {
                const send = {
                  ...props.env,
                  threadId: props.thread.threadId,
                  message: values.message,
                  mode,
                  ...(values.freshContext ? { freshContext: true } : {}),
                };
                // A double submit or a retry after a lost reply sends the same message once.
                return t3("t3_thread_send", { ...send, clientRequestId: requestKey(nonce, send) });
              });
              if (sent) {
                props.onDone?.();
                pop();
              }
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextArea id="message" title="Message" autoFocus enableMarkdown />
      <Form.Dropdown id="mode" title="Delivery" value={mode} onChange={setMode}>
        <Form.Dropdown.Item value="auto" title="Auto: start, steer the running turn, or queue" />
        <Form.Dropdown.Item value="queue" title="Queue as the next turn" />
        <Form.Dropdown.Item value="steer" title="Steer the running turn" />
        <Form.Dropdown.Item value="restart" title="Interrupt and restart" />
      </Form.Dropdown>
      <Form.Checkbox id="freshContext" label="Start fresh, without earlier context (like /clear)" />
    </Form>
  );
}

export function RenameThreadForm(props: Target) {
  const { pop } = useNavigation();
  return (
    <Form
      navigationTitle="Rename Thread"
      actions={
        <ActionPanel>
          <Action.SubmitForm<{ title: string }>
            title="Rename"
            onSubmit={async ({ title }) => {
              if (!title.trim()) return;
              const ok = await run("Renamed", () =>
                t3("t3_thread_update", { ...props.env, threadId: props.thread.threadId, action: "rename", title }),
              );
              if (ok) {
                props.onDone?.();
                pop();
              }
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextField id="title" title="Title" defaultValue={props.thread.title} autoFocus />
    </Form>
  );
}

/** Starts from the thread's own model and options, so saving unchanged keeps its effort and the rest. */
export function ChangeModelForm(props: Target) {
  const current = usePromise(
    () =>
      t3<{ modelSelection: { instanceId: string; model: string; options?: WireOptions } }>("t3_thread_configure", {
        ...props.env,
        threadId: props.thread.threadId,
      }),
    [],
  );
  const selection = current.data?.modelSelection;
  if (!selection) {
    return (
      <Form isLoading={current.isLoading} navigationTitle="Change Model">
        {current.error ? <Form.Description text={current.error.message} /> : null}
      </Form>
    );
  }
  return (
    <ModelChangeFields
      {...props}
      current={{ instanceId: selection.instanceId, model: selection.model, options: optionsMap(selection.options) }}
    />
  );
}

function ModelChangeFields(props: Target & { current: ModelChoice }) {
  const { pop } = useNavigation();
  const catalog = useModelCatalog(props.env, true);
  const [model, setModel] = useState<ModelChoice>(props.current);
  return (
    <Form
      navigationTitle="Change Model"
      isLoading={catalog.isLoading}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Change Model"
            onSubmit={async () => {
              if (!model.model || !model.instanceId) return;
              const ok = await run("Model changed", () =>
                t3("t3_thread_configure", {
                  ...props.env,
                  threadId: props.thread.threadId,
                  modelSelection: { instanceId: model.instanceId, model: model.model, options: model.options },
                }),
              );
              if (ok) {
                props.onDone?.();
                pop();
              }
            }}
          />
        </ActionPanel>
      }
    >
      <Form.Description text="Applies from the thread's next turn. Permission modes stay as they are." />
      <ModelDropdown catalog={catalog} value={model} onChange={setModel} />
      <ModelOptionFields catalog={catalog} value={model} onChange={setModel} />
    </Form>
  );
}

/** Answers a thread's pending questions. Permission approvals cannot be answered over MCP. */
export function AnswerQuestionsForm(props: Target) {
  const { pop } = useNavigation();
  const pending = usePromise(async () => {
    const { requestIds } = await t3<{ requestIds: string[] }>("t3_pending_request", {
      ...props.env,
      threadId: props.thread.threadId,
      action: "list",
    });
    const first = requestIds[0];
    if (!first) return undefined;
    return t3<{ requestId: string; questions: Question[] }>("t3_pending_request", {
      ...props.env,
      threadId: props.thread.threadId,
      action: "read",
      requestId: first,
    });
  }, []);
  const request = pending.data;
  return (
    <Form
      navigationTitle="Answer Question"
      isLoading={pending.isLoading}
      actions={
        request ? (
          <ActionPanel>
            <Action.SubmitForm<Record<string, string | string[]>>
              title="Send Answer"
              onSubmit={async (values) => {
                // Mirrors T3 Code's own answer rules (client-runtime pendingUserInput.ts).
                const answers: Record<string, unknown> = {};
                const missing: string[] = [];
                for (const question of request.questions) {
                  const raw = values[`custom-${question.id}`];
                  const text = typeof raw === "string" ? raw : "";
                  // A prefilled answer is an editor's text; keep it exactly as typed.
                  const custom = question.initialAnswer !== undefined ? text : text.trim();
                  const picked = values[`choice-${question.id}`];
                  const typed = question.allowCustomAnswer !== false;
                  const chosen = Array.isArray(picked) ? picked : typeof picked === "string" && picked ? [picked] : [];
                  if (typed && custom.length > 0) answers[question.id] = custom;
                  else if (chosen.length > 0) answers[question.id] = question.multiSelect ? chosen : chosen[0];
                  // Clearing a prefilled answer is an answer: the empty text.
                  else if (typed && question.initialAnswer !== undefined) answers[question.id] = "";
                  else if (question.multiSelect ? !question.required : question.required === false) {
                    if (question.multiSelect) answers[question.id] = [];
                    else if (question.options.length === 0) answers[question.id] = "";
                  } else missing.push(question.header);
                }
                if (missing.length > 0) {
                  await showToast({ style: Toast.Style.Failure, title: `Answer ${missing.join(", ")}` });
                  return;
                }
                const ok = await run("Answer sent", () =>
                  t3("t3_pending_request", {
                    ...props.env,
                    threadId: props.thread.threadId,
                    action: "respond",
                    requestId: request.requestId,
                    answers,
                  }),
                );
                if (ok) {
                  props.onDone?.();
                  pop();
                }
              }}
            />
          </ActionPanel>
        ) : undefined
      }
    >
      {!pending.isLoading && !request ? (
        <Form.Description text="No questions are waiting. If the thread asks for a permission approval, answer it in T3 Code." />
      ) : null}
      {request?.questions.map((question) => {
        return <QuestionFields key={question.id} question={question} />;
      })}
    </Form>
  );
}

const optionValue = (option: Question["options"][number]) => option.value ?? option.label;

function QuestionFields({ question }: { question: Question }) {
  return (
    <>
      <Form.Description title={question.header} text={question.question} />
      {question.options.length > 0 && question.multiSelect ? (
        <Form.TagPicker id={`choice-${question.id}`} title="Choices">
          {question.options.map((option) => (
            <Form.TagPicker.Item key={option.label} value={optionValue(option)} title={option.label} />
          ))}
        </Form.TagPicker>
      ) : null}
      {question.options.length > 0 && !question.multiSelect ? (
        <Form.Dropdown
          id={`choice-${question.id}`}
          defaultValue={question.required === false ? "" : undefined}
          title="Choice"
          info={question.options.map((o) => `${o.label}: ${o.description}`).join("\n")}
        >
          {question.required === false ? <Form.Dropdown.Item value="" title="No answer" /> : null}
          {question.options.map((option) => (
            <Form.Dropdown.Item key={option.label} value={optionValue(option)} title={option.label} />
          ))}
        </Form.Dropdown>
      ) : null}
      {question.allowCustomAnswer !== false ? (
        <Form.TextArea
          id={`custom-${question.id}`}
          title={question.options.length > 0 ? "Or answer" : "Answer"}
          defaultValue={question.initialAnswer}
        />
      ) : null}
      <Form.Separator />
    </>
  );
}

export function SnoozeForm(props: Target) {
  const { pop } = useNavigation();
  return (
    <Form
      navigationTitle="Snooze Until"
      actions={
        <ActionPanel>
          <Action.SubmitForm<{ until: Date | null }>
            title="Snooze"
            onSubmit={async ({ until }) => {
              if (!until) return;
              const ok = await run("Snoozed", () =>
                t3("t3_thread_organize", {
                  ...props.env,
                  threadId: props.thread.threadId,
                  action: "snooze",
                  snoozedUntil: until.toISOString(),
                }),
              );
              if (ok) {
                props.onDone?.();
                pop();
              }
            }}
          />
        </ActionPanel>
      }
    >
      <Form.DatePicker id="until" title="Until" />
    </Form>
  );
}

export { run as runWithToast };
