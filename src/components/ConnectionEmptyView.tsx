import { Action, ActionPanel, Icon, List, openExtensionPreferences } from "@raycast/api";

import { LocalDisconnectedError, LocalServerNotRunningError, reconnect } from "../lib/t3";

export function ConnectionEmptyView(props: { error: Error; onRetry: () => void }) {
  const disconnected = props.error instanceof LocalDisconnectedError;
  const localStopped = props.error instanceof LocalServerNotRunningError;
  return (
    <List.EmptyView
      icon={disconnected ? Icon.Plug : localStopped ? Icon.Desktop : Icon.ExclamationMark}
      title={
        disconnected
          ? "Disconnected from T3 Code"
          : localStopped
            ? "T3 Code isn't running on this Mac"
            : "Could not connect to T3 Code"
      }
      description={
        disconnected
          ? "Local auto-sign-in is paused. Reconnect to resume using T3 Code on this Mac."
          : localStopped
            ? "Open T3 Code Desktop, or set a remote T3 Code Address in Extension Preferences."
            : props.error.message
      }
      actions={
        <ActionPanel>
          {disconnected ? (
            <Action
              title="Reconnect to Local T3 Code"
              icon={Icon.Plug}
              onAction={async () => {
                await reconnect();
                props.onRetry();
              }}
            />
          ) : null}
          {localStopped ? <Action.Open title="Open T3 Code" icon={Icon.Window} target="t3code://" /> : null}
          {!disconnected ? <Action title="Retry" icon={Icon.ArrowClockwise} onAction={props.onRetry} /> : null}
          <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
        </ActionPanel>
      }
    />
  );
}
