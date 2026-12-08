/**
 * Admin navigation model. The two modules (Website Management and App & CRM)
 * have completely independent nav — their menus never mix. Icons are referenced
 * by name through the centralized registry in components/admin/icons.tsx.
 */
import type { IconName } from "@/components/admin/icons";

export type ModuleId = "website" | "app";

/**
 * Staff roles — mirror of the backend `StaffRole` enum
 * (backend/app/marketplace/constants.py). Stored on `Me.role`. "admin" is the
 * super-admin and always sees everything. Role-based UI gating is cosmetic —
 * the backend still enforces every permission — it just hides modules and nav
 * items a role has no business seeing.
 */
export type StaffRole =
  | "admin"
  | "ops"
  | "verification"
  | "finance"
  | "support"
  | "marketing";

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  /** Home items match the URL exactly; sections match by prefix. */
  exact?: boolean;
  /** Roles that may see this item. Omitted ⇒ visible to every admin. */
  roles?: StaffRole[];
}

export interface ModuleMeta {
  id: ModuleId;
  /** Full name shown on cards and the topbar. */
  label: string;
  /** Short name shown in the switcher. */
  short: string;
  /** Landing route for the module. */
  home: string;
  icon: IconName;
  description: string;
  /** Roles that may see this module. Omitted ⇒ visible to every admin. */
  roles?: StaffRole[];
}

export const MODULES: Record<ModuleId, ModuleMeta> = {
  website: {
    id: "website",
    label: "Website Management",
    short: "Website",
    home: "/admin/website",
    icon: "website",
    description:
      "Control the public Pandit Ji Express website — pages, content, services, media and SEO.",
    // Content/marketing surface — marketplace-only roles don't need it.
    roles: ["admin", "marketing"],
  },
  app: {
    id: "app",
    label: "App & CRM",
    short: "App & CRM",
    home: "/admin/marketplace",
    icon: "app",
    description:
      "Run the marketplace — customers, Panditji partners, bookings, finance and support.",
    roles: ["admin", "ops", "verification", "finance", "support", "marketing"],
  },
};

export const WEBSITE_NAV: NavItem[] = [
  { href: "/admin/website", label: "Dashboard", icon: "dashboard", exact: true },
  { href: "/admin/services", label: "Services", icon: "services", roles: ["admin", "marketing"] },
  { href: "/admin/categories", label: "Categories", icon: "categories", roles: ["admin", "marketing"] },
  { href: "/admin/locations", label: "Locations", icon: "locations", roles: ["admin", "marketing"] },
  { href: "/admin/testimonials", label: "Testimonials", icon: "testimonials", roles: ["admin", "marketing"] },
  { href: "/admin/faqs", label: "FAQs", icon: "faqs", roles: ["admin", "marketing"] },
  { href: "/admin/pages", label: "Pages", icon: "pages", roles: ["admin", "marketing"] },
  { href: "/admin/homepage", label: "Homepage", icon: "homepage", roles: ["admin", "marketing"] },
  { href: "/admin/media", label: "Media Library", icon: "media", roles: ["admin", "marketing"] },
  { href: "/admin/releases", label: "App Releases", icon: "app", roles: ["admin"] },
  { href: "/admin/app-updates", label: "App Updates & OTA", icon: "app", roles: ["admin"] },
  { href: "/admin/app-config", label: "App Config & Flags", icon: "settings", roles: ["admin"] },
  { href: "/admin/seo", label: "SEO", icon: "seo", roles: ["admin", "marketing"] },
  { href: "/admin/enquiries", label: "Enquiries", icon: "enquiries", roles: ["admin", "marketing", "support"] },
  { href: "/admin/activity", label: "Sync & Activity", icon: "activity", roles: ["admin"] },
  { href: "/admin/staff", label: "Staff & Roles", icon: "security", roles: ["admin"] },
  { href: "/admin/settings", label: "Settings", icon: "settings", roles: ["admin"] },
];

export const APP_NAV: NavItem[] = [
  { href: "/admin/marketplace", label: "Operations", icon: "operations", exact: true },
  { href: "/admin/marketplace/analytics", label: "Analytics", icon: "analytics", roles: ["admin", "ops", "finance", "marketing"] },
  { href: "/admin/marketplace/ops", label: "Live Ops", icon: "activity", roles: ["admin", "ops"] },
  { href: "/admin/marketplace/customers", label: "Customers", icon: "customers", roles: ["admin", "ops", "support", "marketing"] },
  { href: "/admin/marketplace/partners", label: "Partners", icon: "partners", roles: ["admin", "ops", "verification"] },
  { href: "/admin/marketplace/service-areas", label: "Service Areas", icon: "locations", roles: ["admin", "ops"] },
  { href: "/admin/marketplace/bookings", label: "Bookings", icon: "bookings", roles: ["admin", "ops", "support"] },
  { href: "/admin/marketplace/finance", label: "Finance", icon: "finance", exact: true, roles: ["admin", "finance"] },
  { href: "/admin/marketplace/finance/reports", label: "Finance Reports", icon: "analytics", roles: ["admin", "finance"] },
  { href: "/admin/marketplace/reviews", label: "Reviews", icon: "reviews", roles: ["admin", "support", "marketing"] },
  { href: "/admin/marketplace/support", label: "Support", icon: "support", roles: ["admin", "support"] },
  { href: "/admin/marketplace/audit", label: "Audit & Roles", icon: "security", roles: ["admin"] },
  { href: "/admin/marketplace/system", label: "System Health", icon: "activity", roles: ["admin", "ops"] },
];

export const NAV_BY_MODULE: Record<ModuleId, NavItem[]> = {
  website: WEBSITE_NAV,
  app: APP_NAV,
};

/**
 * Role gate for a single entry. Fail-open by design: an unknown or still-loading
 * role, or an entry with no declared roles, is shown. "admin" (super-admin) sees
 * everything. The backend remains the real authority on access.
 */
function roleAllows(roles: StaffRole[] | undefined, role?: string | null): boolean {
  if (!role || role === "admin") return true;
  if (!roles || roles.length === 0) return true;
  return (roles as string[]).includes(role);
}

/** Nav items the given role may see within a module. */
export function navForRole(items: NavItem[], role?: string | null): NavItem[] {
  return items.filter((it) => roleAllows(it.roles, role));
}

/** Whether the given role may see a module at all. */
export function moduleAllowed(module: ModuleId, role?: string | null): boolean {
  return roleAllows(MODULES[module].roles, role);
}

/** Modules the given role may see, in display order. */
export function modulesForRole(role?: string | null): ModuleMeta[] {
  return (["website", "app"] as ModuleId[])
    .map((id) => MODULES[id])
    .filter((m) => roleAllows(m.roles, role));
}

/** Pick the active nav item for a pathname: exact for home items, longest
 *  matching prefix otherwise. Returns the item href or null. */
export function activeHref(items: NavItem[], pathname: string): string | null {
  let best: { href: string; len: number } | null = null;
  for (const it of items) {
    const match = it.exact
      ? pathname === it.href
      : pathname === it.href || pathname.startsWith(it.href + "/");
    if (match && (!best || it.href.length > best.len)) {
      best = { href: it.href, len: it.href.length };
    }
  }
  return best?.href ?? null;
}
