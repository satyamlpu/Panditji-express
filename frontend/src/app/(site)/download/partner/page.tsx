import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { PageHero } from "@/components/site/PageHero";
import { Breadcrumbs } from "@/components/site/Breadcrumbs";
import { AppCard, APP_COPY } from "@/components/site/AppDownload";
import { fetchAppReleases } from "@/lib/serverApi";

// Permanent route — always resolves to the latest verified, published Partner
// build (data-driven; never a hardcoded EAS artifact URL).
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Download the Panditji Partner app",
  description:
    "Download the Panditji Partner app for Android and iOS — receive booking requests, manage availability and track earnings.",
  alternates: { canonical: "/download/partner" },
};

export default async function DownloadPartnerPage() {
  const releases = await fetchAppReleases();
  return (
    <>
      <PageHero
        eyebrow="Partner app"
        title="Download Panditji Partner"
        description="Receive booking requests, manage your availability, complete pujas and track your earnings — on Android and iOS."
      />
      <div className="container-pad py-8">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Download", href: "/download" },
            { label: "Partner", href: "/download/partner" },
          ]}
        />
        <div className="mt-6 max-w-2xl">
          <AppCard releases={releases} app="partner" {...APP_COPY.partner} />
        </div>
        <p className="mt-6 flex items-center gap-2 text-sm text-muted">
          <ShieldCheck size={16} className="text-forest" />
          Only download from this official page. Where a build shows a SHA-256, verify it
          after download.
        </p>
        <p className="mt-4 text-sm">
          Are you a customer?{" "}
          <Link href="/download/customer" className="text-forest underline underline-offset-2">
            Download the Customer app
          </Link>
          .
        </p>
      </div>
    </>
  );
}
