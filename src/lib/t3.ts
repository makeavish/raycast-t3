import { Cache, LocalStorage, OAuth, getPreferenceValues } from "@raycast/api";

import { LocalDisconnectedError, LocalServerNotRunningError, createT3Client, envArg } from "./client";
import { exchangeCode, registerClient } from "./oauth";

export { LocalDisconnectedError, LocalServerNotRunningError, envArg };

const generations = new Cache({ namespace: "sign-in-generation" });

// Keep bare origin as providerId for initial-epoch remote servers (preserves pre-upgrade grants)
// and isolate local grants and post-disconnect epochs by their full slot key so grants never collide.
function oauthClient(tokenKey: string, serverOrigin: string) {
  const providerId = tokenKey.startsWith("remote:") && !tokenKey.includes("#") ? serverOrigin : tokenKey;
  return new OAuth.PKCEClient({
    redirectMethod: OAuth.RedirectMethod.Web,
    providerName: "Threadshuttle",
    providerIcon: "threadshuttle-icon.png",
    providerId,
    description: `Approve Threadshuttle on ${new URL(serverOrigin).host}. Pick the most it may do, such as Approval required or Full access to launch threads.`,
  });
}

const client = createT3Client({
  getPreferences: () => getPreferenceValues<Preferences>(),
  generations,
  storage: {
    getItem: (key) => LocalStorage.getItem<string>(key),
    setItem: (key, value) => LocalStorage.setItem(key, value),
    removeItem: (key) => LocalStorage.removeItem(key),
  },
  tokens: {
    async getTokens(tokenKey, serverOrigin) {
      const tokens = await oauthClient(tokenKey, serverOrigin).getTokens();
      if (!tokens?.accessToken) return undefined;
      return { accessToken: tokens.accessToken, expired: tokens.isExpired(), scope: tokens.scope };
    },
    async setTokens(tokenKey, serverOrigin, token) {
      await oauthClient(tokenKey, serverOrigin).setTokens({
        accessToken: token.accessToken,
        expiresIn: token.expiresIn,
        scope: token.scope,
      });
    },
    async removeTokens(tokenKey, serverOrigin) {
      await oauthClient(tokenKey, serverOrigin).removeTokens();
    },
    async authorizeWithBrowser(tokenKey, serverOrigin) {
      const oauth = oauthClient(tokenKey, serverOrigin);
      const clientId = await registerClient(serverOrigin);
      const request = await oauth.authorizationRequest({
        endpoint: `${serverOrigin}/oauth/mcp/authorize`,
        clientId,
        scope: "",
      });
      const { authorizationCode } = await oauth.authorize(request);
      return exchangeCode({
        origin: serverOrigin,
        clientId,
        code: authorizationCode,
        codeVerifier: request.codeVerifier,
      });
    },
  },
});

export const {
  origin,
  serverDisplayOrigin,
  isLocalMode,
  isLocalDisconnected,
  cacheScope,
  t3,
  signOut,
  reconnect,
  threadUrl,
} = client;
