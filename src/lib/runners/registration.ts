import { ApiError, type ApiClient, type ProblemDetails } from "@/lib/api";

export type RunnerMode = "hosted" | "local";

export type RunnerRegistrationInput = {
  name: string;
  mode: RunnerMode;
  version: string;
  capabilities: string[];
};

export type RunnerRegistrationSummary = {
  id?: string;
  name?: string;
  mode?: string;
  version?: string;
  capabilities?: string[];
};

export type RunnerRegistrationState =
  | "pending"
  | "accepted"
  | "conflict"
  | "rejected"
  | "unauthorized"
  | "stale"
  | "error";

export type RunnerRegistrationResult =
  | { state: "pending"; runner?: RunnerRegistrationSummary }
  | { state: "accepted"; runner?: RunnerRegistrationSummary }
  | {
      state: Exclude<RunnerRegistrationState, "pending" | "accepted">;
      message: string;
    };

export type RunnerRegistrationFields = {
  name: string;
  mode: string;
  version: string;
  capabilities: string;
};

export type RunnerRegistrationField = keyof RunnerRegistrationFields;
export type RunnerRegistrationClearField = Exclude<RunnerRegistrationField, "mode">;

export type RunnerRegistrationValidation =
  | { ok: true; value: RunnerRegistrationInput }
  | {
      ok: false;
      errors: Partial<Record<RunnerRegistrationField, string>>;
      clear: RunnerRegistrationClearField[];
    };

export const REGISTRATION_MESSAGES = {
  pending: "Registration pending. The runner will appear once the control plane accepts it.",
  accepted: "Runner registration accepted.",
  conflict: "Runner name conflict. A runner with this name is already registered.",
  rejected: "Registration rejected. Check the metadata and try again.",
  unauthorized: "Registration unauthorized. You do not have permission to register runners.",
  stale: "Runner inventory is stale. Refresh and try again.",
  error: "Registration error. The runner could not be registered. Try again.",
} as const;

const CREDENTIAL_ERROR = "Remove credentials; only non-secret metadata is allowed.";
const NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const CAPABILITY_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,39}$/i;
const SECRET_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:bearer\s+[a-z0-9._~+/=-]{8,}|(?:token|secret|password|passwd|api[_-]?key|private[_-]?key)\s*[:=])/i;

function looksLikeSecret(value: string): boolean {
  return SECRET_PATTERN.test(value);
}

export function validateRunnerRegistration(
  fields: RunnerRegistrationFields,
): RunnerRegistrationValidation {
  const errors: Partial<Record<RunnerRegistrationField, string>> = {};
  const clear: RunnerRegistrationClearField[] = [];

  const name = fields.name.trim();
  if (!name) {
    errors.name = "Runner name is required.";
  } else if (looksLikeSecret(name)) {
    errors.name = CREDENTIAL_ERROR;
    clear.push("name");
  } else if (name.length > 63 || !NAME_PATTERN.test(name)) {
    errors.name = "Use 1-63 lowercase letters, numbers, or hyphens.";
  }

  const mode = fields.mode.trim().toLowerCase();
  if (mode !== "hosted" && mode !== "local") {
    errors.mode = "Select hosted or local mode.";
  }

  const version = fields.version.trim();
  if (!version) {
    errors.version = "Runner version is required.";
  } else if (looksLikeSecret(version)) {
    errors.version = CREDENTIAL_ERROR;
    clear.push("version");
  } else if (version.length > 32 || !VERSION_PATTERN.test(version)) {
    errors.version = "Use a semantic version such as 1.8.2.";
  }

  const capabilities: string[] = [];
  const tags = fields.capabilities
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
  if (tags.length > 16) {
    errors.capabilities = "List at most 16 capabilities.";
  } else {
    const seen = new Set<string>();
    for (const tag of tags) {
      if (looksLikeSecret(tag)) {
        errors.capabilities = CREDENTIAL_ERROR;
        clear.push("capabilities");
        capabilities.length = 0;
        break;
      }
      if (!CAPABILITY_PATTERN.test(tag)) {
        errors.capabilities = "Use comma-separated tags of up to 40 letters, numbers, or ._: -.";
        capabilities.length = 0;
        break;
      }
      const key = tag.toLowerCase();
      if (seen.has(key)) {
        errors.capabilities = "List each capability once.";
        capabilities.length = 0;
        break;
      }
      seen.add(key);
      capabilities.push(tag);
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors, clear };
  }

  return {
    ok: true,
    value: {
      name,
      mode: mode as RunnerMode,
      version,
      capabilities,
    },
  };
}

export async function registerRunner(
  client: Pick<ApiClient, "post">,
  input: RunnerRegistrationInput,
  idempotencyKey: string,
): Promise<RunnerRegistrationResult> {
  try {
    const response = await client.post<unknown>(
      "/v1/runners",
      input,
      idempotencyKey,
    );
    return interpretResponse(response);
  } catch (error) {
    if (error instanceof ApiError) {
      return fromProblem(error.problem);
    }
    return failure("error");
  }
}

function failure(
  state: Exclude<RunnerRegistrationState, "pending" | "accepted">,
): RunnerRegistrationResult {
  return { state, message: REGISTRATION_MESSAGES[state] };
}

function fromProblem(problem: ProblemDetails): RunnerRegistrationResult {
  switch (problem.status) {
    case 401:
    case 403:
      return failure("unauthorized");
    case 409:
      return failure(problem.code?.toUpperCase().includes("STALE") ? "stale" : "conflict");
    case 400:
    case 422:
      return failure("rejected");
    case 412:
      return failure("stale");
    default:
      return failure("error");
  }
}

function interpretResponse(body: unknown): RunnerRegistrationResult {
  if (!isRecord(body)) {
    return { state: "accepted" };
  }
  const rawState =
    typeof body.state === "string"
      ? body.state
      : typeof body.status === "string"
        ? body.status
        : undefined;
  const state = rawState?.toLowerCase();
  const runner = summaryFrom(body);

  if (state === "pending") return { state: "pending", runner };
  if (state === "accepted" || state === undefined) return { state: "accepted", runner };
  if (
    state === "conflict" ||
    state === "rejected" ||
    state === "unauthorized" ||
    state === "stale" ||
    state === "error"
  ) {
    return failure(state);
  }
  return failure("error");
}

function summaryFrom(body: Record<string, unknown>): RunnerRegistrationSummary | undefined {
  const source = isRecord(body.runner)
    ? body.runner
    : isRecord(body.registration)
      ? body.registration
      : body;
  const summary: RunnerRegistrationSummary = {};
  const id =
    typeof source.id === "string"
      ? source.id
      : typeof source.runnerId === "string"
        ? source.runnerId
        : undefined;
  if (id) summary.id = id;
  if (typeof source.name === "string") summary.name = source.name;
  if (typeof source.mode === "string") summary.mode = source.mode;
  if (typeof source.version === "string") summary.version = source.version;
  if (Array.isArray(source.capabilities)) {
    summary.capabilities = source.capabilities.filter(
      (value): value is string => typeof value === "string",
    );
  }
  return Object.keys(summary).length > 0 ? summary : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
