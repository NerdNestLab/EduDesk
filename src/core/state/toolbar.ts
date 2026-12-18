import { useEffect } from "react";
import { create } from "zustand";
import type { LucideIcon } from "lucide-react";

/** A page-contributed action rendered in the top toolbar while that page is mounted. */
export interface ToolbarAction {
  id: string;
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  shortcut?: string;
  /** Explains why the action is disabled (shown as tooltip). */
  reason?: string;
}

export interface ToolbarContext {
  /** Breadcrumb trail after the module name. */
  crumbs?: Array<{ label: string; onClick?: () => void }>;
  actions?: ToolbarAction[];
  status?: string;
}

export const useToolbar = create<{ ctx: ToolbarContext; set: (ctx: ToolbarContext) => void }>((set) => ({
  ctx: {},
  set: (ctx) => set({ ctx }),
}));

/** Register contextual toolbar content for the lifetime of the calling component. */
export function useToolbarContext(ctx: ToolbarContext, deps: unknown[]) {
  useEffect(() => {
    useToolbar.getState().set(ctx);
    return () => useToolbar.getState().set({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
