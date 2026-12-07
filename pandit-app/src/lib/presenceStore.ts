// Dependency-free store for the partner's INTENDED availability (their explicit
// online/offline choice), shared between the availability action
// (services/partner.ts) and the app-level PresenceProvider. Kept out of React
// and free of imports so both can use it without an import cycle.
//
// "Intended online" is deliberately separate from "device reachable now"
// (heartbeat freshness) and from eligibility — see
// docs/audit/phase-03-availability-and-plan.md.

let intendedOnline = false;
type Listener = (online: boolean) => void;
const listeners = new Set<Listener>();

export function getIntendedOnline(): boolean {
  return intendedOnline;
}

export function setIntendedOnline(online: boolean): void {
  if (online === intendedOnline) return;
  intendedOnline = online;
  for (const l of listeners) l(online);
}

export function subscribeIntent(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
