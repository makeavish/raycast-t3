import { Action, ActionPanel, Icon, List } from "@raycast/api";

import { ConnectionEmptyView } from "./components/ConnectionEmptyView";
import { runWithToast } from "./components/ThreadForms";
import { useT3 } from "./lib/hooks";
import { t3 } from "./lib/t3";

const APPEARANCES = [
  { id: "system", title: "Match System", icon: Icon.Desktop },
  { id: "light", title: "Light", icon: Icon.Sun },
  { id: "dark", title: "Dark", icon: Icon.Moon },
];

/** Switches the theme of the server's web app and that machine's desktop app. */
export default function Command() {
  const { data, isLoading, error, revalidate } = useT3<{
    current: string;
    builtIn: string[];
    published: { id: string; name: string }[];
  }>("t3_theme_read");
  const apply = (args: Record<string, unknown>, done: string) => async () => {
    if (await runWithToast(done, () => t3("t3_theme_set", args))) revalidate();
  };
  const theme = ({ id, name }: { id: string; name: string }) => (
    <List.Item
      key={id}
      title={name}
      icon={id === data?.current ? Icon.CheckCircle : Icon.Brush}
      accessories={id === data?.current ? [{ text: "Current" }] : []}
      actions={
        <ActionPanel>
          <Action title="Use Theme" icon={Icon.Brush} onAction={apply({ themeId: id }, `Theme set to ${name}`)} />
        </ActionPanel>
      }
    />
  );
  if (!data && error) {
    return (
      <List isLoading={isLoading} navigationTitle="T3 Code Theme">
        <ConnectionEmptyView error={error} onRetry={revalidate} />
      </List>
    );
  }
  return (
    <List isLoading={isLoading} navigationTitle="T3 Code Theme">
      <List.Section title="Built-in">{(data?.builtIn ?? []).map((id) => theme({ id, name: id }))}</List.Section>
      <List.Section title="Published">{(data?.published ?? []).map(theme)}</List.Section>
      <List.Section title="Appearance">
        {APPEARANCES.map((appearance) => (
          <List.Item
            key={appearance.id}
            title={appearance.title}
            icon={appearance.icon}
            actions={
              <ActionPanel>
                <Action
                  title={`Use ${appearance.title}`}
                  onAction={apply({ appearance: appearance.id }, `Appearance: ${appearance.title}`)}
                />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
    </List>
  );
}
