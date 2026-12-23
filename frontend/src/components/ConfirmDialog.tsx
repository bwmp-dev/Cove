import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "./ui";

interface DialogProps {
  drawer?: boolean;
  open: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
  // Omit for dialogs whose content includes its own actions, such as a form.
  footer?: ReactNode;
}

export function Dialog({ open, title, children, onClose, footer, drawer }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // Closing returns focus natively; a dialog removed while still open has to hand it back itself.
  useEffect(() => {
    const dialog = ref.current;
    return () => {
      if (dialog?.open && !dialog.isConnected && document.activeElement === document.body && opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className={drawer
        ? "mt-auto mb-0 ml-auto mr-0 max-h-[94dvh] w-full max-w-full overflow-y-auto rounded-t-xl border border-line-strong bg-panel p-0 text-fg sm:h-dvh sm:max-h-dvh sm:max-w-lg sm:rounded-none"
        : "m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-line-strong bg-panel p-0 text-fg shadow-2xl"}
    >
      {open && (
        <>
          <div className="min-w-0 p-5">
            <div className="flex items-start justify-between gap-3">
              <h2 id={titleId} className="min-w-0 text-sm font-semibold wrap-anywhere">
                {title}
              </h2>
              {drawer && <Button className="shrink-0" size="sm" variant="ghost" onClick={onClose}>Close</Button>}
            </div>
            <div className="mt-2 text-[13px] leading-relaxed text-fg-muted">{children}</div>
          </div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </>
      )}
    </dialog>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  // Keeps the dialog's confirmation busy while the caller waits for the result.
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ open, title, children, confirmLabel, danger, pending, onConfirm, onCancel }: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} pending={pending}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
