// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("@/lib/notifications/telegram-notifier", () => ({
  telegramNotifier: { notifyOtpVerified: async () => undefined },
}));

const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString("base64url");
const expiresAt = Math.floor(Date.now() / 1000) + 3600;
const tokenFor = (id: string) =>
  `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: id, exp: expiresAt })}.c2ln`;
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

const profileInserts: { id: string; authorization: string | null }[] = [];
let ashaIsWaiting: () => void;
let releaseAsha: () => void;
const ashaWaiting = new Promise<void>((resolve) => (ashaIsWaiting = resolve));
const ashaReleased = new Promise<void>((resolve) => (releaseAsha = resolve));

beforeAll(() => {
  vi.stubEnv("SUPABASE_URL", "https://test-project.supabase.co");
  vi.stubEnv("SUPABASE_ANON_KEY", "test-anon-key");

  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);

    if (url.includes("/auth/v1/verify")) {
      const { email } = JSON.parse(String(init?.body));
      const id = email.split("@")[0];
      return json({
        access_token: tokenFor(id),
        refresh_token: `refresh-${id}`,
        token_type: "bearer",
        expires_in: 3600,
        expires_at: expiresAt,
        user: { id, email, created_at: "2026-01-01T00:00:00Z" },
      });
    }

    if (url.includes("/rest/v1/profiles") && init?.method === "POST") {
      profileInserts.push({
        id: JSON.parse(String(init.body)).id,
        authorization: new Headers(init.headers).get("authorization"),
      });
      return json(null, 201);
    }

    if (url.includes("/rest/v1/profiles")) {
      // Hold Asha's profile lookup open until Ravi has signed in.
      if (url.includes("id=eq.asha")) {
        ashaIsWaiting();
        await ashaReleased;
      }
      return json({ code: "PGRST116", message: "No rows" }, 406);
    }

    throw new Error(`Unexpected request: ${url}`);
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("keeps each person's token when two sign-ins overlap", async () => {
  const { POST } = await import("../route");
  const signIn = (name: string) =>
    POST(
      new Request("http://localhost:3000/api/auth/verify-otp", {
        method: "POST",
        body: JSON.stringify({ email: `${name}@example.com`, token: "123456" }),
      }),
    );

  const asha = signIn("asha");
  // If Asha's sign-in ends early, fail now with its status instead of timing out.
  const firstEvent = await Promise.race([
    ashaWaiting.then(() => "waiting for profile"),
    asha.then((response) => response.status),
  ]);
  expect(firstEvent).toBe("waiting for profile");

  const raviResponse = await signIn("ravi");
  releaseAsha();
  const ashaResponse = await asha;

  expect([ashaResponse.status, raviResponse.status]).toEqual([200, 200]);
  expect(profileInserts).toEqual([
    { id: "ravi", authorization: `Bearer ${tokenFor("ravi")}` },
    { id: "asha", authorization: `Bearer ${tokenFor("asha")}` },
  ]);
});
