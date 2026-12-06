// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoHub } from "@/components/demo/demo-hub";
import { AdminSignIn } from "@/components/sign-in/admin-sign-in";
import { ClubSignIn } from "@/components/sign-in/club-sign-in";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { CUSTOMERS, ME, PASSWORD, STAFF } from "./support/personas";
import { renderInApp } from "./support/render";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/sign-in" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});
beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  backend.on("GET /api/demo/personas", (call) => ({
    status: 200,
    body: { personas: call.query.get("site") === "admin" ? STAFF : CUSTOMERS },
  }));
});

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

describe("staff persona cards on the Admin sign-in page", () => {
  it("fill the real form, and Sign in goes through the normal sign-in", async () => {
    backend.on("POST /api/admin/auth/sign-in", { status: 200, body: ME });
    renderInApp(<AdminSignIn demo />);

    fireEvent.click(await screen.findByRole("button", { name: /Use Siew Ling/ }));
    expect(field("Email or phone").value).toBe("siewling@example.test");
    expect(field("Password").value).toBe(PASSWORD);
    expect(backend.callsTo("POST /api/admin/auth/sign-in")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(backend.callsTo("POST /api/admin/auth/sign-in")[0]?.body).toEqual({
      identifier: "siewling@example.test",
      password: PASSWORD,
    });
  });

  it("come filled in when a hop picked the persona", async () => {
    renderInApp(<AdminSignIn demo persona={STAFF[0].id} />);
    await waitFor(() => expect(field("Email or phone").value).toBe("owner@example.test"));
  });

  it("aren't there outside Demo Mode", async () => {
    renderInApp(<AdminSignIn />);
    expect(screen.queryByRole("button", { name: /Use / })).toBeNull();
    expect(backend.calls).toHaveLength(0);
  });

  it("show the error and a retry when the list can't load", async () => {
    backend.on("GET /api/demo/personas", problemReply("internal", 500));
    renderInApp(<AdminSignIn demo />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("Customer persona cards on the Member sign-in page", () => {
  it("ask for a real code, fill it from the Dev Inbox, and Sign in verifies it", async () => {
    backend.on("POST /api/club/auth/otp", { status: 202, body: { resendInSeconds: 30 } });
    backend.on("GET /api/demo/personas/{id}/latest-code", { status: 200, body: { code: "424242" } });
    backend.on("POST /api/club/auth/verify", { status: 200, body: ME });
    renderInApp(<ClubSignIn demo />);

    fireEvent.click(await screen.findByRole("button", { name: /Use Ahmad Rizal/ }));
    await waitFor(() => expect(field("6-digit code").value).toBe("424242"));
    expect(backend.callsTo("POST /api/club/auth/otp")[0]?.body).toEqual({ phone: "+601100001001" });
    expect(backend.callsTo("GET /api/demo/personas/{id}/latest-code")[0]?.path).toBe(
      `/api/demo/personas/${CUSTOMERS[0].id}/latest-code`,
    );
    expect(backend.callsTo("POST /api/club/auth/verify")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(backend.callsTo("POST /api/club/auth/verify")[0]?.body).toEqual({
      phone: "+601100001001",
      code: "424242",
      language: "en",
    });
  });

  it("show why a code wasn't sent", async () => {
    backend.on("POST /api/club/auth/otp", problemReply("too-soon", 429, { retryAfterSeconds: 20 }));
    renderInApp(<ClubSignIn demo />);
    fireEvent.click(await screen.findByRole("button", { name: /Use Ahmad Rizal/ }));
    expect(await screen.findByText("Wait 20s before asking for another code.")).toBeTruthy();
    expect(backend.callsTo("GET /api/demo/personas/{id}/latest-code")).toHaveLength(0);
  });

  it("keep Tan's card off until she exists", async () => {
    renderInApp(<ClubSignIn demo />);
    const tan = await screen.findByRole("button", { name: /Use Tan Mei Ling/ });
    expect(tan.hasAttribute("disabled") || tan.getAttribute("aria-disabled") === "true").toBe(true);
    fireEvent.click(tan);
    await new Promise((r) => setTimeout(r, 50));
    expect(backend.callsTo("POST /api/club/auth/otp")).toHaveLength(0);
  });
});

describe("the OTP hint on the Member sign-in page", () => {
  const sendByHand = () => {
    fireEvent.change(field("Mobile number"), { target: { value: "11-0000 1004" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
  };

  it("points to the Dev Inbox when the number was typed by hand", async () => {
    backend.on("POST /api/club/auth/otp", { status: 202, body: { resendInSeconds: 30 } });
    renderInApp(<ClubSignIn demo />);
    sendByHand();
    expect(await screen.findByText(/Read the code in the Dev Inbox\./)).toBeTruthy();
    expect(backend.callsTo("POST /api/club/auth/otp")[0]?.body).toEqual({ phone: "+601100001004" });
  });

  it("speaks the visitor's language", async () => {
    backend.on("POST /api/club/auth/otp", { status: 202, body: { resendInSeconds: 30 } });
    renderInApp(<ClubSignIn demo />, "ms");
    fireEvent.change(screen.getByLabelText("Nombor telefon bimbit"), { target: { value: "11-0000 1004" } });
    fireEvent.click(screen.getByRole("button", { name: "Hantar kod" }));
    expect(await screen.findByText(/Baca kod dalam Peti Dev\./)).toBeTruthy();
  });

  it("isn't there outside Demo Mode", async () => {
    backend.on("POST /api/club/auth/otp", { status: 202, body: { resendInSeconds: 30 } });
    renderInApp(<ClubSignIn />);
    sendByHand();
    expect(await screen.findByText(/We sent a code/)).toBeTruthy();
    expect(screen.queryByText(/Dev Inbox/)).toBeNull();
  });
});

describe("persona cards on the Demo Hub", () => {
  const origins = { club: "http://club.localhost:3000", admin: "http://admin.localhost:3000" };

  it("hop to the persona's site with a one-use token, persona picked", async () => {
    backend.on("POST /api/demo/hop", {
      status: 200,
      body: { token: "hop-token-hop-token-hop-token", expiresInSeconds: 60 },
    });
    renderInApp(<DemoHub origins={origins} />);

    fireEvent.click(await screen.findByRole("button", { name: /Use Siew Ling/ }));
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(
        `http://admin.localhost:3000/enter/hop?t=hop-token-hop-token-hop-token&persona=${STAFF[1].id}`,
      ),
    );
    expect(backend.callsTo("POST /api/demo/hop")[0]?.body).toEqual({ site: "admin" });

    fireEvent.click(screen.getByRole("button", { name: /Use Ahmad Rizal/ }));
    await waitFor(() => expect(backend.callsTo("POST /api/demo/hop")[1]?.body).toEqual({ site: "club" }));
  });

  it("show both lists with their stories, Tan's card off", async () => {
    renderInApp(<DemoHub origins={origins} />);
    expect(await screen.findByText("Cheras Branch Manager.")).toBeTruthy();
    expect(await screen.findByText("Buys a car in beat 8.")).toBeTruthy();
    const tan = screen.getByRole("button", { name: /Use Tan Mei Ling/ });
    expect(tan.hasAttribute("disabled") || tan.getAttribute("aria-disabled") === "true").toBe(true);
  });
});
