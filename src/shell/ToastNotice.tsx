import type { ToastKind } from "../toastKind";

export function ToastNotice({ toast, onDismiss }: { toast: { message: string; kind: ToastKind }; onDismiss: () => void }) {
  return <div className={`app-toast app-toast--${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"} aria-live={toast.kind === "error" ? "assertive" : "polite"} aria-atomic="true"><span>{toast.message}</span><button aria-label="Dismiss notification" onClick={onDismiss} type="button">×</button></div>;
}
