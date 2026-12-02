import { Toast, showToast } from "@raycast/api";
import { showFailureToast } from "@raycast/utils";

import { isLocalMode, serverDisplayOrigin, signOut } from "./lib/t3";

export default async function Command() {
  try {
    const revoked = await signOut();
    const local = isLocalMode();
    const display = serverDisplayOrigin();
    let host = display;
    try {
      host = new URL(display).host;
    } catch {
      // Non-URL display label (e.g. local server stopped)
    }
    await showToast(
      revoked
        ? {
            style: Toast.Style.Success,
            title: local ? "Disconnected from T3 Code" : "Signed out",
            message: local ? "Local auto-sign-in is paused until you reconnect." : host,
          }
        : {
            style: Toast.Style.Failure,
            title: local ? "Disconnected locally only" : "Signed out here only",
            message: local
              ? "Local auto-sign-in is paused until you reconnect. Also revoke in T3 Code: Settings → Sharing & access."
              : "Revoke the sign-in in T3 Code: Settings → Sharing & access.",
          },
    );
  } catch (error) {
    await showFailureToast(error, { title: "Could not disconnect" });
  }
}
