import { cn } from "@/lib/utils";
import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "accent" | "outline" | "ghost";
type Size = "sm" | "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 rounded-pill font-semibold transition-colors focus-visible:outline-none disabled:opacity-50 disabled:pointer-events-none";

const variants: Record<Variant, string> = {
  // Kumkum Crimson — the main brand action. Uses the dark-enough `brand-strong`
  // fill so white text clears WCAG AA in both light and dark themes.
  primary: "bg-brand-strong text-white hover:opacity-90",
  // Agni Saffron — the single strongest CTA (e.g. Book now). Saffron is light in
  // both themes, so it carries fixed dark ink (AA ~8:1) rather than white text.
  accent: "bg-accent text-[#1b1512] hover:bg-accent-hover",
  outline: "border border-brand/30 text-brand bg-surface hover:bg-surface-2",
  ghost: "text-brand hover:bg-surface-2",
};

const sizes: Record<Size, string> = {
  sm: "h-9 px-4 text-sm",
  md: "h-11 px-5 text-sm",
  lg: "h-12 px-7 text-base",
};

export function buttonClasses(
  variant: Variant = "primary",
  size: Size = "md",
  className?: string,
): string {
  return cn(base, variants[variant], sizes[size], className);
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ButtonProps) {
  return <button className={buttonClasses(variant, size, className)} {...props} />;
}
