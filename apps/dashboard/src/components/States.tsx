import type { ReactNode } from "react";

/** 统一加载/错误/离线/空态组件（v0.7.0）。空态明确标记「尚未接入」，不伪造数据。 */

export function LoadingState() {
  return (
    <div className="state state-loading" role="status">
      加载中…
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="state state-error" role="alert">
      <span>{message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          重试
        </button>
      )}
    </div>
  );
}

export function OfflineBanner() {
  return (
    <div className="banner banner-offline" role="status">
      当前离线，展示的数据可能不是最新的。
    </div>
  );
}

export function EmptyState({ label = "尚未接入" }: { label?: string }) {
  return (
    <div className="state state-empty">
      <span className="empty-mark">—</span>
      <span>{label}，暂无数据。</span>
    </div>
  );
}

/** 根据加载状态渲染内容或占位。 */
export function AsyncPanel<T>({
  loading,
  error,
  offline,
  data,
  reload,
  children,
  isEmpty,
}: {
  loading: boolean;
  error: string | null;
  offline: boolean;
  data: T | null;
  reload: () => void;
  children: (data: T) => ReactNode;
  isEmpty?: (data: T) => boolean;
}) {
  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (data == null || (isEmpty?.(data) ?? false)) return <EmptyState />;
  return (
    <>
      {offline && <OfflineBanner />}
      {children(data)}
    </>
  );
}
