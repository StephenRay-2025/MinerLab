import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../lib/api/envelope";

export interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  offline: boolean;
  reload: () => void;
}

/**
 * 通用数据加载 hook：加载态、错误态、离线提示、空态由页面据 data 判定。
 * 错误文案来自 ApiError（已映射为可读文案），不暴露堆栈。
 */
export function useApi<T>(loader: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [tick, setTick] = useState(0);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setOffline(false);

    loader()
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          const apiError = err instanceof ApiError ? err : null;
          setError(apiError?.message ?? "加载失败，请稍后重试。");
          setOffline(apiError?.status === 0);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...deps]);

  return { data, loading, error, offline, reload };
}
