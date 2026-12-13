import type { Metadata } from "next";
import { AccountDeletionForm } from "@/components/site/AccountDeletionForm";

// Self-contained (not CMS-backed) so the Google Play required "delete account"
// URL is always reachable even before CMS content is authored. Content is
// static and safe to serve publicly.
export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Delete Your Account & Data | Panditji Express",
  description:
    "How to request deletion of your Panditji Express account and associated data, what is removed, and what we are legally required to retain.",
  alternates: { canonical: "/account-deletion" },
};

const SUPPORT_EMAIL = "panditjiexpress@gmail.com";

export default function AccountDeletionPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <p className="text-sm font-medium uppercase tracking-wide text-orange-600">
        Account & Data
      </p>
      <h1 className="mt-2 text-3xl font-bold text-gray-900">
        Delete your account and data
      </h1>
      <p className="mt-4 text-gray-700">
        This page explains how to request deletion of your Panditji Express
        account (customer app <code>com.panditjiexpress.customer</code> and
        partner app <code>com.panditjiexpress.partner</code>) and the personal
        data associated with it.
      </p>

      <section className="mt-8 space-y-3">
        <h2 className="text-xl font-semibold text-gray-900">
          How to request deletion
        </h2>
        <p className="text-gray-700">
          <strong>Fastest — in the app:</strong> open{" "}
          <em>Profile → Delete account</em> and confirm. Because you are signed
          in, your account and personal data are deleted immediately.
        </p>
        <p className="text-gray-700">
          <strong>Or request it here.</strong> Submit the form below and we will
          verify your identity and delete your account and data. You can also
          email{" "}
          <a
            className="text-orange-600 underline"
            href={`mailto:${SUPPORT_EMAIL}?subject=Account%20deletion%20request`}
          >
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
        <div className="mt-4 rounded-xl border border-gray-200 p-5">
          <AccountDeletionForm />
        </div>
      </section>

      <section className="mt-8 space-y-3">
        <h2 className="text-xl font-semibold text-gray-900">
          What is deleted
        </h2>
        <ul className="list-disc space-y-2 pl-6 text-gray-700">
          <li>Your profile (name, phone number, saved addresses).</li>
          <li>Your device push-notification token.</li>
          <li>
            Location data linked to your account (partner live-location is not
            retained as history and is removed with the account).
          </li>
          <li>
            Partner verification documents (KYC) held in private storage, where
            retention is not otherwise legally required.
          </li>
        </ul>
      </section>

      <section className="mt-8 space-y-3">
        <h2 className="text-xl font-semibold text-gray-900">
          What we retain, and for how long
        </h2>
        <p className="text-gray-700">
          Some records are kept to meet legal, tax, accounting, and
          fraud-prevention obligations even after account deletion, for example
          invoices and completed-payment records tied to bookings. Where such
          records are legally required to be kept — for example financial and
          accounting records under applicable Indian law — they are retained for
          up to 8 years, the owning account is anonymised so the records no
          longer identify you, and they are not used to contact you.
          Payment-card and UPI details are never stored by Panditji Express —
          payments are processed by our payment provider.
        </p>
      </section>

      <section className="mt-8 space-y-3">
        <h2 className="text-xl font-semibold text-gray-900">Timeline</h2>
        <p className="text-gray-700">
          Deletion requests are actioned within 30 days of verification. You
          will receive a confirmation once your account and eligible data have
          been removed.
        </p>
      </section>

      <section className="mt-8 space-y-3">
        <h2 className="text-xl font-semibold text-gray-900">
          Contact & grievances
        </h2>
        <p className="text-gray-700">
          For any question or grievance about account deletion or your data,
          contact our Grievance Officer, Sachin, at{" "}
          <a
            className="text-orange-600 underline"
            href={`mailto:${SUPPORT_EMAIL}`}
          >
            {SUPPORT_EMAIL}
          </a>{" "}
          or call +91 7703999469. Panditji Express is based in Delhi, India.
        </p>
      </section>

      <p className="mt-10 text-sm text-gray-500">
        See also our{" "}
        <a className="text-orange-600 underline" href="/privacy-policy">
          Privacy Policy
        </a>
        .
      </p>
    </main>
  );
}
