// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EnquiriesScreen } from "@/components/showroom/enquiries";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import { ENQUIRY, enquiryBody } from "./support/showroom";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/showroom/enquiries" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const enquiries = (rows: Record<string, unknown>[]) =>
  backend.on("GET /api/admin/showroom/enquiries", { status: 200, body: { enquiries: rows } });

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  enquiries([enquiryBody()]);
});

const card = async () => (await screen.findAllByRole("article"))[0]!;

describe("the Enquiries page", () => {
  it("lists each Enquiry with the car, when it came, and the full phone with Call and WhatsApp", async () => {
    renderInApp(<EnquiriesScreen />);
    const enquiry = await card();
    expect(within(enquiry).getByRole("heading", { name: "Lee Kah Wai (demo)" })).toBeTruthy();
    expect(within(enquiry).getByText("2021 Mercedes-Benz C200 Avantgarde")).toBeTruthy();
    expect(within(enquiry).getByText(/^Asked .*11 Dec 2026.*16:45 · wants a test drive$/)).toBeTruthy();
    expect(within(enquiry).getByText("Open")).toBeTruthy();
    expect(within(enquiry).getByText("011-0000 1088")).toBeTruthy();
    expect(within(enquiry).getByRole("link", { name: "Call 011-0000 1088" }).textContent).toBe("Call");
    expect(within(enquiry).getByRole("link", { name: "WhatsApp 011-0000 1088" }).textContent).toBe("WhatsApp");
    expect(within(enquiry).getByRole("link", { name: "Call 011-0000 1088" }).getAttribute("href")).toBe(
      "tel:+601100001088",
    );
    expect(within(enquiry).getByRole("link", { name: "WhatsApp 011-0000 1088" }).getAttribute("href")).toBe(
      "https://wa.me/601100001088",
    );
  });

  it("marks an Enquiry as handled once it's dealt with", async () => {
    backend.on("POST /api/admin/showroom/enquiries/{id}/close", () => {
      enquiries([enquiryBody({ status: "closed" })]);
      return { status: 200, body: enquiryBody({ status: "closed" }) };
    });
    renderInApp(<EnquiriesScreen />);
    fireEvent.click(within(await card()).getByRole("button", { name: "Mark as handled" }));

    expect(await within(await card()).findByText("Handled")).toBeTruthy();
    expect(within(await card()).queryByRole("button", { name: "Mark as handled" })).toBeNull();
    expect(within(await card()).getByRole("status").textContent).toMatch(/^Marked as handled\./);
    expect(backend.callsTo("POST /api/admin/showroom/enquiries/{id}/close").map((c) => c.path)).toEqual([
      `/api/admin/showroom/enquiries/${ENQUIRY}/close`,
    ]);
  });

  it("takes it back with Undo, in case it was the wrong one", async () => {
    backend.on("POST /api/admin/showroom/enquiries/{id}/close", () => {
      enquiries([enquiryBody({ status: "closed" })]);
      return { status: 200, body: enquiryBody({ status: "closed" }) };
    });
    backend.on("POST /api/admin/showroom/enquiries/{id}/reopen", () => {
      enquiries([enquiryBody()]);
      return { status: 200, body: enquiryBody() };
    });
    renderInApp(<EnquiriesScreen />);
    fireEvent.click(within(await card()).getByRole("button", { name: "Mark as handled" }));
    fireEvent.click(await within(await card()).findByRole("button", { name: "Undo" }));

    expect(await within(await card()).findByRole("button", { name: "Mark as handled" })).toBeTruthy();
    expect(within(await card()).getByText("Open")).toBeTruthy();
    expect(within(await card()).queryByRole("button", { name: "Undo" })).toBeNull();
    expect(backend.callsTo("POST /api/admin/showroom/enquiries/{id}/reopen").map((c) => c.path)).toEqual([
      `/api/admin/showroom/enquiries/${ENQUIRY}/reopen`,
    ]);
  });

  it("offers no Undo on one handled before", async () => {
    enquiries([enquiryBody({ status: "closed" })]);
    renderInApp(<EnquiriesScreen />);
    expect(within(await card()).getByText("Handled")).toBeTruthy();
    expect(within(await card()).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("says so when someone else handled it first", async () => {
    backend.on("POST /api/admin/showroom/enquiries/{id}/close", problemReply("enquiry-closed", 409));
    renderInApp(<EnquiriesScreen />);
    fireEvent.click(within(await card()).getByRole("button", { name: "Mark as handled" }));
    expect(await screen.findByText("This Enquiry is already handled.")).toBeTruthy();
  });

  it("says when there are no Enquiries", async () => {
    enquiries([]);
    renderInApp(<EnquiriesScreen />);
    expect(await screen.findByText("No Enquiries yet")).toBeTruthy();
  });

  it("shows a skeleton while loading, and a retry with the trace id when loading fails", async () => {
    backend.on("GET /api/admin/showroom/enquiries", problemReply("internal", 500));
    renderInApp(<EnquiriesScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    enquiries([enquiryBody()]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await card()).toBeTruthy();
  });

  it("says when the role can't see Enquiries", async () => {
    backend.on("GET /api/admin/showroom/enquiries", problemReply("forbidden", 403));
    renderInApp(<EnquiriesScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("reads in Bahasa Melayu too", async () => {
    renderInApp(<EnquiriesScreen />, "ms");
    expect(await screen.findByRole("heading", { level: 1, name: "Pertanyaan" })).toBeTruthy();
    expect(within(await card()).getByRole("button", { name: "Tandakan sudah diuruskan" })).toBeTruthy();
  });
});
