import { Action, ActionPanel, Detail, Icon, type LaunchProps, openExtensionPreferences } from "@raycast/api";
import { usePromise } from "@raycast/utils";

import { StartThreadForm } from "./components/StartThreadForm";
import { type ThreadPreset, lastPreset } from "./lib/launch";
import { isLocalDisconnected, isLocalMode, origin, reconnect } from "./lib/t3";

type Props = LaunchProps<{ arguments: Arguments.StartThread; launchContext?: ThreadPreset }>;

/**
 * Opens the form prefilled from a Quicklink's settings, or from the last thread started on this server.
 * Like T3 Code's prompt links, nothing starts until the user submits: a link can carry a prompt and
 * full-access settings, so it must never launch an agent on its own.
 */
export default function Command(props: Props) {
  const prompt = props.arguments.prompt?.trim() ?? "";
  const saved = usePromise(async () => {
    const [disconnected, preset] = await Promise.all([
      isLocalMode() ? isLocalDisconnected() : Promise.resolve(false),
      props.launchContext ? Promise.resolve(props.launchContext) : lastPreset(),
    ]);
    return { disconnected, preset };
  }, []);
  if (saved.isLoading) return <Detail isLoading />;
  if (saved.data?.disconnected) {
    return (
      <Detail
        navigationTitle="Start Thread"
        markdown="# Disconnected from T3 Code\n\nLocal auto-sign-in is paused. Reconnect to resume using T3 Code on this Mac."
        actions={
          <ActionPanel>
            <Action
              title="Reconnect to Local T3 Code"
              icon={Icon.Plug}
              onAction={async () => {
                await reconnect();
                saved.revalidate();
              }}
            />
            <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
          </ActionPanel>
        }
      />
    );
  }
  const preset = saved.data?.preset;
  const currentServer = origin();
  if (!currentServer) {
    const local = isLocalMode();
    return (
      <Detail
        navigationTitle="Start Thread"
        markdown={
          local
            ? "# T3 Code isn't running on this Mac\n\nOpen T3 Code Desktop, or set a remote **Remote T3 Code Address (Optional)** in Extension Preferences."
            : "# Invalid Remote T3 Code Address\n\nRemote addresses must use **https://** (plain `http://` is allowed only for localhost/loopback). Update **Remote T3 Code Address (Optional)** in Extension Preferences."
        }
        actions={
          <ActionPanel>
            {local ? <Action.Open title="Open T3 Code" icon={Icon.Window} target="t3code://" /> : null}
            <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
          </ActionPanel>
        }
      />
    );
  }
  // Quicklinks from before presets carried a server have none; treat them as another server's.
  if (props.launchContext && preset?.origin !== currentServer) {
    return (
      <Detail
        markdown={`# Quicklink for another server\n\nThis Quicklink was saved for **${preset?.origin ?? "an unknown server"}**, but Threadshuttle now connects to **${currentServer}**. Save a new Quicklink from Start Thread.`}
        actions={
          <ActionPanel>
            <Action.Push title="Start Thread Here" target={<StartThreadForm prompt={prompt} />} />
          </ActionPanel>
        }
      />
    );
  }
  return <StartThreadForm preset={preset} prompt={prompt} />;
}
