import { router } from "expo-router";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { setRefreshHandler, setToken, setUnauthorizedHandler } from "./api";
import { authService } from "../services/auth";
import { storageDelete, storageGet, storageMigrate, storageSet } from "./storage";
import { registerPushToken, resetPushRegistration } from "./push";

const KEY = "pje_partner_token";
const REFRESH_KEY = "pje_partner_refresh";

interface AuthState {
  token: string | null;
  loading: boolean;
  signIn: (token: string, refreshToken?: string | null) => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState>({
  token: null,
  loading: true,
  signIn: async () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setTok] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // The refresh token lives outside React state: the api-layer refresh handler
  // (registered once) reads it through this ref, so it always sees the latest.
  const refreshTokenRef = useRef<string | null>(null);
  // Single-flight: concurrent 401s share this one in-flight refresh.
  const refreshInFlight = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [t, rt] = await Promise.all([storageMigrate(KEY), storageGet(REFRESH_KEY)]);
        refreshTokenRef.current = rt;
        if (t) {
          setTok(t);
          setToken(t);
          // Already signed in on launch — (re)register the device push token.
          void registerPushToken();
        }
      } catch {
        // storage unavailable — stay signed out
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const clearSession = () => {
    setTok(null);
    setToken(null);
    refreshTokenRef.current = null;
    void storageDelete(KEY);
    void storageDelete(REFRESH_KEY);
  };

  useEffect(() => {
    // Silent token renewal: on a 401 the api layer asks for a fresh access
    // token before giving up the session. Single-flight via refreshInFlight.
    setRefreshHandler(() => {
      if (refreshInFlight.current) return refreshInFlight.current;
      const rt = refreshTokenRef.current;
      if (!rt) return Promise.resolve(false);
      const p = (async () => {
        try {
          const res = await authService.refresh(rt);
          if (!res?.access_token) return false;
          setTok(res.access_token);
          setToken(res.access_token);
          await storageSet(KEY, res.access_token);
          if (res.refresh_token) {
            refreshTokenRef.current = res.refresh_token;
            await storageSet(REFRESH_KEY, res.refresh_token);
          }
          return true;
        } catch {
          return false; // the api layer will log out
        } finally {
          refreshInFlight.current = null;
        }
      })();
      refreshInFlight.current = p;
      return p;
    });
    // Hard logout: reached only after a refresh was attempted and failed.
    setUnauthorizedHandler(() => {
      clearSession();
      resetPushRegistration();
      router.replace("/login");
    });
    return () => {
      setRefreshHandler(null);
      setUnauthorizedHandler(null);
    };
  }, []);

  const signIn = async (t: string, refreshToken?: string | null) => {
    setTok(t);
    setToken(t);
    refreshTokenRef.current = refreshToken ?? null;
    await storageSet(KEY, t);
    if (refreshToken) await storageSet(REFRESH_KEY, refreshToken);
    else await storageDelete(REFRESH_KEY);
    // Register this device for new-offer push now that we're authenticated.
    void registerPushToken();
  };

  const signOut = async () => {
    // Best-effort server-side revoke so the refresh token can't be reused.
    const rt = refreshTokenRef.current;
    if (rt) {
      try {
        await authService.logout(rt);
      } catch {
        /* ignore — local sign-out proceeds regardless */
      }
    }
    clearSession();
    resetPushRegistration();
  };

  return <Ctx.Provider value={{ token, loading, signIn, signOut }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
