"use client";

import { Check, Copy, ExternalLink, Link2, Link2Off, RefreshCw } from "lucide-react";
import React, { useEffect, useState, useSyncExternalStore, useTransition } from "react";

import { rotateReportLinkAction, setReportSharingAction } from "@/app/(main-flat)/reports/actions";

const noopSubscribe = () => () => {};

export function sharePath(token: string) {
  return `/share/report/${token}`;
}

/**
 * Admin bar above a report: the secret link, copy, open, turn sharing off/on and issue a new link.
 * Anyone with the link can view the report without an account; a new link stops the old one.
 */
export function ReportShareBar({ slug, token, enabled }: { slug: string; token: string; enabled: boolean }) {
  const [state, setState] = useState({ token, enabled });
  const origin = useSyncExternalStore(noopSubscribe, () => window.location.origin, () => "");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(t);
  }, [copied]);

  const url = `${origin}${sharePath(state.token)}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setError(null);
    } catch {
      setError("Couldn’t copy. Select the link and copy it by hand.");
    }
  };

  const toggle = () =>
    startTransition(async () => {
      const next = !state.enabled;
      const res = await setReportSharingAction(slug, next);
      if (res.ok) {
        setState((s) => ({ ...s, enabled: next }));
        setError(null);
      } else setError(res.error);
    });

  const rotate = () =>
    startTransition(async () => {
      const res = await rotateReportLinkAction(slug);
      setConfirmRotate(false);
      if (res.ok && res.token) {
        setState({ token: res.token, enabled: true });
        setError(null);
      } else if (!res.ok) setError(res.error);
    });

  return (
    <div
      className="rounded-2xl p-3 sm:p-4"
      style={{ background: "var(--sb-card)", border: "1px solid var(--sb-border)", boxShadow: "var(--sb-shadow-soft, none)" }}
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="flex items-center gap-2.5">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
            style={{
              background: state.enabled
                ? "color-mix(in srgb, var(--sb-positive) 16%, transparent)"
                : "var(--sb-panel-hover, var(--sb-panel))",
              color: state.enabled ? "var(--sb-positive)" : "var(--sb-muted)",
            }}
          >
            {state.enabled ? <Link2 className="h-4 w-4" /> : <Link2Off className="h-4 w-4" />}
          </span>
          <div className="min-w-0">
            <div className="text-sm font-semibold" style={{ color: "var(--sb-text)" }}>
              {state.enabled ? "Shared by link" : "Sharing is off"}
            </div>
            <div className="text-xs" style={{ color: "var(--sb-muted)" }}>
              {state.enabled ? "Anyone with this link can view it, no account needed." : "The link shows “not found” until you turn it on."}
            </div>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-2 lg:ml-4">
          <input
            readOnly
            value={origin ? url : sharePath(state.token)}
            onFocus={(e) => e.currentTarget.select()}
            aria-label="Share link"
            className="min-w-0 flex-1 truncate rounded-lg px-3 py-2 font-mono text-xs outline-none"
            style={{
              background: "var(--sb-panel)",
              border: "1px solid var(--sb-border)",
              color: state.enabled ? "var(--sb-text)" : "var(--sb-muted)",
              textDecoration: state.enabled ? undefined : "line-through",
            }}
          />
          <button
            type="button"
            onClick={copy}
            disabled={!state.enabled}
            className="sb-button-secondary inline-flex shrink-0 items-center gap-1.5 text-xs disabled:opacity-50"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
          {state.enabled ? (
            <a
              href={sharePath(state.token)}
              target="_blank"
              rel="noreferrer"
              className="sb-button-secondary inline-flex shrink-0 items-center gap-1.5 text-xs"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open
            </a>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={toggle}
            disabled={pending}
            className="sb-button-secondary inline-flex items-center gap-1.5 text-xs disabled:opacity-50"
          >
            {state.enabled ? "Turn off" : "Turn on"}
          </button>
          {confirmRotate ? (
            <span className="inline-flex items-center gap-1.5 text-xs" style={{ color: "var(--sb-muted)" }}>
              Old link stops working.
              <button
                type="button"
                onClick={rotate}
                disabled={pending}
                className="sb-button-secondary text-xs disabled:opacity-50"
              >
                New link
              </button>
              <button type="button" onClick={() => setConfirmRotate(false)} className="text-xs underline">
                Cancel
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmRotate(true)}
              disabled={pending}
              className="sb-button-secondary inline-flex items-center gap-1.5 text-xs disabled:opacity-50"
              title="Make a new link and stop the old one"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
              New link
            </button>
          )}
        </div>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-xs" style={{ color: "var(--sb-error, #ef4444)" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
