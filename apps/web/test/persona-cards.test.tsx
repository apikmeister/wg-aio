// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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

  it("show the story's staff first, in story order, and fold everyone else away", async () => {
    const hafiz = {
      ...STAFF[1],
      id: "0193b6c0-0000-7000-8000-000000000103",
      name: "Hafiz",
      role: "detailer",
      story: "Cheras Detailer.",
      identifier: "hafiz@example.test",
    };
    backend.on("GET /api/demo/personas", { status: 200, body: { personas: [hafiz, STAFF[1], STAFF[0]] } });
    renderInApp(<AdminSignIn demo />);

    await screen.findByRole("button", { name: /Use Owner/ });
    const shown = screen.getAllByRole("button", { name: /^Use / }).map((b) => b.textContent);
    expect(shown).toEqual(["Use Owner (demo)", "Use Siew Ling"]);
    expect(screen.queryByRole("button", { name: "Use Hafiz" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Show all staff/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Use Hafiz" }));
    expect(field("Email or phone").value).toBe("hafiz@example.test");
  });

  it("open the rest when a hop picked someone outside the story", async () => {
    const hafiz = {
      ...STAFF[1],
      id: "0193b6c0-0000-7000-8000-000000000103",
      name: "Hafiz",
      identifier: "hafiz@example.test",
    };
    backend.on("GET /api/demo/personas", { status: 200, body: { personas: [...STAFF, hafiz] } });
    renderInApp(<AdminSignIn demo persona={hafiz.id} />);
    expect(await screen.findByRole("button", { name: "Use Hafiz" })).toBeTruthy();
    expect(field("Email or phone").value).toBe("hafiz@example.test");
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
    expect(screen.getByText("Available after Marcus records the sale.")).toBeTruthy();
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

  it("open a site with nobody picked from the buttons at the top", async () => {
    backend.on("POST /api/demo/hop", {
      status: 200,
      body: { token: "hop-token-hop-token-hop-token", expiresInSeconds: 60 },
    });
    renderInApp(<DemoHub origins={origins} />);
    fireEvent.click(screen.getByRole("button", { name: "Open WG Club" }));
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith("http://club.localhost:3000/enter/hop?t=hop-token-hop-token-hop-token"),
    );
  });
});

describe("the Demo Hub's story", () => {
  const origins = { club: "http://club.localhost:3000", admin: "http://admin.localhost:3000" };
  const HAFIZ = {
    ...STAFF[1],
    id: "0193b6c0-0000-7000-8000-000000000103",
    name: "Hafiz",
    role: "detailer",
    story: "Cheras Detailer. Has the Alphard in W2.",
    identifier: "hafiz@example.test",
  };
  const LIM = {
    ...CUSTOMERS[0],
    id: "0193b6c0-0000-7000-8000-000000000205",
    name: "Lim Wei Ken",
    phone: "+601100001005",
    story: "Black by the Owner's invitation.",
  };
  beforeEach(() => {
    backend.on("GET /api/demo/personas", (call) => ({
      status: 200,
      body: { personas: call.query.get("site") === "admin" ? [...STAFF, HAFIZ] : [...CUSTOMERS, LIM] },
    }));
  });

  const story = async () =>
    within(await screen.findByRole("region", { name: "Start here: the story" })).findAllByRole("listitem");

  it("comes first, in the order the demo meets them, each saying what you'll see", async () => {
    renderInApp(<DemoHub origins={origins} />);
    const rows = await story();
    expect(rows.map((r) => within(r).getByRole("button").getAttribute("aria-label"))).toEqual([
      null,
      "Use Ahmad Rizal",
      "Use Siew Ling",
      "Use Tan Mei Ling",
    ]);
    expect(within(rows[0]!).getByRole("button", { name: "Start as Owner" })).toBeTruthy();
    expect(within(rows[0]!).getByText("Starts the morning on the dashboard, across all three Branches.")).toBeTruthy();
    expect(within(rows[1]!).getByText("WG Club")).toBeTruthy();
    expect(within(rows[2]!).getByText("WG Admin · Branch Manager · Cheras")).toBeTruthy();
    const tan = within(rows[3]!).getByRole("button");
    expect(tan.hasAttribute("disabled") || tan.getAttribute("aria-disabled") === "true").toBe(true);
    expect(within(rows[3]!).getByText("Joins WG Club through that sale. Her card works after it.")).toBeTruthy();
  });

  it("keeps everyone else in groups, WG Club open and staff folded by Branch", async () => {
    backend.on("POST /api/demo/hop", {
      status: 200,
      body: { token: "hop-token-hop-token-hop-token", expiresInSeconds: 60 },
    });
    renderInApp(<DemoHub origins={origins} />);
    const rest = await screen.findByRole("region", { name: "Everyone else" });
    expect(within(rest).getByText("Black by the Owner's invitation.")).toBeTruthy();
    expect(within(rest).getByRole("button", { name: /Use Lim Wei Ken/ })).toBeTruthy();
    expect(within(rest).queryByRole("button", { name: /Use Hafiz/ })).toBeNull();
    // the story's people aren't listed twice
    expect(within(rest).queryByRole("button", { name: /Use Ahmad Rizal|Use Siew Ling/ })).toBeNull();

    fireEvent.click(within(rest).getByRole("button", { name: /Staff · Cheras/ }));
    fireEvent.click(await within(rest).findByRole("button", { name: /Use Hafiz/ }));
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(
        `http://admin.localhost:3000/enter/hop?t=hop-token-hop-token-hop-token&persona=${HAFIZ.id}`,
      ),
    );
  });

  it("shows the error and a retry when a list can't load", async () => {
    backend.on("GET /api/demo/personas", problemReply("internal", 500));
    renderInApp(<DemoHub origins={origins} />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("reads in Malay too", async () => {
    renderInApp(<DemoHub origins={origins} />, "ms");
    const rows = await within(await screen.findByRole("region", { name: "Mula di sini: jalan cerita" })).findAllByRole(
      "listitem",
    );
    expect(within(rows[1]!).getByText("Menempah Civicnya dari telefon dan membayar Deposit.")).toBeTruthy();
    expect(within(rows[1]!).getByRole("button", { name: "Guna Ahmad Rizal" })).toBeTruthy();
  });
});
