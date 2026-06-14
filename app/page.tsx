"use client";

import { useEffect, useState } from "react";
import { useDictation, type CleanupModel } from "@/lib/useDictation";

const MODEL_STORAGE_KEY = "rad-flow:cleanup-model";

function formatUSD(n: number): string {
  if (n === 0) return "$0.0000";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  if (n < 1) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}

export default function Page() {
  const [cleanupModel, setCleanupModel] = useState<CleanupModel>("medgemma");

  useEffect(() => {
    const saved = window.localStorage.getItem(MODEL_STORAGE_KEY);
    if (saved === "medgemma" || saved === "sonnet") setCleanupModel(saved);
  }, []);

  const onSelectModel = (m: CleanupModel) => {
    setCleanupModel(m);
    window.localStorage.setItem(MODEL_STORAGE_KEY, m);
  };

  const {
    isRecording,
    isListening,
    rawText,
    rawTail,
    interim,
    cleanedReport,
    cleanupStatus,
    cleanupError,
    level,
    costUSD,
    lastCallUSD,
    callCount,
    start,
    stop,
    reset,
  } = useDictation({ cleanupModel });

  const onToggle = () => {
    if (isRecording) void stop();
    else void start().catch((err) => alert(`Microphone error: ${err.message ?? err}`));
  };

  const levelPct = Math.min(100, Math.round(level * 600));

  // Highlight state machine for the displayed text:
  //   Recording → cleanedReport = blue, rawTail = orange.
  //   Stop → final cleanup running → both = orange.
  //   Stop → done → no highlights (final state).
  let cleanedClass = "";
  let rawClass = "";
  if (!isRecording && cleanupStatus === "done") {
    cleanedClass = "";
    rawClass = "";
  } else if (!isRecording && cleanupStatus === "running") {
    cleanedClass = "highlight-cleaning";
    rawClass = "highlight-cleaning";
  } else if (isRecording) {
    cleanedClass = "highlight-cleaned";
    rawClass = "highlight-cleaning";
  } else if (cleanupStatus === "error") {
    cleanedClass = "";
    rawClass = "";
  }

  const reportClass = ["report", cleanupStatus === "error" ? "error" : ""]
    .filter(Boolean)
    .join(" ");

  const statusLabel = (() => {
    if (cleanupStatus === "error") return `cleanup failed: ${cleanupError}`;
    if (!isRecording && cleanupStatus === "running")
      return `cleaning with ${cleanupModel === "sonnet" ? "Sonnet" : "MedGemma"}`;
    if (isRecording && cleanupModel === "sonnet" && cleanupStatus === "running")
      return "refreshing with Sonnet";
    if (isRecording) return isListening ? "listening" : "waiting for speech";
    if (cleanupStatus === "done") return "report ready";
    return "idle";
  })();

  const toggleDisabled = isRecording || cleanupStatus === "running";

  return (
    <main className="shell">
      <h1 className="title">rad-flow</h1>

      <div className="toolbar">
        <button
          className={`dictate-btn ${isRecording ? "recording" : ""}`}
          onClick={onToggle}
          aria-pressed={isRecording}
          disabled={!isRecording && cleanupStatus === "running"}
        >
          <span className="icon-dot" />
          {isRecording ? "Stop" : cleanupStatus === "done" ? "Dictate again" : "Dictate"}
        </button>
        <button
          className="secondary-btn"
          onClick={reset}
          disabled={isRecording || cleanupStatus === "running" || (!rawText && !cleanedReport)}
        >
          Clear
        </button>

        <div
          className="model-toggle"
          role="radiogroup"
          aria-label="Cleanup model"
        >
          <button
            role="radio"
            aria-checked={cleanupModel === "medgemma"}
            className={cleanupModel === "medgemma" ? "active" : ""}
            onClick={() => onSelectModel("medgemma")}
            disabled={toggleDisabled}
          >
            MedGemma
          </button>
          <button
            role="radio"
            aria-checked={cleanupModel === "sonnet"}
            className={cleanupModel === "sonnet" ? "active" : ""}
            onClick={() => onSelectModel("sonnet")}
            disabled={toggleDisabled}
          >
            Sonnet
          </button>
        </div>

        {cleanupModel === "sonnet" && (
          <div
            className="cost-meter"
            title={`Session total over ${callCount} cleanup call${callCount === 1 ? "" : "s"}`}
          >
            <span className="cost-label">last</span>
            <span className="cost-value">{formatUSD(lastCallUSD)}</span>
            <span className="cost-divider">·</span>
            <span className="cost-label">total</span>
            <span className="cost-value total">{formatUSD(costUSD)}</span>
          </div>
        )}

        <div className={`status ${isListening ? "listening" : ""}`}>
          <span className="listening-dot" />
          <span>{statusLabel}</span>
          <div className="level">
            <div style={{ width: `${levelPct}%` }} />
          </div>
        </div>
      </div>

      <div className={reportClass} aria-live="polite">
        {cleanedReport ? (
          <span className={cleanedClass}>{cleanedReport}</span>
        ) : null}
        {cleanedReport && rawTail ? " " : ""}
        {rawTail ? <span className={rawClass}>{rawTail}</span> : null}
        {(cleanedReport || rawTail) && interim ? " " : ""}
        {isRecording && interim ? <span className="interim-text">{interim}</span> : null}
      </div>

      <ol className="how-it-works">
        <li>
          Click <strong>Dictate</strong> and read the study aloud. Whisper
          transcribes after each one-second pause.
        </li>
        <li>
          With <strong>Sonnet</strong>, the report is re-cleaned after every
          pause. With <strong>MedGemma</strong>, cleanup runs once when you
          stop.
        </li>
        <li>
          Press <strong>Stop</strong> to finalize the report.
        </li>
      </ol>
    </main>
  );
}
