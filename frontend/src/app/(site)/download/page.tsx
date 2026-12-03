import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { PageHero } from "@/components/site/PageHero";
import { Breadcrumbs } from "@/components/site/Breadcrumbs";
import { AppCard, APP_COPY } from "@/components/site/AppDownload";
import { fetchAppReleases } from "@/lib/serverApi";

export const revalidate = 300;

export const metadata: Metadata = {
  title: "Download the apps",
  description:
    "Download the Pandit Ji Express Customer and Panditji Partner apps for Android and iOS.",
  alternates: { canonical: "/download" },
};

const FAQS = [
  {
    q: "Is the app free to download?",
    a: "Yes. Both the Customer and Panditji Partner apps are free to download. You only pay for the pujas you book.",
  },
  {
    q: "The app isn't available for my platform yet — what do I do?",
    a: "We're rolling out in stages. Where a build shows 'Coming soon', it isn't released yet. You can book from this website in the meantime.",
  },
  {
    q: "How do I install the Android beta (APK)?",
    a: "Tap the APK download, then open the file. You may need to allow installs from your browser in Android settings. Only install builds linked from this official page.",
  },
  {
    q: "How do I join the iOS TestFlight beta?",
    a: "Tap the TestFlight link, install Apple's TestFlight app if prompted, and accept the invite to install the beta.",
  },
];

export default async function DownloadPage() {
  const releases = await fetchAppReleases();

  return (
    <>
      <PageHero
        eyebrow="Get the app"
        title="Download Pandit Ji Express"
        description="Book verified Panditjis on the go, or manage your bookings as a partner — on Android and iOS."
      />
      <div className="container-pad py-8">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Download", href: "/download" },
          ]}
        />

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <AppCard
            releases={releases}
            app="customer"
            title="Customer app"
            blurb="Discover nearby Panditjis, book pujas, track your booking and pay securely."
          />
          <AppCard
            releases={releases}
            app="partner"
            title="Panditji Partner app"
            blurb="Receive booking requests, manage availability, complete pujas and track earnings."
          />
        </div>

        <section className="mt-10">
          <h2 className="font-display text-lg font-bold text-ink">Installation help</h2>
          <p className="mt-2 flex items-center gap-2 text-sm text-muted">
            <ShieldCheck size={16} className="text-forest" />
            Only download from this official page. Where a build shows a SHA-256, verify it
            after download.
          </p>
        </section>

        <section className="mt-8">
          <h2 className="font-display text-lg font-bold text-ink">FAQs</h2>
          <dl className="mt-3 space-y-4">
            {FAQS.map((f) => (
              <div key={f.q}>
                <dt className="font-medium text-ink">{f.q}</dt>
                <dd className="mt-1 text-sm text-muted">{f.a}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="mt-8 flex flex-wrap gap-4 text-sm">
          <Link href="/privacy-policy" className="text-forest underline underline-offset-2">
            Privacy policy
          </Link>
          <Link href="/contact-us" className="text-forest underline underline-offset-2">
            Support &amp; contact
          </Link>
          <Link href="/terms-and-conditions" className="text-forest underline underline-offset-2">
            Terms
          </Link>
        </section>
      </div>
    </>
  );
}
