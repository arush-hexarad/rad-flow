import { NextRequest, NextResponse } from "next/server";
import { hf, HF_PROVIDER, ASR_MODEL } from "@/lib/hf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Cyrillic, Arabic, Hebrew, Devanagari, Hiragana/Katakana, CJK, Hangul.
// Whisper drifts into these scripts on near-silence even with language="en".
const NON_LATIN =
  /[Ѐ-ԯ֐-׿؀-ۿऀ-ॿ぀-ヿ一-鿿가-힯]/;

function stripNonLatin(text: string): string {
  if (!NON_LATIN.test(text)) return text;
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((s) => !NON_LATIN.test(s))
    .join(" ")
    .trim();
}

// Whisper hallucinates these phrases when fed silence/noise.
// See e.g. https://github.com/openai/whisper/discussions/928
const HALLUCINATIONS = new Set(
  [
    "thank you",
    "thank you.",
    "thanks for watching",
    "thanks for watching.",
    "thanks for watching!",
    "thank you for watching",
    "thank you for watching.",
    "you",
    "you.",
    "bye",
    "bye.",
    "okay",
    "okay.",
    ".",
    "...",
  ].map((s) => s.toLowerCase()),
);

function filterHallucinations(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  // Whole-output match (case-insensitive, ignoring trailing punctuation).
  const norm = trimmed.toLowerCase().replace(/\s+/g, " ");
  if (HALLUCINATIONS.has(norm)) return "";
  // Whisper sometimes repeats the same short hallucination ("Thank you. Thank you.").
  // Split on sentence punctuation; if every sentence is a known hallucination, drop all.
  const sentences = norm.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  if (sentences.length > 0 && sentences.every((s) => HALLUCINATIONS.has(s) || HALLUCINATIONS.has(s + "."))) {
    return "";
  }
  // Strip trailing hallucinated sentences from an otherwise real transcript.
  const origSentences = trimmed.split(/(?<=[.!?])\s+/);
  while (
    origSentences.length > 1 &&
    HALLUCINATIONS.has(origSentences[origSentences.length - 1].trim().toLowerCase())
  ) {
    origSentences.pop();
  }
  return origSentences.join(" ").trim();
}

export async function POST(req: NextRequest) {
  if (!process.env.HF_TOKEN) {
    return NextResponse.json(
      { error: "HF_TOKEN is not configured on the server." },
      { status: 500 },
    );
  }

  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.byteLength === 0) {
    return NextResponse.json({ text: "" });
  }

  try {
    const result = await hf.automaticSpeechRecognition({
      model: ASR_MODEL,
      data: new Blob([new Uint8Array(buf)], {
        type: req.headers.get("content-type") ?? "audio/webm",
      }),
      provider: HF_PROVIDER,
      parameters: { language: "english", return_timestamps: false },
    });
    const cleaned = stripNonLatin(filterHallucinations(result.text ?? ""));
    return NextResponse.json({ text: cleaned });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[transcribe]", message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
