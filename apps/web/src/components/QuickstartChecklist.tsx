import type { Messages } from "../i18n/messages";
import { TermTooltip } from "./SandboxBanner";

interface QuickstartChecklistProps {
  t: Messages;
  completedSteps: {
    triage: boolean;
    delivery: boolean;
    agencies: boolean;
  };
  onDismiss: () => void;
  onNavigate: (tab: "triage" | "deliveries" | "agencies") => void;
}

export function QuickstartChecklist({
  t,
  completedSteps,
  onDismiss,
  onNavigate,
}: QuickstartChecklistProps) {
  const steps = [
    {
      key: "triage" as const,
      title: t.checklist.step1Title,
      body: t.checklist.step1Body,
      done: completedSteps.triage,
      target: "triage" as const,
    },
    {
      key: "delivery" as const,
      title: t.checklist.step2Title,
      body: t.checklist.step2Body,
      done: completedSteps.delivery,
      target: "deliveries" as const,
    },
    {
      key: "agencies" as const,
      title: t.checklist.step3Title,
      body: t.checklist.step3Body,
      done: completedSteps.agencies,
      target: "agencies" as const,
    },
  ];

  return (
    <section
      data-testid="quickstart-checklist"
      aria-label={t.checklist.title}
      className="rounded-xl border border-sky-500/25 bg-gradient-to-br from-slate-900 via-slate-900 to-sky-950/35 p-4 shadow-sm sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-white">{t.checklist.title}</h2>
          <p className="mt-0.5 text-xs text-slate-400">{t.checklist.subtitle}</p>
        </div>
        <button
          type="button"
          data-testid="dismiss-checklist-btn"
          onClick={onDismiss}
          className="shrink-0 rounded-md border border-slate-700 px-2 py-1 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
        >
          {t.checklist.dismiss}
        </button>
      </div>

      <div className="mt-3 grid gap-2.5 md:grid-cols-3">
        {steps.map((step) => (
          <button
            key={step.key}
            type="button"
            onClick={() => onNavigate(step.target)}
            className={`group flex flex-col items-start rounded-lg border p-3 text-left transition ${
              step.done
                ? "border-emerald-500/35 bg-emerald-500/10"
                : "border-slate-800 bg-slate-950/60 hover:border-sky-500/40 hover:bg-slate-900"
            }`}
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span
                className={`text-xs font-semibold ${
                  step.done ? "text-emerald-300" : "text-slate-100 group-hover:text-sky-200"
                }`}
              >
                {step.title}
              </span>
              {step.done && (
                <span className="shrink-0 rounded-full bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                  {t.checklist.doneLabel}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{step.body}</p>
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-3 text-[11px] text-slate-400">
        <span className="mr-1 font-medium text-slate-500">{t.checklist.domainTermsLabel}</span>
        <TermTooltip term="Yape" t={t} />
        <TermTooltip term="Plin" t={t} />
        <TermTooltip term="Shalom" t={t} />
        <TermTooltip term="Olva" t={t} />
        <TermTooltip term="DNI" t={t} />
      </div>
    </section>
  );
}
