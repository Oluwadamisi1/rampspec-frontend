import { describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api";

import {
  REGISTRATION_MESSAGES,
  registerRunner,
  validateRunnerRegistration,
} from "./registration";

const validInput = {
  name: "local-payments",
  mode: "local" as const,
  version: "1.8.2",
  capabilities: ["sep-1", "sep-6"],
};

const validFields = {
  name: " local-payments ",
  mode: "local",
  version: " 1.8.2 ",
  capabilities: "sep-1, sep-6",
};

describe("validateRunnerRegistration", () => {
  it("normalizes valid metadata and capabilities", () => {
    expect(validateRunnerRegistration(validFields)).toEqual({
      ok: true,
      value: validInput,
    });
  });

  it("accepts boundary lengths and an optional capability list", () => {
    const name = "a".repeat(63);
    const capabilities = Array.from({ length: 16 }, (_, index) => `cap-${String(index)}`);
    expect(
      validateRunnerRegistration({
        name,
        mode: "hosted",
        version: "1.8.2-beta.1",
        capabilities: capabilities.join(","),
      }),
    ).toMatchObject({ ok: true, value: { name, capabilities } });

    expect(
      validateRunnerRegistration({ name: "a", mode: "hosted", version: "0.0.0", capabilities: "" }),
    ).toEqual({
      ok: true,
      value: { name: "a", mode: "hosted", version: "0.0.0", capabilities: [] },
    });
  });

  it.each([
    ["missing name", { ...validFields, name: " " }, "name"],
    ["64 character name", { ...validFields, name: "a".repeat(64) }, "name"],
    ["uppercase name", { ...validFields, name: "Local-Payments" }, "name"],
    ["unsupported mode", { ...validFields, mode: "remote" }, "mode"],
    ["missing version", { ...validFields, version: "" }, "version"],
    ["invalid version", { ...validFields, version: "latest" }, "version"],
    ["oversized version", { ...validFields, version: `1.0.0-${"a".repeat(30)}` }, "version"],
    ["invalid capability", { ...validFields, capabilities: "sep 1" }, "capabilities"],
    ["duplicate capability", { ...validFields, capabilities: "sep-1, SEP-1" }, "capabilities"],
    [
      "too many capabilities",
      {
        ...validFields,
        capabilities: Array.from({ length: 17 }, (_, index) => `cap-${String(index)}`).join(","),
      },
      "capabilities",
    ],
  ])("rejects %s", (_label, fields, field) => {
    const result = validateRunnerRegistration(fields);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[field as keyof typeof result.errors]).toBeDefined();
    }
  });

  it("rejects credential-like input without echoing it", () => {
    const credentialValue = ["tok", "en=super-secret-value"].join("");
    const result = validateRunnerRegistration({ ...validFields, name: credentialValue });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.name).toContain("Remove credentials");
      expect(result.clear).toContain("name");
      expect(JSON.stringify(result)).not.toContain(credentialValue);
    }

    const capability = validateRunnerRegistration({
      ...validFields,
      capabilities: "sep-1, api_key:another-secret",
    });
    expect(capability.ok).toBe(false);
    if (!capability.ok) {
      expect(capability.clear).toContain("capabilities");
      expect(JSON.stringify(capability)).not.toContain("another-secret");
    }
  });
});

describe("registerRunner", () => {
  it("posts metadata with an idempotency key and reads accepted runners", async () => {
    const post = vi.fn().mockResolvedValue({
      status: "accepted",
      runner: { id: "rnr_1", name: "local-payments", mode: "local", version: "1.8.2" },
    });

    const result = await registerRunner({ post } as never, validInput, "key-1");

    expect(post).toHaveBeenCalledWith("/v1/runners", validInput, "key-1");
    expect(result).toEqual({
      state: "accepted",
      runner: { id: "rnr_1", name: "local-payments", mode: "local", version: "1.8.2" },
    });
  });

  it("reads pending registrations and response-level failure states", async () => {
    const post = vi
      .fn()
      .mockResolvedValueOnce({
        state: "pending",
        registration: { id: "reg_1", name: "local-payments" },
      })
      .mockResolvedValueOnce({ state: "conflict" })
      .mockResolvedValueOnce({ status: "REJECTED" })
      .mockResolvedValueOnce({ state: "unauthorized" })
      .mockResolvedValueOnce({ state: "stale" })
      .mockResolvedValueOnce({ state: "unexpected" })
      .mockResolvedValueOnce(null);

    const client = { post } as never;
    await expect(registerRunner(client, validInput, "key")).resolves.toEqual({
      state: "pending",
      runner: { id: "reg_1", name: "local-payments" },
    });
    await expect(registerRunner(client, validInput, "key")).resolves.toEqual({
      state: "conflict",
      message: REGISTRATION_MESSAGES.conflict,
    });
    await expect(registerRunner(client, validInput, "key")).resolves.toEqual({
      state: "rejected",
      message: REGISTRATION_MESSAGES.rejected,
    });
    await expect(registerRunner(client, validInput, "key")).resolves.toEqual({
      state: "unauthorized",
      message: REGISTRATION_MESSAGES.unauthorized,
    });
    await expect(registerRunner(client, validInput, "key")).resolves.toEqual({
      state: "stale",
      message: REGISTRATION_MESSAGES.stale,
    });
    await expect(registerRunner(client, validInput, "key")).resolves.toEqual({
      state: "error",
      message: REGISTRATION_MESSAGES.error,
    });
    await expect(registerRunner(client, validInput, "key")).resolves.toEqual({
      state: "accepted",
      runner: undefined,
    });
  });

  it.each([
    [401, "unauthorized"],
    [403, "unauthorized"],
    [400, "rejected"],
    [422, "rejected"],
    [409, "conflict"],
    [412, "stale"],
    [500, "error"],
    [503, "error"],
  ] as const)("maps API status %i to %s without echoing problem details", async (status, state) => {
    const post = vi.fn().mockRejectedValue(
      new ApiError({
        type: "about:blank",
        title: "Request failed",
        status,
        detail: "token=super-secret-value",
      }),
    );

    const result = await registerRunner({ post } as never, validInput, "key");

    expect(result).toEqual({ state, message: REGISTRATION_MESSAGES[state] });
    expect(JSON.stringify(result)).not.toContain("super-secret-value");
  });

  it("maps stale conflict codes and non-API errors", async () => {
    const post = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({ type: "about:blank", title: "Conflict", status: 409, code: "STALE_WRITE" }),
      )
      .mockRejectedValueOnce(new Error("network unavailable"));

    const client = { post } as never;
    await expect(registerRunner(client, validInput, "key")).resolves.toEqual({
      state: "stale",
      message: REGISTRATION_MESSAGES.stale,
    });
    await expect(registerRunner(client, validInput, "key")).resolves.toEqual({
      state: "error",
      message: REGISTRATION_MESSAGES.error,
    });
  });
});
