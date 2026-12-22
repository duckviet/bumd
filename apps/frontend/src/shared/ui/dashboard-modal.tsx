"use client";

import { useRef, type ReactNode } from "react";
import { useFocusTrap } from "./use-focus-trap";

type DashboardModalProps = {
  readonly children: ReactNode;
  readonly onClose?: () => void;
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  readonly titleId: string;
};

export function DashboardModal({ children, onClose, onSubmit, titleId }: DashboardModalProps): React.ReactElement {
  const formRef = useRef<HTMLFormElement>(null);
  useFocusTrap(formRef, onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-carbon/40 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <form
        aria-labelledby={titleId}
        aria-modal="true"
        className="w-full max-w-md rounded-lg border border-chalk bg-paper p-5 sm:p-6"
        onClick={(event) => event.stopPropagation()}
        onSubmit={onSubmit}
        ref={formRef}
        role="dialog"
        tabIndex={-1}
      >
        {children}
      </form>
    </div>
  );
}
