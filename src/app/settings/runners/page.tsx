"use client";

import { AlertCircle, CheckCircle2, Clock3, Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ApiClient } from "@/lib/api";
import {
  REGISTRATION_MESSAGES,
  registerRunner,
  validateRunnerRegistration,
  type RunnerRegistrationField,
  type RunnerRegistrationResult,
} from "@/lib/runners/registration";

const runners = [
  { name: "hosted-eu-1", mode: "Hosted", version: "1.8.2", heartbeat: "12s ago", health: "healthy", lease: "idle" },
  { name: "local-payments", mode: "Local", version: "1.8.1", heartbeat: "4m ago", health: "offline", lease: "expired" },
];

type FormValues = {
  name: string;
  mode: "hosted" | "local";
  version: string;
  capabilities: string;
};

const EMPTY_FORM: FormValues = {
  name: "",
  mode: "hosted",
  version: "",
  capabilities: "",
};

const inputClass =
  "mt-2 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-cyan-100 aria-invalid:border-red-400";

export default function RunnersPage() {
  const [showForm, setShowForm] = useState(false);
  const [values, setValues] = useState<FormValues>(EMPTY_FORM);
  const [errors, setErrors] = useState<Partial<Record<RunnerRegistrationField, string>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<RunnerRegistrationResult>();
  const feedbackRef = useRef<HTMLDivElement>(null);
  const skipFeedbackFocus = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const modeRef = useRef<HTMLSelectElement>(null);
  const versionRef = useRef<HTMLInputElement>(null);
  const capabilitiesRef = useRef<HTMLInputElement>(null);
  const client = useMemo(
    () =>
      new ApiClient({
        baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000",
      }),
    [],
  );

  useEffect(() => {
    if (!result) return;
    if (skipFeedbackFocus.current) {
      skipFeedbackFocus.current = false;
      return;
    }
    feedbackRef.current?.focus();
  }, [result]);

  function openForm() {
    setShowForm(true);
    setValues(EMPTY_FORM);
    setErrors({});
    setResult(undefined);
  }

  function closeForm() {
    setShowForm(false);
    setValues(EMPTY_FORM);
    setErrors({});
    setResult(undefined);
  }

  function update(field: RunnerRegistrationField, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setResult(undefined);
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function focusField(field: RunnerRegistrationField) {
    const refs = {
      name: nameRef,
      mode: modeRef,
      version: versionRef,
      capabilities: capabilitiesRef,
    };
    refs[field].current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const checked = validateRunnerRegistration(values);
    if (!checked.ok) {
      setErrors(checked.errors);
      if (checked.clear.length > 0) {
        setValues((current) => {
          const next = { ...current };
          for (const field of checked.clear) {
            next[field] = "";
          }
          return next;
        });
      }
      skipFeedbackFocus.current = true;
      setResult({
        state: "rejected",
        message: "Check the highlighted fields before submitting.",
      });
      const firstInvalid = (
        ["name", "mode", "version", "capabilities"] as const
      ).find((field) => checked.errors[field]);
      if (firstInvalid) focusField(firstInvalid);
      return;
    }

    setErrors({});
    setResult(undefined);
    setSubmitting(true);
    try {
      setResult(await registerRunner(client, checked.value, crypto.randomUUID()));
    } catch {
      setResult({ state: "error", message: REGISTRATION_MESSAGES.error });
    } finally {
      setSubmitting(false);
    }
  }

  const message = result
    ? result.state === "pending" || result.state === "accepted"
      ? REGISTRATION_MESSAGES[result.state]
      : result.message
    : undefined;
  const isErrorResult =
    result !== undefined && result.state !== "pending" && result.state !== "accepted";
  const badge =
    result === undefined
      ? undefined
      : result.state === "accepted"
        ? { tone: "success" as const, label: "accepted" }
        : result.state === "pending"
          ? { tone: "info" as const, label: "pending" }
          : result.state === "conflict"
            ? { tone: "warning" as const, label: "conflict" }
            : result.state === "stale"
              ? { tone: "warning" as const, label: "stale" }
              : result.state === "rejected"
                ? { tone: "danger" as const, label: "rejected" }
                : result.state === "unauthorized"
                  ? { tone: "danger" as const, label: "unauthorized" }
                  : { tone: "danger" as const, label: "error" };

  return (
    <AppShell
      title="Runner inventory"
      description="Operate hosted and local execution capacity."
    >
      <div className="flex justify-end">
        {!showForm && (
          <Button type="button" onClick={openForm}>
            Register runner
          </Button>
        )}
      </div>

      {showForm && (
        <section
          id="runner-registration"
          aria-labelledby="runner-registration-heading"
          className="mt-4 rounded-lg border border-line bg-surface p-5 shadow-panel"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id="runner-registration-heading" className="font-semibold">
                Register runner
              </h2>
              <p className="mt-1 text-sm text-muted">
                Submit runner metadata only. Registration tokens, keys, and other
                secrets stay on the runner host.
              </p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={closeForm}>
              Cancel
            </Button>
          </div>

          <form
            aria-label="Runner registration"
            aria-busy={submitting}
            noValidate
            onSubmit={submit}
            className="mt-5 grid gap-4 md:grid-cols-2"
          >
            <div>
              <label htmlFor="runner-name" className="block text-sm font-semibold">
                Runner name
              </label>
              <input
                ref={nameRef}
                id="runner-name"
                name="runner-name"
                type="text"
                autoComplete="off"
                value={values.name}
                aria-required="true"
                aria-invalid={Boolean(errors.name)}
                aria-describedby={`runner-name-hint${errors.name ? " runner-name-error" : ""}`}
                onChange={(event) => update("name", event.target.value)}
                className={inputClass}
              />
              <p id="runner-name-hint" className="mt-1 text-xs text-muted">
                Lowercase letters, numbers, and hyphens.
              </p>
              {errors.name && (
                <p id="runner-name-error" className="mt-1 text-xs text-red-700">
                  {errors.name}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="runner-mode" className="block text-sm font-semibold">
                Mode
              </label>
              <select
                ref={modeRef}
                id="runner-mode"
                name="runner-mode"
                value={values.mode}
                aria-required="true"
                aria-invalid={Boolean(errors.mode)}
                aria-describedby={`runner-mode-hint${errors.mode ? " runner-mode-error" : ""}`}
                onChange={(event) => update("mode", event.target.value)}
                className={inputClass}
              >
                <option value="hosted">Hosted</option>
                <option value="local">Local</option>
              </select>
              <p id="runner-mode-hint" className="mt-1 text-xs text-muted">
                Hosted runs in the control plane; local stays on your network.
              </p>
              {errors.mode && (
                <p id="runner-mode-error" className="mt-1 text-xs text-red-700">
                  {errors.mode}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="runner-version" className="block text-sm font-semibold">
                Version
              </label>
              <input
                ref={versionRef}
                id="runner-version"
                name="runner-version"
                type="text"
                autoComplete="off"
                placeholder="1.8.2"
                value={values.version}
                aria-required="true"
                aria-invalid={Boolean(errors.version)}
                aria-describedby={`runner-version-hint${errors.version ? " runner-version-error" : ""}`}
                onChange={(event) => update("version", event.target.value)}
                className={inputClass}
              />
              <p id="runner-version-hint" className="mt-1 text-xs text-muted">
                Semantic version reported by the runner.
              </p>
              {errors.version && (
                <p id="runner-version-error" className="mt-1 text-xs text-red-700">
                  {errors.version}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="runner-capabilities" className="block text-sm font-semibold">
                Capabilities
              </label>
              <input
                ref={capabilitiesRef}
                id="runner-capabilities"
                name="runner-capabilities"
                type="text"
                autoComplete="off"
                placeholder="sep-1, sep-6"
                value={values.capabilities}
                aria-invalid={Boolean(errors.capabilities)}
                aria-describedby={`runner-capabilities-hint${errors.capabilities ? " runner-capabilities-error" : ""}`}
                onChange={(event) => update("capabilities", event.target.value)}
                className={inputClass}
              />
              <p id="runner-capabilities-hint" className="mt-1 text-xs text-muted">
                Comma-separated tags; leave blank if none.
              </p>
              {errors.capabilities && (
                <p id="runner-capabilities-error" className="mt-1 text-xs text-red-700">
                  {errors.capabilities}
                </p>
              )}
            </div>

            <div className="md:col-span-2">
              <Button type="submit" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2
                      aria-hidden="true"
                      className="animate-spin motion-reduce:animate-none"
                      size={16}
                    />
                    Registering runner
                  </>
                ) : (
                  "Register runner"
                )}
              </Button>
            </div>
          </form>

          {result && message && badge && (
            <div
              ref={feedbackRef}
              tabIndex={-1}
              role={isErrorResult ? "alert" : "status"}
              aria-live={isErrorResult ? "assertive" : "polite"}
              aria-atomic="true"
              className={`mt-5 rounded-md border p-4 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                result.state === "accepted"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : result.state === "pending" || result.state === "conflict" || result.state === "stale"
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : "border-red-200 bg-red-50 text-red-800"
              }`}
            >
              <div className="flex items-center gap-2">
                {result.state === "accepted" ? (
                  <CheckCircle2 aria-hidden="true" size={17} />
                ) : result.state === "pending" ? (
                  <Clock3 aria-hidden="true" size={17} />
                ) : (
                  <AlertCircle aria-hidden="true" size={17} />
                )}
                <StatusBadge status={badge.tone}>{badge.label}</StatusBadge>
                <span>{message}</span>
              </div>
              {(result.state === "accepted" || result.state === "pending") &&
                result.runner && (
                  <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                    {result.runner.id && (
                      <div>
                        <dt className="font-semibold">Runner ID</dt>
                        <dd>
                          <code>{result.runner.id}</code>
                        </dd>
                      </div>
                    )}
                    {result.runner.name && (
                      <div>
                        <dt className="font-semibold">Name</dt>
                        <dd>{result.runner.name}</dd>
                      </div>
                    )}
                    {result.runner.mode && (
                      <div>
                        <dt className="font-semibold">Mode</dt>
                        <dd>{result.runner.mode}</dd>
                      </div>
                    )}
                    {result.runner.version && (
                      <div>
                        <dt className="font-semibold">Version</dt>
                        <dd>{result.runner.version}</dd>
                      </div>
                    )}
                  </dl>
                )}
            </div>
          )}
        </section>
      )}

      <div className="mt-4 overflow-hidden rounded-lg border border-line bg-surface">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Registered runners</caption>
          <thead className="border-b border-line bg-canvas text-xs uppercase text-muted">
            <tr>
              {["Runner", "Mode", "Version", "Heartbeat", "Health", "Lease"].map((head) => (
                <th key={head} className="px-4 py-3">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {runners.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted">
                  No runners registered yet.
                </td>
              </tr>
            ) : (
              runners.map((runner) => (
                <tr key={runner.name}>
                  <td className="px-4 py-3 font-semibold">{runner.name}</td>
                  <td className="px-4 py-3">{runner.mode}</td>
                  <td className="px-4 py-3">{runner.version}</td>
                  <td className="px-4 py-3 text-muted">{runner.heartbeat}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={runner.health === "healthy" ? "success" : "danger"}>
                      {runner.health}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-3">{runner.lease}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
