import { Auth } from "@auth/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ExpressAuthConfig } from "@auth/express";

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("./prisma", () => ({ default: { user: { findUnique } } }));

let authConfig: ExpressAuthConfig;
beforeAll(async () => {
  vi.stubEnv("AUTH_SECRET", "test-only-auth-secret-at-least-thirty-two-characters");
  const config = await import("./authOptions");
  // Express normally supplies this mount path before calling Auth.js core.
  authConfig = { ...config.authConfig, basePath: "/api/auth" };
});
afterAll(() => vi.unstubAllEnvs());

const baseUrl = "http://localhost:3000/api/auth";

async function credentialsSignIn(password: string) {
  const csrfResponse = await Auth(new Request(`${baseUrl}/csrf`), authConfig);
  const { csrfToken } = await csrfResponse.json();
  const cookie = csrfResponse.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  return Auth(new Request(`${baseUrl}/callback/credentials`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "X-Auth-Return-Redirect": "1",
      cookie,
    },
    body: new URLSearchParams({ email: " LOCAL@example.com ", password, csrfToken, callbackUrl: "/" }),
  }), authConfig);
}

describe("local credentials sessions", () => {
  it("returns an empty signed-out session without UnsupportedStrategy", async () => {
    const response = await Auth(new Request(`${baseUrl}/session`), authConfig);
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  });

  it("establishes an encrypted JWT session with the local user ID", async () => {
    findUnique.mockResolvedValue({ id: 42, email: "local@example.com", name: "Local", password: "LocalPassword123" });
    const response = await credentialsSignIn("LocalPassword123");
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(new URL(result.url).searchParams.has("error")).toBe(false);
    expect(findUnique).toHaveBeenCalledWith({ where: { email: "local@example.com" } });

    const cookies = response.headers.getSetCookie();
    expect(cookies.some((value) => value.includes("authjs.session-token=") && value.includes("HttpOnly"))).toBe(true);
    const sessionResponse = await Auth(new Request(`${baseUrl}/session`, {
      headers: { cookie: cookies.map((value) => value.split(";")[0]).join("; ") },
    }), authConfig);
    expect(sessionResponse.status).toBe(200);
    const session = await sessionResponse.json();
    expect(session.user.id).toBe("42");
    expect(session.user.email).toBe("local@example.com");
  });

  it("rejects an incorrect local password without issuing a session", async () => {
    findUnique.mockResolvedValue({ id: 42, email: "local@example.com", name: null, password: "LocalPassword123" });
    const response = await credentialsSignIn("wrong-password");
    const result = await response.json();
    expect(new URL(result.url).searchParams.get("error")).toBe("CredentialsSignin");
    expect(response.headers.getSetCookie().some((value) => value.includes("authjs.session-token="))).toBe(false);
  });
});