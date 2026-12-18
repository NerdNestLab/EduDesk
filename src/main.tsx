import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import { AppShell } from "./shell/AppShell";
import { LogoMark } from "./components/Logo";
import { boot, type BootResult } from "./core/data/boot";
import { StartupProblem } from "./shell/StartupProblem";
import { Onboarding } from "./shell/Onboarding";

/** Opens the workspace before showing the app, and explains clearly if it cannot. */
function Root() {
  const [result, setResult] = useState<BootResult | null>(null);
  useEffect(() => {
    void boot().then(setResult);
  }, []);

  if (!result) {
    return (
      <div className="flex h-full items-center justify-center bg-app text-muted">
        <div className="flex flex-col items-center gap-3 ed-fade-in">
          <LogoMark size={56} />
          <span className="text-[13px]">Opening your workspace…</span>
        </div>
      </div>
    );
  }
  if (!result.ok) return <StartupProblem message={result.message} code={result.code} />;
  if (result.firstRun) return <Onboarding onDone={() => setResult({ ok: true, firstRun: false })} />;
  return <AppShell />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
