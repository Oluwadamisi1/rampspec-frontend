// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import RunnersPage from "./page";

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: () => null },
    json: async () => body,
  } as Response;
}

const fetchMock = vi.fn();

function openForm() {
  render(<RunnersPage />);
  fireEvent.click(screen.getByRole("button", { name: "Register runner" }));
  return screen.getByRole("form", { name: "Runner registration" });
}

function fillForm(overrides: Partial<Record<"name" | "mode" | "version" | "capabilities", string>> = {}) {
  fireEvent.change(screen.getByLabelText("Runner name"), {
    target: { value: overrides.name ?? "local-payments" },
  });
  fireEvent.change(screen.getByLabelText("Mode"), {
    target: { value: overrides.mode ?? "local" },
  });
  fireEvent.change(screen.getByLabelText("Version"), {
    target: { value: overrides.version ?? "1.8.2" },
  });
  fireEvent.change(screen.getByLabelText("Capabilities"), {
    target: { value: overrides.capabilities ?? "sep-1, sep-6" },
  });
}

function submitForm() {
  fireEvent.click(screen.getByRole("button", { name: "Register runner" }));
}

describe("RunnersPage registration", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("opens a metadata-only form with labelled fields and no secret inputs", () => {
    render(<RunnersPage />);
    expect(screen.queryByRole("form")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Register runner" }));
    const form = screen.getByRole("form", { name: "Runner registration" });

    expect(screen.getByLabelText("Runner name")).toBeTruthy();
    expect(screen.getByLabelText("Mode")).toBeTruthy();
    expect(screen.getByLabelText("Version")).toBeTruthy();
    expect(screen.getByLabelText("Capabilities")).toBeTruthy();
    expect(form.querySelectorAll("input, select")).toHaveLength(4);
    expect(screen.queryByLabelText(/token|secret|password|api key/i)).toBeNull();
    expect(
      screen.getByText(/registration tokens, keys, and other secrets stay on the runner host/i),
    ).toBeTruthy();
  });

  it("validates fields, links errors, and focuses the first invalid field", () => {
    openForm();
    submitForm();

    const name = screen.getByLabelText("Runner name");
    expect(screen.getByText("Runner name is required.")).toBeTruthy();
    expect(screen.getByText("Runner version is required.")).toBeTruthy();
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(name.getAttribute("aria-describedby")).toContain("runner-name-error");
    expect(document.activeElement).toBe(name);
    expect(screen.getByRole("alert").textContent).toContain(
      "Check the highlighted fields before submitting.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects credential-like metadata without keeping or echoing the value", () => {
    openForm();
    fillForm({ name: "token=super-secret-value" });
    submitForm();

    expect((screen.getByLabelText("Runner name") as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/Remove credentials/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("super-secret-value");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows loading, then accepted state with backend-returned details", async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const form = openForm();
    fillForm();
    submitForm();

    const submitting = screen.getByRole("button", { name: /Registering runner/i });
    expect((submitting as HTMLButtonElement).disabled).toBe(true);
    expect(form.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      resolveFetch?.(
        jsonResponse(201, {
          status: "accepted",
          runner: { id: "rnr_123", name: "local-payments", mode: "local", version: "1.8.2" },
        }),
      );
    });

    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Runner registration accepted.");
    expect(status.textContent).toContain("rnr_123");
    expect(status.textContent).toContain("local-payments");
    expect(document.activeElement).toBe(status);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:4000/v1/runners");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBeTruthy();
    expect(JSON.parse(String(init.body))).toEqual({
      name: "local-payments",
      mode: "local",
      version: "1.8.2",
      capabilities: ["sep-1", "sep-6"],
    });
  });

  it("shows pending state and its registration reference", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(202, { status: "pending", registration: { id: "reg_456" } }),
    );
    openForm();
    fillForm();
    submitForm();

    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Registration pending.");
    expect(status.textContent).toContain("reg_456");
    expect(status.textContent).toContain("pending");
  });

  it.each([
    [409, { type: "about:blank", title: "Conflict", status: 409 }, "conflict"],
    [422, { type: "about:blank", title: "Rejected", status: 422 }, "rejected"],
    [403, { type: "about:blank", title: "Denied", status: 403 }, "unauthorized"],
    [412, { type: "about:blank", title: "Stale", status: 412 }, "stale"],
    [500, { type: "about:blank", title: "Oops", status: 500 }, "error"],
    [400, { type: "about:blank", title: "Bad", status: 400 }, "rejected"],
  ] as const)("shows terminal feedback for HTTP %i and preserves input", async (statusCode, body, label) => {
    fetchMock.mockResolvedValue(jsonResponse(statusCode, body));
    openForm();
    fillForm();
    submitForm();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(label);
    expect((screen.getByLabelText("Runner name") as HTMLInputElement).value).toBe("local-payments");
    expect(screen.getByRole("button", { name: "Register runner" })).toBeTruthy();
  });

  it("handles network errors and an unauthorized response body", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    openForm();
    fillForm();
    submitForm();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "The runner could not be registered",
    );

    cleanup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { state: "unauthorized", detail: "token=hidden" }),
    );
    openForm();
    fillForm();
    submitForm();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("unauthorized");
    expect(alert.textContent).not.toContain("hidden");
  });

  it("accepts boundary metadata and rejects an over-long name", async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { status: "accepted" }));
    openForm();
    fillForm({
      name: "a".repeat(63),
      version: "1.0.0-alpha.1",
      capabilities: Array.from({ length: 16 }, (_, index) => `cap-${String(index)}`).join(","),
    });
    submitForm();
    expect((await screen.findByRole("status")).textContent).toContain(
      "Runner registration accepted.",
    );

    cleanup();
    fetchMock.mockClear();
    openForm();
    fillForm({ name: "a".repeat(64) });
    submitForm();
    await waitFor(() => {
      expect(screen.getByText(/Use 1-63 lowercase letters/)).toBeTruthy();
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the existing runner inventory and lets the form be cancelled", () => {
    render(<RunnersPage />);
    expect(screen.getByText("hosted-eu-1")).toBeTruthy();
    expect(screen.getByText("local-payments")).toBeTruthy();
    expect(screen.getByText("Registered runners")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Register runner" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByRole("button", { name: "Register runner" })).toBeTruthy();
    expect(screen.getByText("hosted-eu-1")).toBeTruthy();
  });
});
