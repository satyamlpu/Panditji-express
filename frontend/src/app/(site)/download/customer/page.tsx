import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { PageHero } from "@/components/site/PageHero";
import { Breadcrumbs } from "@/components/site/Breadcrumbs";
import { AppCard, APP_COPY } from "@/components/site/AppDownload";
import { fetchAppReleases } from "@/lib/serverApi";

// Permanent route — always resolves to the latest verified, published Customer
// build (data-driven; never a hardcoded EAS artifact URL).
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Download the Customer app",
  description:
    "Download the Pandit Ji Express Customer app for Android and iOS — book verified Panditjis, track bookings and pay securely.",
  alternates: { canonical: "/download/customer" },
};

export default async function DownloadCustomerPage() {
  const releases = await fetchAppReleases();
  return (
    <>
      <PageHero
        eyebrow="Customer app"
        title="Download Pandit Ji Express"
        description="Discover nearby Panditjis, book pujas, track your booking and pay securely — on Android and iOS."
      />
      <div className="container-pad py-8">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Download", href: "/download" },
            { label: "Customer", href: "/download/customer" },
          ]}
        />
        <div className="mt-6 max-w-2xl">
          <AppCard releases={releases} app="customer" {...APP_COPY.customer} />
        </div>
        <p className="mt-6 flex items-center gap-2 text-sm text-muted">
          <ShieldCheck size={16} className="text-forest" />
          Only download from this official page. Where a build shows a SHA-256, verify it
          after download.
        </p>
        <p className="mt-4 text-sm">
          Looking for the partner app?{" "}
          <Link href="/download/partner" className="text-forest underline underline-offset-2">
            Download the Panditji Partner app
          </Link>
          .
        </p>
      </div>
    </>
  );
}
