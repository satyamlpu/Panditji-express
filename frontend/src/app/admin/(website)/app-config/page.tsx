"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import {
  AField,
  AdminModal,
  DataTable,
  LoadingSkeleton,
  PageHeader,
  StatusBadge,
  Td,
  Th,
  selectClass,
} from "@/components/admin/kit";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { ApiError } from "@/lib/api";
import {
  appConfigApi,
  type AppType,
  type FeatureFlag,
  type MaintenanceState,
} from "@/features/appConfig/api";

const onErr = (e: unknown) => toast.error(e instanceof ApiError ? e.message : "Failed");

export default function AppConfigPage() {
  const [app, setApp] = useState<AppType>("customer");
  return (
    <div>
      <PageHeader
        title="App Config & Flags"
        description="Remote configuration, maintenance mode and feature flags for the mobile apps — changes reach installed apps without a new APK or OTA release. Flags toggle visibility only; the backend still enforces every permission."
        actions={
          <select
            className={selectClass}
            value={app}
            onChange={(e) => setApp(e.target.value as AppType)}
            aria-label="App"
          >
            <option value="customer">Customer</option>
            <option value="partner">Partner</option>
          </select>
        }
      />
      <div className="space-y-8">
        <MaintenanceSection app={app} />
        <ConfigSection app={app} />
        <FlagsSection />
      </div>
    </div>
  );
}

/* ── Maintenance ───────────────────────────────────────────────────────── */

function MaintenanceSection({ app }: { app: AppType }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["app-maintenance", app],
    queryFn: () => appConfigApi.getMaintenance(app),
  });
  const [form, setForm] = useState<MaintenanceState>({ active: false });
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);

  const save = useMutation({
    mutationFn: () => appConfigApi.putMaintenance(app, form),
    onSuccess: () => {
      toast.success("Maintenance updated");
      qc.invalidateQueries({ queryKey: ["app-maintenance", app] });
    },
    onError: onErr,
  });

  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <div className="mb-3 flex items-center gap-3">
        <h2 className="font-display text-lg font-bold text-ink">Maintenance mode</h2>
        <StatusBadge status={form.active ? "active" : "inactive"} label={form.active ? "ON" : "off"} />
      </div>
      {isLoading ? (
        <LoadingSkeleton rows={2} />
      ) : (
        <>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
            />
            Show the maintenance screen in the {app} app (regardless of version)
          </label>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <AField label="Message (English)">
              <Input
                value={form.message_en ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, message_en: e.target.value || null }))}
                placeholder="We'll be back shortly"
              />
            </AField>
            <AField label="Message (Hindi)">
              <Input
                value={form.message_hi ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, message_hi: e.target.value || null }))}
              />
            </AField>
          </div>
          <div className="mt-3">
            <Button
              onClick={() => {
                if (!form.active || confirm(`Enable maintenance mode for the ${app} app?`))
                  save.mutate();
              }}
              disabled={save.isPending}
            >
              Save maintenance
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

/* ── Remote config ─────────────────────────────────────────────────────── */

function ConfigSection({ app }: { app: AppType }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["app-config", app],
    queryFn: () => appConfigApi.getConfig(app),
  });

  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [annActive, setAnnActive] = useState(false);
  const [annLevel, setAnnLevel] = useState<"info" | "warning" | "critical">("info");
  const [annTitleEn, setAnnTitleEn] = useState("");
  const [annBodyEn, setAnnBodyEn] = useState("");
  const [paymentVisible, setPaymentVisible] = useState(true);
  const [locationVisible, setLocationVisible] = useState(true);
  const [noticeEn, setNoticeEn] = useState("");
  const [noticeHi, setNoticeHi] = useState("");

  useEffect(() => {
    if (!data) return;
    setPhone(data.support.phone ?? "");
    setEmail(data.support.email ?? "");
    setWhatsapp(data.support.whatsapp ?? "");
    setAnnActive(data.announcement.active);
    setAnnLevel(data.announcement.level);
    setAnnTitleEn(data.announcement.title_en ?? "");
    setAnnBodyEn(data.announcement.body_en ?? "");
    setPaymentVisible(data.payment_visible);
    setLocationVisible(data.location_visible);
    setNoticeEn(data.notice_en ?? "");
    setNoticeHi(data.notice_hi ?? "");
  }, [data]);

  const save = useMutation({
    mutationFn: () =>
      appConfigApi.putConfig(app, {
        support: { phone: phone || null, email: email || null, whatsapp: whatsapp || null },
        announcement: {
          active: annActive,
          level: annLevel,
          title_en: annTitleEn || null,
          body_en: annBodyEn || null,
        },
        payment_visible: paymentVisible,
        location_visible: locationVisible,
        notice_en: noticeEn || null,
        notice_hi: noticeHi || null,
      }),
    onSuccess: () => {
      toast.success("Config saved");
      qc.invalidateQueries({ queryKey: ["app-config", app] });
    },
    onError: onErr,
  });

  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-3 font-display text-lg font-bold text-ink">
        Remote config
        {data ? <span className="ml-2 text-xs text-muted">v{data.config_version}</span> : null}
      </h2>
      {isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <AField label="Support phone">
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
            </AField>
            <AField label="Support email">
              <Input value={email} onChange={(e) => setEmail(e.target.value)} />
            </AField>
            <AField label="WhatsApp">
              <Input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
            </AField>
          </div>

          <div className="mt-4 rounded-lg border border-line p-3">
            <label className="flex items-center gap-2 text-sm font-medium text-ink">
              <input type="checkbox" checked={annActive} onChange={(e) => setAnnActive(e.target.checked)} />
              In-app announcement
            </label>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <AField label="Level">
                <select
                  className={selectClass}
                  value={annLevel}
                  onChange={(e) => setAnnLevel(e.target.value as typeof annLevel)}
                >
                  <option value="info">Info</option>
                  <option value="warning">Warning</option>
                  <option value="critical">Critical</option>
                </select>
              </AField>
              <AField label="Title (English)">
                <Input value={annTitleEn} onChange={(e) => setAnnTitleEn(e.target.value)} />
              </AField>
            </div>
            <AField label="Body (English)">
              <Textarea value={annBodyEn} onChange={(e) => setAnnBodyEn(e.target.value)} />
            </AField>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            <label className="flex items-center gap-2 text-sm text-ink">
              <input type="checkbox" checked={paymentVisible} onChange={(e) => setPaymentVisible(e.target.checked)} />
              Payment UI visible (the backend still authorizes every payment)
            </label>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input type="checkbox" checked={locationVisible} onChange={(e) => setLocationVisible(e.target.checked)} />
              Location features visible
            </label>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <AField label="App notice (English)">
              <Textarea value={noticeEn} onChange={(e) => setNoticeEn(e.target.value)} />
            </AField>
            <AField label="App notice (Hindi)">
              <Textarea value={noticeHi} onChange={(e) => setNoticeHi(e.target.value)} />
            </AField>
          </div>

          <div className="mt-4">
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              Save config
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

/* ── Feature flags ─────────────────────────────────────────────────────── */

const EMPTY_FLAG: FeatureFlag = { enabled: false, kill: false, rollout_percent: null };

function FlagsSection() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["feature-flags"], queryFn: appConfigApi.listFlags });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [flag, setFlag] = useState<FeatureFlag>(EMPTY_FLAG);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["feature-flags"] });

  const put = useMutation({
    mutationFn: ({ n, f }: { n: string; f: FeatureFlag }) => appConfigApi.putFlag(n, f),
    onSuccess: () => {
      toast.success("Flag saved");
      setOpen(false);
      setName("");
      setFlag(EMPTY_FLAG);
      invalidate();
    },
    onError: onErr,
  });
  const del = useMutation({
    mutationFn: (n: string) => appConfigApi.removeFlag(n),
    onSuccess: () => {
      toast.success("Flag deleted");
      invalidate();
    },
    onError: onErr,
  });

  const entries = data ? Object.entries(data) : [];

  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-display text-lg font-bold text-ink">Feature flags</h2>
        <Button onClick={() => setOpen(true)}>Add flag</Button>
      </div>
      {isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted">No flags yet. Flags control visibility only.</p>
      ) : (
        <DataTable>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>State</Th>
              <Th>Targeting</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {entries.map(([n, f]) => (
              <tr key={n}>
                <Td className="font-medium">{n}</Td>
                <Td>
                  {f.kill ? (
                    <StatusBadge status="failed" label="KILLED" />
                  ) : (
                    <StatusBadge status={f.enabled ? "active" : "inactive"} label={f.enabled ? "on" : "off"} />
                  )}
                </Td>
                <Td className="text-xs text-muted">
                  {[
                    f.apps?.length ? `apps: ${f.apps.join("/")}` : null,
                    f.platforms?.length ? `os: ${f.platforms.join("/")}` : null,
                    f.min_version ? `≥ v${f.min_version}` : null,
                    f.rollout_percent != null ? `${f.rollout_percent}%` : null,
                    f.tester_numbers?.length ? `${f.tester_numbers.length} testers` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "all"}
                </Td>
                <Td className="whitespace-nowrap text-right">
                  <button
                    onClick={() => put.mutate({ n, f: { ...f, kill: !f.kill } })}
                    disabled={put.isPending}
                    className="mr-3 text-sm font-medium text-tomato underline underline-offset-2"
                  >
                    {f.kill ? "Un-kill" : "Kill"}
                  </button>
                  <button
                    onClick={() => put.mutate({ n, f: { ...f, enabled: !f.enabled } })}
                    disabled={put.isPending || f.kill}
                    className="mr-3 text-sm font-medium text-forest underline underline-offset-2 disabled:opacity-40"
                  >
                    {f.enabled ? "Disable" : "Enable"}
                  </button>
                  <button
                    onClick={() => {
                      if (confirm(`Delete flag "${n}"?`)) del.mutate(n);
                    }}
                    disabled={del.isPending}
                    className="text-tomato"
                    aria-label="Delete flag"
                  >
                    <Trash2 size={15} />
                  </button>
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}

      <AdminModal title="Add feature flag" open={open} onClose={() => setOpen(false)}>
        <AField label="Flag name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="new_tracking_ui" />
        </AField>
        <div className="mt-2 flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={flag.enabled}
              onChange={(e) => setFlag((f) => ({ ...f, enabled: e.target.checked }))}
            />
            Enabled (global default)
          </label>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <AField label="Min version">
            <Input
              value={flag.min_version ?? ""}
              onChange={(e) => setFlag((f) => ({ ...f, min_version: e.target.value || null }))}
              placeholder="e.g. 1.2.0"
            />
          </AField>
          <AField label="Rollout %">
            <Input
              type="number"
              value={flag.rollout_percent ?? ""}
              onChange={(e) =>
                setFlag((f) => ({ ...f, rollout_percent: e.target.value ? Number(e.target.value) : null }))
              }
              placeholder="0–100 (blank = all)"
            />
          </AField>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => put.mutate({ n: name.trim(), f: flag })}
            disabled={put.isPending || !name.trim()}
          >
            Save flag
          </Button>
        </div>
      </AdminModal>
    </section>
  );
}
