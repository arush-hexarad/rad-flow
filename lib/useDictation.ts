"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const SILENCE_THRESHOLD = 0.015;
const PAUSE_MS = 1000;
const MIN_SEGMENT_MS = 600;

// Sonnet 4.5 pricing (USD per million tokens).
const SONNET_PRICE = {
  input: 3.0,
  output: 15.0,
  cacheWrite: 3.75, // ephemeral 5-min cache write
  cacheRead: 0.3,
};

export interface CleanupUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

export function costForUsage(usage: CleanupUsage | null | undefined): number {
  if (!usage) return 0;
  const inp = usage.input_tokens ?? 0;
  const out = usage.output_tokens ?? 0;
  const cwr = usage.cache_creation_input_tokens ?? 0;
  const crd = usage.cache_read_input_tokens ?? 0;
  return (
    (inp * SONNET_PRICE.input +
      out * SONNET_PRICE.output +
      cwr * SONNET_PRICE.cacheWrite +
      crd * SONNET_PRICE.cacheRead) /
    1_000_000
  );
}

export type CleanupStatus = "idle" | "running" | "done" | "error";
export type CleanupModel = "medgemma" | "sonnet";

export interface UseDictationOptions {
  cleanupModel: CleanupModel;
}

export interface UseDictation {
  isRecording: boolean;
  isListening: boolean;
  rawText: string;
  rawTail: string;
  interim: string;
  cleanedReport: string;
  cleanupStatus: CleanupStatus;
  cleanupError: string | null;
  level: number;
  costUSD: number;
  lastCallUSD: number;
  callCount: number;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  reset: () => void;
}

export function useDictation({ cleanupModel }: UseDictationOptions): UseDictation {
  const cleanupModelRef = useRef<CleanupModel>(cleanupModel);
  cleanupModelRef.current = cleanupModel;

  const [isRecording, setIsRecording] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [rawText, setRawText] = useState("");
  const [rawTail, setRawTail] = useState("");
  const [cleanedReport, setCleanedReport] = useState("");
  const [cleanupStatus, setCleanupStatus] = useState<CleanupStatus>("idle");
  const [cleanupError, setCleanupError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const [costUSD, setCostUSD] = useState(0);
  const [lastCallUSD, setLastCallUSD] = useState(0);
  const [callCount, setCallCount] = useState(0);
  const [interim, setInterim] = useState("");
  const speechRecRef = useRef<{ stop(): void; start(): void } | null>(null);

  const recordCost = useCallback((usage: CleanupUsage | null | undefined) => {
    const c = costForUsage(usage);
    if (c > 0) {
      setLastCallUSD(c);
      setCostUSD((prev) => prev + c);
      setCallCount((n) => n + 1);
    }
  }, []);

  // Per-segment raw text + bookkeeping for live Sonnet cleanups.
  const rawSegmentsRef = useRef<string[]>([]);
  const cleanedSegmentCountRef = useRef(0);
  const cleanupAbortRef = useRef<AbortController | null>(null);
  const cleanupSeqRef = useRef(0);
  const isRecordingRef = useRef(false);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const mimeRef = useRef<string>("audio/webm");
  const segmentStartRef = useRef<number>(0);
  const speakingRef = useRef(false);
  const silenceStartRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingTranscribesRef = useRef<Set<Promise<void>>>(new Set());

  const recomputeTail = useCallback(() => {
    const tail = rawSegmentsRef.current
      .slice(cleanedSegmentCountRef.current)
      .join(" ");
    setRawTail(tail);
  }, []);

  // Sonnet-only: fire a cleanup over the full transcript after every new
  // segment. The previous in-flight call is aborted; only the latest seq's
  // response is ever applied. Returns immediately — the dictation loop keeps
  // running.
  const launchLiveCleanup = useCallback(() => {
    const segCount = rawSegmentsRef.current.length;
    if (segCount === 0) return;
    const text = rawSegmentsRef.current.join(" ");
    const seq = ++cleanupSeqRef.current;
    cleanupAbortRef.current?.abort();
    const abort = new AbortController();
    cleanupAbortRef.current = abort;

    setCleanupStatus("running");
    setCleanupError(null);

    fetch("/api/cleanup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, model: "sonnet" }),
      signal: abort.signal,
    })
      .then(async (cRes) => {
        if (seq !== cleanupSeqRef.current) return null;
        if (!cRes.ok) {
          const j = (await cRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error ?? `cleanup HTTP ${cRes.status}`);
        }
        const data = (await cRes.json()) as { text: string; usage?: CleanupUsage };
        return { data, segCount };
      })
      .then((result) => {
        if (!result) return;
        if (seq !== cleanupSeqRef.current) return;
        recordCost(result.data.usage);
        // Only advance the cleaned marker if Sonnet actually produced text.
        // Empty output mid-stream means the model judged the input pure
        // filler — keep what we had and let the next cleanup catch up.
        if (result.data.text) {
          setCleanedReport(result.data.text);
          cleanedSegmentCountRef.current = result.segCount;
          recomputeTail();
        }
        setCleanupStatus("done");
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        if (seq !== cleanupSeqRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        setCleanupError(msg);
        setCleanupStatus("error");
      });
  }, [recomputeTail]);

  const appendRaw = useCallback(
    (chunk: string) => {
      const t = chunk.trim();
      if (!t) return;
      rawSegmentsRef.current.push(t);
      setRawText(rawSegmentsRef.current.join(" "));
      recomputeTail();
      // Whisper's segment is authoritative; clear the browser-SR interim
      // preview so we don't double-show the same words.
      setInterim("");
      if (cleanupModelRef.current === "sonnet" && isRecordingRef.current) {
        launchLiveCleanup();
      }
    },
    [launchLiveCleanup, recomputeTail],
  );

  // Live interim transcript from the browser's Web Speech API. Streams text
  // as the user speaks (no need to wait for our 1s VAD pause), so the user
  // sees their words appear immediately. Whisper's segment overwrites this
  // when it lands.
  const setupBrowserSR = useCallback(() => {
    type SRWindow = Window & {
      SpeechRecognition?: new () => SRInstance;
      webkitSpeechRecognition?: new () => SRInstance;
    };
    type SRInstance = {
      continuous: boolean;
      interimResults: boolean;
      lang: string;
      onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
      onerror: ((e: Event) => void) | null;
      onend: ((e: Event) => void) | null;
      start: () => void;
      stop: () => void;
    };
    const w = window as SRWindow;
    const SR = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";
    rec.onresult = (event) => {
      if (!isRecordingRef.current) return;
      let combined = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (!res.isFinal) combined += res[0].transcript;
      }
      setInterim(combined.trim());
    };
    rec.onerror = () => {
      // swallow — interim is a best-effort enhancement
    };
    rec.onend = () => {
      setInterim("");
      // Browser may auto-stop after long silence; restart while we're still
      // recording.
      if (isRecordingRef.current) {
        try {
          rec.start();
        } catch {
          // ignore: race with manual stop
        }
      }
    };
    try {
      rec.start();
    } catch {
      // ignore
    }
    speechRecRef.current = rec;
  }, []);

  const teardownBrowserSR = useCallback(() => {
    const rec = speechRecRef.current;
    if (!rec) return;
    try {
      rec.stop();
    } catch {
      // ignore
    }
    speechRecRef.current = null;
    setInterim("");
  }, []);

  const processSegment = useCallback(
    (blob: Blob) => {
      const p = (async () => {
        try {
          const tRes = await fetch("/api/transcribe", {
            method: "POST",
            headers: { "content-type": blob.type || "audio/webm" },
            body: blob,
          });
          if (!tRes.ok) return;
          const { text } = (await tRes.json()) as { text: string };
          appendRaw(text);
        } catch {
          // swallow per-segment errors; the next segment will retry the flow
        }
      })();
      pendingTranscribesRef.current.add(p);
      p.finally(() => pendingTranscribesRef.current.delete(p));
    },
    [appendRaw],
  );

  const startNewRecorder = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "audio/mp4";
    mimeRef.current = mime;
    const rec = new MediaRecorder(stream, { mimeType: mime });
    chunksRef.current = [];
    segmentStartRef.current = performance.now();
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
    };
    rec.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mime });
      chunksRef.current = [];
      if (blob.size > 0) processSegment(blob);
    };
    rec.start();
    recorderRef.current = rec;
  }, [processSegment]);

  const cutSegment = useCallback(() => {
    const old = recorderRef.current;
    if (!old || old.state === "inactive") return;
    try {
      old.stop();
    } catch {
      // ignore
    }
    startNewRecorder();
  }, [startNewRecorder]);

  const tick = useCallback(() => {
    const analyser = analyserRef.current;
    if (!analyser) return;
    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    setLevel(rms);

    const now = performance.now();
    if (rms > SILENCE_THRESHOLD) {
      if (!speakingRef.current) setIsListening(true);
      speakingRef.current = true;
      silenceStartRef.current = null;
    } else if (speakingRef.current) {
      if (silenceStartRef.current === null) {
        silenceStartRef.current = now;
      } else if (now - silenceStartRef.current >= PAUSE_MS) {
        const segDuration = now - segmentStartRef.current;
        if (segDuration > MIN_SEGMENT_MS) cutSegment();
        speakingRef.current = false;
        silenceStartRef.current = null;
        setIsListening(false);
      }
    }
    rafRef.current = requestAnimationFrame(tick);
  }, [cutSegment]);

  const teardownAudio = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void audioCtxRef.current?.close();
    audioCtxRef.current = null;
    analyserRef.current = null;
    speakingRef.current = false;
    silenceStartRef.current = null;
    setIsListening(false);
    setLevel(0);
  }, []);

  const reset = useCallback(() => {
    rawSegmentsRef.current = [];
    cleanedSegmentCountRef.current = 0;
    cleanupAbortRef.current?.abort();
    cleanupAbortRef.current = null;
    cleanupSeqRef.current++;
    setRawText("");
    setRawTail("");
    setCleanedReport("");
    setCleanupStatus("idle");
    setCleanupError(null);
    setCostUSD(0);
    setLastCallUSD(0);
    setCallCount(0);
    setInterim("");
  }, []);

  const start = useCallback(async () => {
    if (isRecording) return;
    reset();

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    streamRef.current = stream;

    const Ctor: typeof AudioContext =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctor();
    audioCtxRef.current = ctx;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    analyserRef.current = analyser;

    startNewRecorder();
    isRecordingRef.current = true;
    setIsRecording(true);
    rafRef.current = requestAnimationFrame(tick);
    setupBrowserSR();
  }, [isRecording, reset, setupBrowserSR, startNewRecorder, tick]);

  const stop = useCallback(async () => {
    if (!isRecording) return;
    isRecordingRef.current = false;
    teardownBrowserSR();

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      await new Promise<void>((resolve) => {
        const prevOnStop = rec.onstop;
        rec.onstop = (e) => {
          prevOnStop?.call(rec, e);
          resolve();
        };
        try {
          rec.stop();
        } catch {
          resolve();
        }
      });
    }

    teardownAudio();
    setIsRecording(false);

    // Cancel any in-flight live cleanup so its response can't overwrite the
    // final one. Bumping seq is what makes the abort observable to the
    // response handler even if it raced.
    cleanupSeqRef.current++;
    cleanupAbortRef.current?.abort();
    cleanupAbortRef.current = null;

    await Promise.allSettled([...pendingTranscribesRef.current]);

    const finalRaw = rawSegmentsRef.current.join(" ").trim();
    if (!finalRaw) {
      setCleanupStatus("done");
      return;
    }

    setCleanupStatus("running");
    setCleanupError(null);
    try {
      const cRes = await fetch("/api/cleanup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: finalRaw, model: cleanupModelRef.current }),
      });
      if (!cRes.ok) {
        const j = (await cRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? `cleanup HTTP ${cRes.status}`);
      }
      const result = (await cRes.json()) as { text: string; usage?: CleanupUsage };
      recordCost(result.usage);
      setCleanedReport(result.text || finalRaw);
      cleanedSegmentCountRef.current = rawSegmentsRef.current.length;
      setRawTail("");
      setCleanupStatus("done");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCleanupError(msg);
      setCleanupStatus("error");
    }
  }, [isRecording, teardownAudio, teardownBrowserSR]);

  useEffect(() => {
    return () => {
      teardownAudio();
      teardownBrowserSR();
    };
  }, [teardownAudio, teardownBrowserSR]);

  return {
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
  };
}
