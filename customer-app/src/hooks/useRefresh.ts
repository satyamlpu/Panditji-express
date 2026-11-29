import { useCallback, useState } from "react";

/**
 * Drives a pull-to-refresh control from an async reload function. Centralizes
 * the `refreshing` flag + try/finally that every list screen repeated.
 */
export function useRefresh(reload: () => Promise<unknown>): {
  refreshing: boolean;
  onRefresh: () => Promise<void>;
} {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await reload();
    } finally {
      setRefreshing(false);
    }
  }, [reload]);
  return { refreshing, onRefresh };
}
