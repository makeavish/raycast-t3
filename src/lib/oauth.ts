// T3 Code's MCP OAuth endpoints: stateless dynamic registration, PKCE authorization code, no refresh.
// No Raycast imports, so the smoke script can use it too.

export const RAYCAST_REDIRECT_URI = "https://raycast.com/redirect?packageName=Extension";

async function readJson<T>(response: Response, what: string): Promise<T> {
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    const description = (body as { error_description?: string; message?: string } | undefined)?.error_description;
    throw new Error(`${what} failed (HTTP ${response.status})${description ? `: ${description}` : ""}`);
  }
  return body as T;
}

/** The signed `client_id` encodes the redirect, so registering per sign-in costs the server nothing. */
export async function registerClient(origin: string, redirectUri = RAYCAST_REDIRECT_URI): Promise<string> {
  const response = await fetch(`${origin}/oauth/mcp/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "error",
    body: JSON.stringify({
      client_name: "Threadshuttle",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
    }),
  });
  const { client_id } = await readJson<{ client_id: string }>(response, "Registering Threadshuttle with T3 Code");
  return client_id;
}

export type IssuedToken = { accessToken: string; expiresIn: number; scope: string };

export async function exchangeCode(input: {
  origin: string;
  clientId: string;
  code: string;
  codeVerifier: string;
  redirectUri?: string;
}): Promise<IssuedToken> {
  const response = await fetch(`${input.origin}/oauth/mcp/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    redirect: "error",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri ?? RAYCAST_REDIRECT_URI,
      client_id: input.clientId,
      code_verifier: input.codeVerifier,
    }),
  });
  const token = await readJson<{ access_token: string; expires_in: number; scope: string }>(
    response,
    "Finishing T3 Code sign-in",
  );
  return { accessToken: token.access_token, expiresIn: token.expires_in, scope: token.scope };
}

/** Resolves to whether the server confirmed the revocation. */
export async function revokeToken(origin: string, token: string): Promise<boolean> {
  const response = await fetch(`${origin}/oauth/mcp/revoke`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    redirect: "error",
    body: new URLSearchParams({ token, token_type_hint: "access_token" }),
  }).catch(() => undefined);
  return response?.ok ?? false;
}
