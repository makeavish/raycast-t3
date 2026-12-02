import {
  Action,
  ActionPanel,
  Alert,
  Form,
  Icon,
  List,
  Toast,
  confirmAlert,
  showToast,
  useNavigation,
} from "@raycast/api";
import { showFailureToast } from "@raycast/utils";

import { useT3 } from "../lib/hooks";
import { t3 } from "../lib/t3";
import type { Thread } from "../lib/types";
import { runWithToast } from "./ThreadForms";

type QueueEntry = { queuedRunId: string; text: string; truncated: boolean };

export function QueueList(props: { env: Record<string, unknown>; thread: Thread }) {
  const { env, thread } = props;
  const { data, isLoading, revalidate } = useT3<{ items: QueueEntry[] }>("t3_queue", {
    ...env,
    threadId: thread.threadId,
    action: "list",
    limit: 100,
  });
  const queue = (action: string, done: string, extra: Record<string, unknown>) => async () => {
    const ok = await runWithToast(done, () => t3("t3_queue", { ...env, threadId: thread.threadId, action, ...extra }));
    if (ok) revalidate();
    return ok !== undefined;
  };
  return (
    <List isLoading={isLoading} navigationTitle={`Queued · ${thread.title}`}>
      <List.EmptyView icon={Icon.List} title="Nothing queued" />
      {(data?.items ?? []).map((entry, index) => (
        <List.Item
          key={entry.queuedRunId}
          title={entry.text.split("\n")[0] || "(attachments only)"}
          accessories={[{ text: `#${index + 1}` }]}
          actions={
            <ActionPanel>
              {/* Saving a cut-off preview would drop the rest of the message. */}
              {entry.truncated ? null : (
                <Action.Push
                  title="Edit"
                  icon={Icon.Pencil}
                  target={
                    <EditQueuedForm
                      initial={entry.text}
                      onSave={(text) =>
                        queue("edit", "Queued message updated", { queuedRunId: entry.queuedRunId, text })()
                      }
                    />
                  }
                />
              )}
              <Action
                title="Send Now as Steering"
                icon={Icon.ArrowRight}
                onAction={async () => {
                  // The newest run can be a queued one; steering needs the one actually running.
                  let targetRunId: string | null | undefined;
                  try {
                    const read = await t3<{ thread: { activeRunId?: string | null } }>("t3_thread_read", {
                      ...env,
                      threadId: thread.threadId,
                      limit: 1,
                    });
                    targetRunId = read.thread.activeRunId;
                  } catch (error) {
                    await showFailureToast(error, { title: "Could not read the thread" });
                    return;
                  }
                  if (!targetRunId) {
                    await showToast({ style: Toast.Style.Failure, title: "No turn is running to steer" });
                    return;
                  }
                  await queue("promote_to_steer", "Sent as steering", {
                    queuedRunId: entry.queuedRunId,
                    targetRunId,
                  })();
                }}
              />
              <Action
                title="Move to End"
                icon={Icon.ArrowDown}
                onAction={queue("reorder", "Moved", { queuedRunId: entry.queuedRunId, beforeRunId: null })}
              />
              <Action
                title="Cancel"
                icon={Icon.XMarkCircle}
                style={Action.Style.Destructive}
                shortcut={{ modifiers: ["ctrl"], key: "x" }}
                onAction={async () => {
                  const confirmed = await confirmAlert({
                    title: "Cancel this queued message?",
                    message: "Its text is discarded.",
                    primaryAction: { title: "Cancel Message", style: Alert.ActionStyle.Destructive },
                  });
                  if (confirmed) await queue("cancel", "Queued message canceled", { queuedRunId: entry.queuedRunId })();
                }}
              />
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

function EditQueuedForm(props: { initial: string; onSave: (text: string) => Promise<boolean> }) {
  const { pop } = useNavigation();
  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm<{ text: string }>
            title="Save"
            onSubmit={async ({ text }) => {
              if (await props.onSave(text)) pop();
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextArea id="text" title="Message" defaultValue={props.initial} autoFocus />
    </Form>
  );
}
