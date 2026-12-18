import { TriangleAlert } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/ui";

/**
 * Keeps a crash in one page from blanking the whole window. Saved data is unaffected:
 * pages only read the store, and every write is already in the database or its draft journal.
 */
export class PageErrorBoundary extends Component<{ children: ReactNode; onHome: () => void }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("page crashed", error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="mx-auto mt-16 max-w-lg rounded-2xl border border-line bg-surface p-6">
        <div className="mb-2 flex items-center gap-2 text-[15px] font-semibold">
          <TriangleAlert size={18} className="text-warning" /> This page ran into a problem
        </div>
        <p className="text-[13px] text-muted">Your saved work is not affected. You can try the page again or go back to the dashboard.</p>
        <pre className="mt-3 max-h-32 overflow-auto rounded-lg bg-surface-2 p-2 text-[11px] text-subtle">{error.message}</pre>
        <div className="mt-4 flex gap-2">
          <Button variant="primary" onClick={() => this.setState({ error: null })}>Try again</Button>
          <Button onClick={() => { this.setState({ error: null }); this.props.onHome(); }}>Go to dashboard</Button>
        </div>
      </div>
    );
  }
}
