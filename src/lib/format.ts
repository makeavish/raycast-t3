import { Color, Icon, type Image } from "@raycast/api";

import type { ThreadStatus } from "./types";

export function statusIcon(status: ThreadStatus | null): Image.ImageLike {
  switch (status) {
    case "running":
    case "starting":
    case "preparing":
      return { source: Icon.CircleProgress50, tintColor: Color.Blue };
    case "queued":
      return { source: Icon.Clock, tintColor: Color.Blue };
    case "waiting":
      return { source: Icon.QuestionMarkCircle, tintColor: Color.Orange };
    case "failed":
      return { source: Icon.XMarkCircle, tintColor: Color.Red };
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return { source: Icon.Stop, tintColor: Color.SecondaryText };
    case "completed":
      return { source: Icon.CheckCircle, tintColor: Color.Green };
    default:
      return { source: Icon.Circle, tintColor: Color.SecondaryText };
  }
}

export function statusLabel(status: ThreadStatus | null): string {
  if (status === null) return "Idle";
  if (status === "waiting") return "Needs input";
  if (status === "rolled_back") return "Rolled back";
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export const isActive = (status: ThreadStatus | null) =>
  status === "running" || status === "starting" || status === "preparing" || status === "queued";

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  const future = seconds < 0;
  const abs = Math.abs(seconds);
  const [value, unit] =
    abs < 60
      ? [abs, "s"]
      : abs < 3600
        ? [Math.round(abs / 60), "m"]
        : abs < 86400
          ? [Math.round(abs / 3600), "h"]
          : [Math.round(abs / 86400), "d"];
  return future ? `in ${value}${unit}` : `${value}${unit} ago`;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
