import type { Metadata } from "next";
import {
  BadgeCheck,
  CalendarClock,
  IndianRupee,
  MapPin,
  ShieldCheck,
  Users,
} from "lucide-react";
import { PageHero } from "@/components/site/PageHero";
import { Breadcrumbs } from "@/components/site/Breadcrumbs";
import { PartnerLeadForm } from "@/components/site/PartnerLeadForm";
import { SITE_URL } from "@/lib/config";

export const revalidate = 86400;

export const metadata: Metadata = {
  title: "Become a Pandit — join Pandit Ji Express",
  description:
    "Partner with Pandit Ji Express: get verified booking requests near you, transparent earnings and timely payouts. Apply to join our network of trusted Panditjis.",
  alternates: { canonical: "/become-a-pandit" },
  openGraph: {
    title: "Become a Pandit — join Pandit Ji Express",
    description:
      "Get verified bookings near you, transparent earnings and timely payouts. Apply to join our network of trusted Panditjis.",
    url: `${SITE_URL}/become-a-pandit`,
    type: "website",
  },
};

const BENEFITS = [
  {
    icon: Users,
    title: "Verified bookings near you",
    body: "Receive puja requests from families in your service area — no cold outreach, no middlemen.",
  },
  {
    icon: IndianRupee,
    title: "Transparent earnings",
    body: "Clear, upfront pricing on every booking and a running record of what you've earned.",
  },
  {
    icon: CalendarClock,
    title: "Timely payouts",
    body: "Settlements are tracked per booking and paid out on a predictable schedule.",
  },
  {
    icon: MapPin,
    title: "You set your reach",
    body: "Choose the pujas you perform and the radius you're willing to travel.",
  },
  {
    icon: ShieldCheck,
    title: "Trust & safety",
    body: "Every partner is verified, so customers arrive prepared and respectful of your craft.",
  },
  {
    icon: BadgeCheck,
    title: "Grow your reputation",
    body: "Build a public track record of completed pujas and genuine customer reviews.",
  },
];

const STEPS = [
  { title: "Apply", body: "Share your details and the pujas you perform using the form." },
  { title: "Get verified", body: "Our onboarding team confirms your experience and credentials." },
  { title: "Go live", body: "Set your availability and start receiving booking requests near you." },
];

function partnerJsonLd(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: "Panditji (Puja Partner)",
    description:
      "Join Pandit Ji Express as a verified Panditji and receive puja booking requests from families in your area, with transparent earnings and timely payouts.",
    hiringOrganization: {
      "@type": "Organization",
      name: "Pandit Ji Express",
      sameAs: SITE_URL,
    },
    employmentType: "CONTRACTOR",
    jobLocationType: "TELECOMMUTE",
    applicantLocationRequirements: { "@type": "Country", name: "India" },
    directApply: true,
    url: `${SITE_URL}/become-a-pandit`,
  };
}

export default function BecomeAPanditPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(partnerJsonLd()) }}
      />
      <PageHero
        eyebrow="Partner with us"
        title="Become a Pandit on Pandit Ji Express"
        description="Reach more families, grow your practice, and get paid on time — we handle the discovery, scheduling and payments so you can focus on the vidhi."
      />

      <div className="container-pad py-8">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Become a Pandit", href: "/become-a-pandit" },
          ]}
        />

        <div className="mt-6 grid gap-10 lg:grid-cols-[1.1fr_1fr]">
          {/* Left — pitch */}
          <div>
            <h2 className="font-display text-2xl font-bold text-ink">Why join</h2>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {BENEFITS.map(({ icon: Icon, title, body }) => (
                <div
                  key={title}
                  className="rounded-card border border-line bg-surface p-5 shadow-soft"
                >
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-sunshine/20 text-cta-ink">
                    <Icon size={20} />
                  </span>
                  <h3 className="mt-3 font-display text-base font-semibold text-ink">
                    {title}
                  </h3>
                  <p className="mt-1 text-sm text-muted">{body}</p>
                </div>
              ))}
            </div>

            <h2 className="mt-10 font-display text-2xl font-bold text-ink">
              How onboarding works
            </h2>
            <ol className="mt-5 space-y-4">
              {STEPS.map((s, i) => (
                <li key={s.title} className="flex gap-4">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand font-display text-sm font-bold text-white">
                    {i + 1}
                  </span>
                  <div>
                    <h3 className="font-display text-base font-semibold text-ink">
                      {s.title}
                    </h3>
                    <p className="mt-0.5 text-sm text-muted">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          {/* Right — lead form */}
          <div className="lg:sticky lg:top-28 lg:self-start">
            <h2 className="mb-4 font-display text-2xl font-bold text-ink">
              Apply to join
            </h2>
            <PartnerLeadForm />
            <p className="mt-4 text-sm text-muted">
              Already approved?{" "}
              <a
                href="/download/partner"
                className="text-forest underline underline-offset-2"
              >
                Download the Panditji Partner app
              </a>
              .
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
