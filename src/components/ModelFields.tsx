import { Form, Icon } from "@raycast/api";
import { useState } from "react";

import { useCapabilities } from "../lib/hooks";
import type { CapabilityModel, CapabilityProvider, OptionValue, RuntimeMode } from "../lib/types";
import { RUNTIME_MODES } from "../lib/types";

const SEPARATOR = "\t";
export const modelKey = (instanceId: string, model: string) => `${instanceId}${SEPARATOR}${model}`;
export function parseModelKey(key: string): { instanceId: string; model: string } | undefined {
  const [instanceId, model] = key.split(SEPARATOR);
  return instanceId && model ? { instanceId, model } : undefined;
}

export type ModelChoice = {
  instanceId?: string;
  model?: string;
  options: Record<string, OptionValue>;
  /** Kept from when it was picked: a searched-for model drops out of the list once the search clears. */
  descriptor?: CapabilityModel;
};

const usable = (provider: CapabilityProvider) => provider.constraints.length === 0 && provider.models.length > 0;

function optionTitle(id: string): string {
  const spaced = id.replace(/[_-]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * Models come from `orchestrator_capabilities`, which lists favorites and full small catalogs, and
 * searches the rest on the server as the user types.
 */
export function useModelCatalog(env: Record<string, unknown>, execute: boolean) {
  const [search, setSearch] = useState("");
  // No previous data: after an environment switch, the old machine's models must not linger.
  const listed = useCapabilities(env, "", { execute, keepPreviousData: false });
  const searched = useCapabilities(env, search, {
    execute: execute && search.trim().length > 0,
    keepPreviousData: false,
  });
  const source = search.trim() ? (searched.data ?? listed.data) : listed.data;
  const providers = (source?.providers ?? []).filter(usable);
  const allProviders = [...(listed.data?.providers ?? []), ...(searched.data?.providers ?? [])];
  const find = (choice: ModelChoice) => {
    const matches = allProviders.filter((entry) => entry.providerInstanceId === choice.instanceId);
    const model = matches.flatMap((entry) => entry.models).find((entry) => entry.id === choice.model);
    return { provider: matches[0], model: model ?? choice.descriptor };
  };
  return {
    providers,
    find,
    ceiling: listed.data?.runtimeMode,
    isLoading: listed.isLoading || searched.isLoading,
    /** The target machine's catalog has arrived (cached or fresh; keys are per machine). */
    loaded: listed.data !== undefined,
    setSearch,
    revalidate: listed.revalidate,
  };
}

export function defaultModel(providers: CapabilityProvider[]): ModelChoice {
  const favorite = providers.flatMap((provider) =>
    provider.models.filter((model) => model.favorite).map((model) => ({ provider, model })),
  )[0];
  const first =
    favorite ?? (providers[0]?.models[0] ? { provider: providers[0], model: providers[0].models[0] } : undefined);
  return first
    ? { instanceId: first.provider.providerInstanceId, model: first.model.id, options: {} }
    : { options: {} };
}

export function ModelDropdown(props: {
  catalog: ReturnType<typeof useModelCatalog>;
  value: ModelChoice;
  onChange: (value: ModelChoice) => void;
}) {
  const { catalog, value, onChange } = props;
  const selected = catalog.find(value);
  const favorites = catalog.providers.flatMap((provider) =>
    provider.models.filter((model) => model.favorite).map((model) => ({ provider, model })),
  );
  const listedKeys = new Set(
    catalog.providers.flatMap((provider) =>
      provider.models.map((model) => modelKey(provider.providerInstanceId, model.id)),
    ),
  );
  const selectedKey = value.instanceId && value.model ? modelKey(value.instanceId, value.model) : "";
  const item = (provider: CapabilityProvider, model: CapabilityModel) => (
    <Form.Dropdown.Item
      key={modelKey(provider.providerInstanceId, model.id)}
      value={modelKey(provider.providerInstanceId, model.id)}
      title={model.label ?? model.id}
      icon={model.favorite ? Icon.Star : undefined}
      keywords={[model.id, provider.displayName ?? provider.providerInstanceId]}
    />
  );
  return (
    <Form.Dropdown
      id="model"
      title="Model"
      value={selectedKey}
      isLoading={catalog.isLoading}
      throttle
      onSearchTextChange={catalog.setSearch}
      onChange={(key) => {
        const parsed = parseModelKey(key);
        if (!parsed || (parsed.instanceId === value.instanceId && parsed.model === value.model)) return;
        onChange({ ...parsed, options: {}, descriptor: catalog.find({ ...parsed, options: {} }).model });
      }}
    >
      {selectedKey && !listedKeys.has(selectedKey) ? (
        <Form.Dropdown.Item
          value={selectedKey}
          title={selected.model?.label ?? value.model ?? ""}
          keywords={[value.model ?? ""]}
        />
      ) : null}
      {favorites.length > 0 ? (
        <Form.Dropdown.Section title="Favorites">
          {favorites.map(({ provider, model }) => item(provider, model))}
        </Form.Dropdown.Section>
      ) : null}
      {catalog.providers.map((provider) => {
        const models = provider.models.filter((model) => !model.favorite);
        if (models.length === 0) return null;
        const more = provider.omittedModels ? ` · type to search ${provider.omittedModels} more` : "";
        return (
          <Form.Dropdown.Section
            key={provider.providerInstanceId}
            title={`${provider.displayName ?? provider.providerInstanceId}${more}`}
          >
            {models.map((model) => item(provider, model))}
          </Form.Dropdown.Section>
        );
      })}
    </Form.Dropdown>
  );
}

/** One field per option the chosen model declares (effort, fast mode, …); blank keeps the default. */
export function ModelOptionFields(props: {
  catalog: ReturnType<typeof useModelCatalog>;
  value: ModelChoice;
  onChange: (value: ModelChoice) => void;
}) {
  const { catalog, value, onChange } = props;
  const options = catalog.find(value).model?.options ?? [];
  const set = (id: string, next: OptionValue | undefined) => {
    const copy = { ...value.options };
    if (next === undefined) delete copy[id];
    else copy[id] = next;
    onChange({ ...value, options: copy });
  };
  return (
    <>
      {options.map((option) => {
        const isBoolean = option.values.every((entry) => typeof entry === "boolean");
        if (isBoolean) {
          const current = value.options[option.id];
          return (
            <Form.Checkbox
              key={option.id}
              id={`option-${option.id}`}
              label={optionTitle(option.id)}
              value={typeof current === "boolean" ? current : option.default === true}
              onChange={(checked) => set(option.id, checked === (option.default === true) ? undefined : checked)}
            />
          );
        }
        const current = value.options[option.id];
        return (
          <Form.Dropdown
            key={option.id}
            id={`option-${option.id}`}
            title={optionTitle(option.id)}
            value={current === undefined ? "" : String(current)}
            onChange={(next) => set(option.id, next === "" ? undefined : next)}
          >
            <Form.Dropdown.Item
              value=""
              title={option.default === undefined ? "Default" : `Default (${String(option.default)})`}
            />
            {option.values.map((entry) => (
              <Form.Dropdown.Item key={String(entry)} value={String(entry)} title={String(entry)} />
            ))}
          </Form.Dropdown>
        );
      })}
    </>
  );
}

const RANK: Record<RuntimeMode, number> = {
  "approval-required": 0,
  "auto-accept-edits": 1,
  auto: 2,
  "full-access": 3,
};

/** Modes this sign-in may use, narrowed to what the chosen provider supports. */
export function allowedRuntimeModes(ceiling: RuntimeMode | undefined, provider: CapabilityProvider | undefined) {
  return RUNTIME_MODES.filter(
    (mode) =>
      (ceiling === undefined || RANK[mode.id] <= RANK[ceiling]) &&
      (!provider?.runtimeModes?.length || provider.runtimeModes.includes(mode.id)),
  );
}
