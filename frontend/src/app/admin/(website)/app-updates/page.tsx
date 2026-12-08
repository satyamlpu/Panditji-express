"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Link from "next/link";
import { Trash2 } from "lucide-react";
import {
  AField,
  AdminModal,
  DataTable,
  EmptyState,
  LoadingSkeleton,
  MetricCard,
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
  otaApi,
  type OtaHistoryEntry,
  type OtaListFilters,
  type OtaUpdate,
} from "@/features/ota/api";
import { releasesApi, type AppRelease } from "@/features/releases/api";

type Tab = "ota" | "native";

export default function AppUpdatesPage() {
  const [tab, setTab] = useState<Tab>("ota");

  return (
    <div>
      <PageHeader
        title="App Updates & Releases"
        description="Self-hosted OTA updates (Expo Updates Protocol) and native APK releases in one place. Production OTA publication is owner-gated and requires a verified signature — the backend holds no signing key."
      />

      <div className="mb-5 flex gap-1 border-b border-line">
        <TabButton active={tab === "ota"} onClick={() => setTab("ota")}>
          OTA Updates
        </TabButton>
        <TabButton active={tab === "native"} onClick={() => setTab("native")}>
          Native APK
        </TabButton>
      </div>

      {tab === "ota" ? <OtaPanel /> : <NativePanel />}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={
        "border-b-2 px-4 py-2 text-sm font-semibold transition " +
        (active
          ? "border-forest text-forest"
          : "border-transparent text-muted hover:text-ink")
      }
    >
      {children}
    </button>
  );
}

function sigBadge(u: OtaUpdate) {
  if (u.signature_valid === true)
    return <StatusBadge status="signed" tone="forest" label="Signed ✓" />;
  if (u.signature_valid === false)
    return <StatusBadge status="invalid" tone="tomato" label="Invalid ✗" />;
  return <StatusBadge status="unknown" tone="neutral" label="—" />;
}

/* ───────────────────────── OTA panel ───────────────────────── */
function OtaPanel() {
  const qc = useQueryClient();
  const [filters, setFilters] = useState<OtaListFilters>({
    app_type: "",
    channel: "",
    status: "",
  });
  const [edit, setEdit] = useState<OtaUpdate | null>(null);
  const [historyFor, setHistoryFor] = useState<OtaUpdate | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["ota", filters],
    queryFn: () => otaApi.list(filters),
  });
  const { data: health } = useQuery({ queryKey: ["ota-health"], queryFn: otaApi.health });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["ota"] });
    qc.invalidateQueries({ queryKey: ["ota-health"] });
  };
  const onErr = (e: unknown) =>
    toast.error(e instanceof ApiError ? e.message : "Failed");

  const act = useMutation({
    mutationFn: ({
      id,
      action,
    }: {
      id: string;
      action: "approve" | "publish" | "unpublish" | "rollback";
    }) => otaApi[action](id),
    onSuccess: (_d, v) => {
      toast.success(
        {
          approve: "Owner approval recorded",
          publish: "Published — live for matching installs",
          unpublish: "Taken offline",
          rollback: "Rolled back — clients fall back to embedded",
        }[v.action],
      );
      invalidate();
    },
    onError: onErr,
  });

  const remove = useMutation({
    mutationFn: (id: string) => otaApi.remove(id),
    onSuccess: () => {
      toast.success("Deleted");
      invalidate();
    },
    onError: onErr,
  });

  const setF = <K extends keyof OtaListFilters>(k: K, v: OtaListFilters[K]) =>
    setFilters((f) => ({ ...f, [k]: v }));

  return (
    <div>
      {health && !health.owner_gate_configured && (
        <div className="mb-4 rounded-card border border-gold/40 bg-gold/10 px-4 py-3 text-sm text-ink">
          <strong>Owner gate not configured.</strong> Set{" "}
          <code>OTA_OWNER_EMAILS</code> in the backend environment before any
          production publication — production publishing is fail-closed until then.
        </div>
      )}

      {health && (
        <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MetricCard label="Total updates" value={String(health.total)} />
          <MetricCard label="Active targets" value={String(health.active_targets)} />
          <MetricCard
            label="Pending approval"
            value={String(health.pending_production_approval)}
          />
          <MetricCard
            label="Conflicts"
            value={String(Object.keys(health.conflicts).length)}
            tone={Object.keys(health.conflicts).length ? "tomato" : "forest"}
          />
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-3">
        <select
          className={selectClass + " w-auto"}
          value={filters.app_type}
          onChange={(e) => setF("app_type", e.target.value as OtaListFilters["app_type"])}
          aria-label="Filter by app"
        >
          <option value="">All apps</option>
          <option value="customer">Customer</option>
          <option value="partner">Partner</option>
        </select>
        <select
          className={selectClass + " w-auto"}
          value={filters.channel}
          onChange={(e) => setF("channel", e.target.value as OtaListFilters["channel"])}
          aria-label="Filter by channel"
        >
          <option value="">All channels</option>
          <option value="preview">Preview</option>
          <option value="production">Production</option>
        </select>
        <select
          className={selectClass + " w-auto"}
          value={filters.status}
          onChange={(e) => setF("status", e.target.value as OtaListFilters["status"])}
          aria-label="Filter by status"
        >
          <option value="">All states</option>
          <option value="draft">Draft</option>
          <option value="testing">Testing</option>
          <option value="published">Published</option>
          <option value="archived">Archived</option>
        </select>
      </div>

      {isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : !data?.length ? (
        <EmptyState
          icon="app"
          title="No OTA updates"
          description="OTA updates are registered as signed drafts by the release pipeline, then approved and published here."
        />
      ) : (
        <DataTable>
          <thead>
            <tr>
              <Th>App</Th>
              <Th>Channel</Th>
              <Th>Runtime</Th>
              <Th>Kind</Th>
              <Th>Rollout</Th>
              <Th>Signature</Th>
              <Th>Approval</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {data.map((u) => (
              <tr key={u.id}>
                <Td className="capitalize">
                  {u.app_type}
                  <span className="ml-1 text-xs uppercase text-muted">{u.platform}</span>
                </Td>
                <Td className="capitalize">{u.channel}</Td>
                <Td>{u.runtime_version}</Td>
                <Td>{u.kind}</Td>
                <Td>{u.rollout_percent}%</Td>
                <Td>{sigBadge(u)}</Td>
                <Td className="text-xs">
                  {u.approved_at ? (
                    <span className="text-forest" title={u.approved_at}>
                      ✓ {u.approved_by_email}
                    </span>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </Td>
                <Td>
                  <StatusBadge status={u.status} />
                  {u.is_active && (
                    <span className="ml-1 text-xs text-forest">live</span>
                  )}
                </Td>
                <Td className="whitespace-nowrap text-right text-sm">
                  {u.channel === "production" && !u.approved_at && (
                    <button
                      onClick={() => act.mutate({ id: u.id, action: "approve" })}
                      disabled={act.isPending}
                      className="mr-3 font-medium text-forest underline underline-offset-2"
                    >
                      Approve
                    </button>
                  )}
                  {!u.is_active ? (
                    <button
                      onClick={() => act.mutate({ id: u.id, action: "publish" })}
                      disabled={act.isPending}
                      className="mr-3 font-medium text-forest underline underline-offset-2"
                    >
                      Publish
                    </button>
                  ) : (
                    <button
                      onClick={() => act.mutate({ id: u.id, action: "unpublish" })}
                      disabled={act.isPending}
                      className="mr-3 font-medium text-forest underline underline-offset-2"
                    >
                      Unpublish
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          "Roll back this update? It goes offline and a matching signed rollback directive (if any) is activated.",
                        )
                      )
                        act.mutate({ id: u.id, action: "rollback" });
                    }}
                    disabled={act.isPending}
                    className="mr-3 font-medium text-ink underline underline-offset-2"
                  >
                    Roll back
                  </button>
                  <button
                    onClick={() => setEdit(u)}
                    className="mr-3 font-medium text-ink underline underline-offset-2"
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => setHistoryFor(u)}
                    className="mr-3 font-medium text-ink underline underline-offset-2"
                  >
                    History
                  </button>
                  <button
                    onClick={() => {
                      if (confirm("Delete this update?")) remove.mutate(u.id);
                    }}
                    disabled={remove.isPending || u.is_active}
                    title={u.is_active ? "Unpublish before deleting" : ""}
                    className="text-tomato disabled:opacity-40"
                    aria-label="Delete update"
                  >
                    <Trash2 size={15} />
                  </button>
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}

      {edit && (
        <EditModal
          update={edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            invalidate();
          }}
        />
      )}
      {historyFor && (
        <HistoryModal update={historyFor} onClose={() => setHistoryFor(null)} />
      )}
    </div>
  );
}

function EditModal({
  update,
  onClose,
  onSaved,
}: {
  update: OtaUpdate;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [rollout, setRollout] = useState(update.rollout_percent);
  const [message, setMessage] = useState(update.message ?? "");
  const [messageHi, setMessageHi] = useState(update.message_hi ?? "");

  const save = useMutation({
    mutationFn: () =>
      otaApi.patch(update.id, {
        rollout_percent: rollout,
        message: message || null,
        message_hi: messageHi || null,
      }),
    onSuccess: () => {
      toast.success("Saved");
      onSaved();
    },
    onError: (e: unknown) =>
      toast.error(e instanceof ApiError ? e.message : "Failed"),
  });

  const rolloutChanged = rollout !== update.rollout_percent;

  return (
    <AdminModal title="Edit OTA update" open onClose={onClose}>
      <AField label="Staged rollout (%)">
        <Input
          type="number"
          min={0}
          max={100}
          value={rollout}
          onChange={(e) => setRollout(Number(e.target.value))}
        />
      </AField>
      {rolloutChanged && update.channel === "production" && update.approved_at && (
        <p className="-mt-1 mb-2 text-xs text-tomato">
          Changing rollout clears the owner approval — it will need re-approval
          before it can be published.
        </p>
      )}
      <AField label="Release notes (English)">
        <Textarea value={message} onChange={(e) => setMessage(e.target.value)} />
      </AField>
      <AField label="Release notes (Hindi)">
        <Textarea value={messageHi} onChange={(e) => setMessageHi(e.target.value)} />
      </AField>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => save.mutate()} disabled={save.isPending}>
          Save
        </Button>
      </div>
    </AdminModal>
  );
}

function HistoryModal({
  update,
  onClose,
}: {
  update: OtaUpdate;
  onClose: () => void;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ["ota-history", update.id],
    queryFn: () => otaApi.history(update.id),
  });

  return (
    <AdminModal title="Release history & audit" open onClose={onClose}>
      <p className="mb-3 text-xs text-muted">
        {update.app_type} · {update.channel} · runtime {update.runtime_version} ·{" "}
        {update.update_id}
      </p>
      {isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : !data?.length ? (
        <p className="text-sm text-muted">No audit entries.</p>
      ) : (
        <ol className="space-y-2">
          {data.map((e: OtaHistoryEntry, i) => (
            <li key={i} className="rounded-card border border-line px-3 py-2 text-sm">
              <div className="flex items-center justify-between">
                <StatusBadge status={e.action.replace("ota.", "")} />
                <span className="text-xs text-muted">
                  {e.at ? new Date(e.at).toLocaleString() : ""}
                </span>
              </div>
              <div className="mt-1 text-xs text-muted">
                {e.actor_email ?? "—"}
                {e.meta ? ` · ${JSON.stringify(e.meta)}` : ""}
              </div>
            </li>
          ))}
        </ol>
      )}
    </AdminModal>
  );
}

/* ─────────────────────── Native APK panel ─────────────────────── */
function NativePanel() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["releases"],
    queryFn: releasesApi.list,
  });
  const onErr = (e: unknown) =>
    toast.error(e instanceof ApiError ? e.message : "Failed");
  const act = useMutation({
    mutationFn: ({
      id,
      action,
    }: {
      id: string;
      action: "publish" | "unpublish" | "rollback";
    }) => releasesApi[action](id),
    onSuccess: () => {
      toast.success("Updated — /download refreshed");
      qc.invalidateQueries({ queryKey: ["releases"] });
    },
    onError: onErr,
  });

  return (
    <div>
      <p className="mb-4 text-sm text-muted">
        Native APK builds that back the website <code>/download</code> pages. Full
        registration and editing live in{" "}
        <Link href="/admin/releases" className="text-forest underline underline-offset-2">
          App Releases
        </Link>
        .
      </p>
      {isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : !data?.length ? (
        <EmptyState icon="app" title="No native releases" description="Add builds in App Releases." />
      ) : (
        <DataTable>
          <thead>
            <tr>
              <Th>App</Th>
              <Th>Platform</Th>
              <Th>Channel</Th>
              <Th>Version</Th>
              <Th>Update</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {data.map((r: AppRelease) => (
              <tr key={r.id}>
                <Td className="capitalize">{r.app_type}</Td>
                <Td className="uppercase">{r.platform}</Td>
                <Td className="capitalize">{r.channel}</Td>
                <Td>
                  v{r.version}
                  {r.build_number != null ? ` (${r.build_number})` : ""}
                </Td>
                <Td>{r.is_mandatory ? "Mandatory" : "Optional"}</Td>
                <Td>
                  <StatusBadge status={r.status} />
                </Td>
                <Td className="whitespace-nowrap text-right text-sm">
                  {r.status === "published" ? (
                    <button
                      onClick={() => act.mutate({ id: r.id, action: "unpublish" })}
                      disabled={act.isPending}
                      className="mr-3 font-medium text-forest underline underline-offset-2"
                    >
                      Unpublish
                    </button>
                  ) : (
                    <button
                      onClick={() => act.mutate({ id: r.id, action: "publish" })}
                      disabled={act.isPending || !r.download_url}
                      title={r.download_url ? "" : "Add a download URL first"}
                      className="mr-3 font-medium text-forest underline underline-offset-2 disabled:opacity-40"
                    >
                      Publish
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (confirm("Roll the public listing back to this build?"))
                        act.mutate({ id: r.id, action: "rollback" });
                    }}
                    disabled={act.isPending || !r.download_url}
                    className="font-medium text-ink underline underline-offset-2 disabled:opacity-40"
                  >
                    Roll back
                  </button>
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </div>
  );
}
