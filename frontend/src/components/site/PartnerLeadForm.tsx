"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api, ApiError } from "@/lib/api";

const schema = z.object({
  name: z.string().min(2, "Please enter your name"),
  phone: z
    .string()
    .min(6, "Please enter a valid phone number")
    .regex(/^[+]?[0-9 -]+$/, "Please enter a valid phone number"),
  email: z.string().email("Enter a valid email").or(z.literal("")).optional(),
  city: z.string().min(2, "Please enter your city"),
  experience: z.string().max(40).optional(),
  languages: z.string().max(200).optional(),
  specialisation: z.string().max(500).optional(),
  message: z.string().max(1500).optional(),
  website: z.string().max(0).optional(), // honeypot
});

type Values = z.infer<typeof schema>;

/**
 * "Become a Pandit" lead form. There is no dedicated public partner-onboarding
 * endpoint yet, so this submits to the existing, rate-limited public enquiry
 * endpoint with the partner-specific fields folded into a clearly-labelled
 * message. Leads land in the admin Enquiries module for follow-up. No mock data.
 */
export function PartnerLeadForm() {
  const [done, setDone] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema) });

  async function onSubmit(values: Values) {
    const details = [
      "[Pandit partner application]",
      values.experience ? `Experience: ${values.experience}` : null,
      values.languages ? `Languages: ${values.languages}` : null,
      values.specialisation ? `Pujas / specialisation: ${values.specialisation}` : null,
      values.message ? `About: ${values.message}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      await api.post("/api/v1/public/enquiries", {
        name: values.name,
        phone: values.phone,
        email: values.email || null,
        city: values.city || null,
        message: details,
        website: values.website || null,
      });
      setDone(true);
      toast.success("Application received — our team will reach out shortly.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Something went wrong.");
    }
  }

  if (done) {
    return (
      <div className="rounded-card border border-forest/30 bg-forest/5 p-8 text-center">
        <CheckCircle2 className="mx-auto text-forest" size={40} />
        <h2 className="mt-3 font-display text-xl font-semibold text-ink">
          Application received
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted">
          Thank you for your interest in joining Pandit Ji Express. Our onboarding
          team will contact you to verify your details and next steps.
        </p>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="rounded-card border border-line bg-surface p-6 shadow-soft"
      noValidate
    >
      <div aria-hidden className="absolute left-[-9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input type="text" tabIndex={-1} autoComplete="off" {...register("website")} />
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" error={errors.name?.message} required>
          <Input {...register("name")} autoComplete="name" placeholder="Pt. Full name" />
        </Field>
        <Field label="Phone" error={errors.phone?.message} required>
          <Input {...register("phone")} inputMode="tel" autoComplete="tel" placeholder="+91 …" />
        </Field>
        <Field label="Email (optional)" error={errors.email?.message}>
          <Input {...register("email")} type="email" autoComplete="email" placeholder="you@example.com" />
        </Field>
        <Field label="City" error={errors.city?.message} required>
          <Input {...register("city")} autoComplete="address-level2" placeholder="e.g. Jaipur" />
        </Field>
        <Field label="Years of experience (optional)" error={errors.experience?.message}>
          <Input {...register("experience")} inputMode="numeric" placeholder="e.g. 8" />
        </Field>
        <Field label="Languages (optional)" error={errors.languages?.message}>
          <Input {...register("languages")} placeholder="e.g. Hindi, Sanskrit" />
        </Field>
      </div>
      <div className="mt-4">
        <Field label="Pujas you perform / specialisation (optional)" error={errors.specialisation?.message}>
          <Input {...register("specialisation")} placeholder="e.g. Griha Pravesh, Satyanarayan, Rudrabhishek" />
        </Field>
      </div>
      <div className="mt-4">
        <Field label="Anything else (optional)" error={errors.message?.message}>
          <Textarea {...register("message")} placeholder="Tell us about your practice and availability." />
        </Field>
      </div>
      <Button type="submit" size="lg" className="mt-5 w-full" disabled={isSubmitting}>
        {isSubmitting ? <Spinner /> : "Submit application"}
      </Button>
      <p className="mt-3 text-center text-xs text-muted">
        No payment required. We verify every applicant before onboarding.
      </p>
    </form>
  );
}

function Field({
  label,
  error,
  required,
  children,
}: {
  label: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink">
        {label}
        {required && <span className="text-tomato"> *</span>}
      </span>
      {children}
      {error && <span className="mt-1 block text-xs text-tomato">{error}</span>}
    </label>
  );
}
