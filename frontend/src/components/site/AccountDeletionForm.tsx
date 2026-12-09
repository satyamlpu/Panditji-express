"use client";

import { useState } from "react";

type AppType = "customer" | "partner";

// Posts a genuine deletion request to the backend via the same-origin proxy
// (/api/backend → FastAPI /api/v1/public/account-deletion-request). This is the
// working request mechanism Google Play requires, not just instructions.
export function AccountDeletionForm() {
  const [appType, setAppType] = useState<AppType>("customer");
  const [contact, setContact] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (contact.trim().length < 3) {
      setState("error");
      setMessage("Please enter the phone number or email on your account.");
      return;
    }
    setState("sending");
    try {
      const res = await fetch(
        "/api/backend/api/v1/public/account-deletion-request",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ app_type: appType, contact, website }),
        },
      );
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setState("done");
        setMessage(
          data?.message ??
            "Your deletion request has been received. We will verify your identity and delete your account and data within 30 days.",
        );
      } else {
        setState("error");
        setMessage(
          data?.error?.message ??
            "Something went wrong. Please email support@panditjiexpress.in instead.",
        );
      }
    } catch {
      setState("error");
      setMessage("Network error. Please email support@panditjiexpress.in instead.");
    }
  }

  if (state === "done") {
    return (
      <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-green-800">
        {message}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-gray-900">Which app?</label>
        <select
          value={appType}
          onChange={(e) => setAppType(e.target.value as AppType)}
          className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2"
        >
          <option value="customer">Panditji Express (Customer)</option>
          <option value="partner">Panditji Express Partner</option>
        </select>
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-900">
          Phone number or email on your account
        </label>
        <input
          type="text"
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          placeholder="+91XXXXXXXXXX"
          className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2"
          required
        />
      </div>
      {/* Honeypot — hidden from real users */}
      <input
        type="text"
        tabIndex={-1}
        autoComplete="off"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        className="hidden"
        aria-hidden="true"
      />
      {state === "error" && <p className="text-sm text-red-600">{message}</p>}
      <button
        type="submit"
        disabled={state === "sending"}
        className="rounded-md bg-orange-600 px-5 py-2.5 font-medium text-white disabled:opacity-60"
      >
        {state === "sending" ? "Sending…" : "Request account deletion"}
      </button>
    </form>
  );
}
