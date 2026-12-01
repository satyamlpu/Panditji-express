"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTheme, type ThemeMode } from "./ThemeProvider";

const OPTIONS: { mode: ThemeMode; label: string; Icon: typeof Sun }[] = [
  { mode: "light", label: "Light", Icon: Sun },
  { mode: "dark", label: "Dark", Icon: Moon },
  { mode: "system", label: "System", Icon: Monitor },
];

/**
 * Light / Dark / System theme control. A segmented toggle (`variant="segmented"`,
 * for the admin topbar) or a compact single icon button that cycles through the
 * modes (`variant="icon"`, for the public site header).
 */
export function ThemeSelector({
  variant = "segmented",
  className,
}: {
  variant?: "segmented" | "icon";
  className?: string;
}) {
  const { mode, setMode } = useTheme();

  // Avoid a hydration mismatch: render a neutral placeholder until mounted,
  // since `mode` is only known on the client (from localStorage).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (variant === "icon") {
    const current = OPTIONS.find((o) => o.mode === mode) ?? OPTIONS[0];
    const Icon = current.Icon;
    const next = OPTIONS[(OPTIONS.findIndex((o) => o.mode === mode) + 1) % OPTIONS.length];
    return (
      <button
        type="button"
        onClick={() => setMode(next.mode)}
        aria-label={`Theme: ${current.label}. Switch to ${next.label}.`}
        title={`Theme: ${current.label}`}
        className={cn(
          "grid h-10 w-10 place-items-center rounded-xl border border-line text-ink/80 hover:bg-surface-2 hover:text-brand",
          className,
        )}
      >
        {mounted ? <Icon size={18} /> : <Sun size={18} />}
      </button>
    );
  }

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className={cn(
        "inline-flex items-center gap-0.5 rounded-pill border border-line bg-surface-2 p-0.5",
        className,
      )}
    >
      {OPTIONS.map(({ mode: m, label, Icon }) => {
        const active = mounted && mode === m;
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setMode(m)}
            title={label}
            className={cn(
              "grid h-7 w-7 place-items-center rounded-pill transition-colors",
              active
                ? "bg-surface text-brand shadow-soft"
                : "text-muted hover:text-ink",
            )}
          >
            <Icon size={15} />
            <span className="sr-only">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
