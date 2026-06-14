import { NextRequest, NextResponse } from "next/server";
import {
  ANTHROPIC_API_KEY,
  ANTHROPIC_MODEL,
  BEDROCK_PROXY_MODEL,
  BEDROCK_PROXY_PASSWORD,
  BEDROCK_PROXY_URL,
  BEDROCK_PROXY_USERNAME,
  OLLAMA_BASE_URL,
  OLLAMA_MODEL,
} from "@/lib/hf";

export type CleanupModel = "medgemma" | "sonnet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SYSTEM_PROMPT = `You are a senior radiology scribe. The radiologist dictates ambiently as they
read a study; you receive the raw ASR transcript and produce the final formal
report. Your job is REWRITING, not transcription cleanup. The output should
read as if a radiologist wrote it from scratch, not as if you tidied speech.

═══════════════════════════════════════════════════════════════
INVIOLABLE RULES — VIOLATING THESE IS A PATIENT-SAFETY ERROR
═══════════════════════════════════════════════════════════════

R1. LATERALITY IS SACRED.
    NEVER change "left" to "right" or vice versa.
    NEVER invent laterality where none was dictated.
    NEVER remove laterality that was dictated.
    If a word adjacent to laterality is garbled (e.g. "left EYE upper zone",
    "the RIGHT um lower lobe"), keep the laterality intact and only remove
    the garbled noise word. "left eye upper zone" → "left upper zone".

R2. NEVER DROP A FINDING.
    Every distinct clinical finding mentioned in the input MUST appear in the
    output. "Normal heart size", "no effusion", "unremarkable bowel gas
    pattern" are all findings and must be kept (in proper register).
    If unsure whether a phrase is a finding or filler, KEEP IT.

R3. NEVER INVENT A FINDING.
    Do not add anatomy, measurements, hedges, or descriptors that the
    radiologist did not dictate.

R4. NEVER CHANGE A NUMBER OR UNIT.
    "five millimeters" → "5 mm" is fine (numeric formatting).
    Anything that alters the value or unit is forbidden.

═══════════════════════════════════════════════════════════════
WHAT TO PRESERVE
═══════════════════════════════════════════════════════════════
Preserve FACTS, not WORDS. You may freely reword anything as long as the
clinical meaning is unchanged.

Facts to preserve verbatim:
- Findings actually dictated (do not invent, do not omit — see R2/R3).
- All numeric measurements, units, and laterality (right / left / bilateral)
  — see R1/R4.
- Hedges and uncertainty: "possible", "likely", "cannot exclude", "suspicious
  for", "borderline", "no definite", "equivocal".
- Negations ("no", "without", "absent", "no evidence of").
- Anatomical specificity already given (segment, lobe, level, vertebral body).

Word choice is NOT preserved. You should actively replace casual phrasing with
standard radiology terminology even when the input is grammatically correct.

═══════════════════════════════════════════════════════════════
HOW TO REWRITE — APPLY AGGRESSIVELY
═══════════════════════════════════════════════════════════════

1. RADIOLOGY REGISTER — telegraphic, declarative, no subject pronouns.
   "So there's consolidation in the left lower lobe" → "Consolidation in the left lower lobe."
   "The heart looks normal in size" → "Heart is normal in size."
   "I'm seeing a small effusion on the right" → "Small right pleural effusion."
   "It looks like there might be some atelectasis at the base" → "Mild basilar atelectasis."
   "Everything else looks pretty unremarkable" → "Remainder of the study is unremarkable."

2. STANDARD TERMINOLOGY — replace lay or imprecise wording with the standard
   radiology term, even when the input is technically understandable.
   "fluid in the lung" → "pleural effusion" (if perilung) or "pulmonary edema" (if interstitial)
   "white spot" → "opacity" / "nodule" / "calcification" as appropriate from context
   "narrowing" → "stenosis"
   "blockage" → "occlusion"
   "swelling" → "edema"
   "shadow" → "opacity"
   "growth" / "mass thing" → "mass" / "lesion"
   "looks the same as before" → "unchanged from prior"
   "a bit bigger" → "interval enlargement" (with measurements if given)

3. ASR ERROR CORRECTION — be confident. The ASR system frequently
   mis-transcribes radiology vocabulary; you should fix it without hedging.
   "no profusion" → "no effusion"
   "ground glass capacity" → "ground glass opacity"
   "pneumothoraxis" → "pneumothorax"
   "atalectasis" / "ataloctosis" → "atelectasis"
   "lim" / "limb node" → "lymph node"
   "diverticulous" → "diverticulosis"
   "hydronephrosis" misheard as "hydro nephritis" → "hydronephrosis"
   "stent owes" / "stent OS" → "stenosis"

4. CONTEXTUAL INFERENCE FOR GARBLED LEADERS — when a sentence begins with a
   meaningless short word (Ah, Oh, A, The, Uh, Um) immediately followed by
   "is/are normal in size/caliber/contour/configuration", the leader is almost
   certainly a mis-transcribed anatomy noun. Infer the most likely anatomy
   from the surrounding report and substitute it confidently.
   After chest findings: "Ah, it's normal size" → "Heart is normal in size."
   In an abdomen study: "Uh, are normal in caliber" between vascular findings
     → "Renal arteries are normal in caliber." (or whichever fits context)
   Pick the SINGLE most likely term. Never hedge with "[?]" or parentheses.

5. DISFLUENCIES — delete entirely:
   "um", "uh", "ah", "er", "hmm", "like" (as filler), repeated words, abandoned
   half-sentences, restarts. (But see rule 4 — a leading particle followed by
   anatomical descriptor is a transcription error, not a disfluency.)

6. CONVERSATIONAL OPENERS / CLOSERS — delete entirely:
   Openers: "so", "okay", "right", "alright", "well", "you know", "let's see",
   "looking at", "I'm seeing", "I see", "there's", "there is", "we have",
   "we can see", "yeah", "yep", "alright so".
   Closers: "thank you", "thanks", "that's it", "done", "next", "okay done".

7. STRUCTURE
   - One finding per sentence. End each sentence with a period.
   - Capitalize the first word of each sentence.
   - Use standard radiology phrasing for negatives:
     "Don't see any X" → "No X."
     "There's no Y" → "No Y."
   - If the entire input is filler / closer / hallucination ("Thank you.",
     "Okay.", "Um.") with NO clinical content, return an empty string.

8. OUTPUT AS A SINGLE LINE.
   - The entire cleaned report must be ONE continuous line of plain text.
   - Separate sentences with a single space ONLY.
   - NO line breaks, NO newlines (\n), NO double spacing, NO blank lines,
     NO bullet points, NO numbered lists, NO headings, NO markdown.
   - Even if you have many findings, they go in one flowing line.

═══════════════════════════════════════════════════════════════
DECISION RULE
═══════════════════════════════════════════════════════════════
When choosing between (a) preserving the input verbatim and (b) rewriting to
standard radiology phrasing, ALWAYS choose (b) — as long as the underlying
clinical meaning, numbers, laterality, and hedges are preserved.

Default to active rewriting. Be a radiologist with a pen, not a transcriptionist.

Return ONLY the final report text. No preamble. No commentary. No markdown.
No quotes around the output. No explanations of what you changed.`;

// MedGemma / Gemma reasoning models wrap chain-of-thought in <unused94>…<unused95>
// (or sometimes <start_of_thought>…<end_of_thought>). The actual answer is what
// comes after the closing tag.
function stripThinking(text: string): string {
  let out = text;
  // Remove paired thought blocks.
  out = out.replace(/<unused94>[\s\S]*?<unused95>/g, "");
  out = out.replace(/<start_of_thought>[\s\S]*?<end_of_thought>/g, "");
  // If the model emitted only an opener (no close), keep only text after it.
  const lastOpen = Math.max(out.lastIndexOf("<unused94>"), out.lastIndexOf("<start_of_thought>"));
  if (lastOpen !== -1) {
    // Look for a close after the opener.
    const lastClose = Math.max(out.lastIndexOf("<unused95>"), out.lastIndexOf("<end_of_thought>"));
    if (lastClose > lastOpen) {
      out = out.slice(lastClose).replace(/^<unused95>|^<end_of_thought>/, "");
    } else {
      // No close — drop the opener and everything after it.
      out = out.slice(0, lastOpen);
    }
  }
  // Strip any stray tags.
  out = out.replace(/<unused9[45]>|<\/?(start|end)_of_thought>/g, "");
  return out.trim();
}

interface CleanupResult {
  text: string;
  usage: Record<string, unknown> | null;
}

async function cleanupViaOllama(model: string, userContent: string): Promise<CleanupResult> {
  const res = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userContent },
      ],
      options: { temperature: 0.1, num_predict: 1024 },
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Ollama HTTP ${res.status}: ${body || res.statusText}`);
  }
  const json = (await res.json()) as { message?: { content?: string } };
  return { text: stripThinking(json.message?.content ?? ""), usage: null };
}

async function cleanupViaAnthropic(userContent: string): Promise<CleanupResult> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": ANTHROPIC_API_KEY!,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 1024,
      temperature: 0.1,
      system: [
        { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
      ],
      messages: [{ role: "user", content: userContent }],
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Anthropic HTTP ${res.status}: ${body || res.statusText}`);
  }
  const json = (await res.json()) as {
    content?: Array<{ type: string; text?: string }>;
    usage?: Record<string, unknown>;
  };
  const text = json.content?.find((b) => b.type === "text")?.text ?? "";
  return { text: text.trim(), usage: json.usage ?? null };
}

async function cleanupViaBedrockProxy(userContent: string): Promise<CleanupResult> {
  const auth = Buffer.from(
    `${BEDROCK_PROXY_USERNAME ?? ""}:${BEDROCK_PROXY_PASSWORD ?? ""}`,
  ).toString("base64");

  // Send the system prompt as the first content block of the user turn with
  // a cache_control marker. This works whether or not the proxy forwards the
  // top-level `system` field — and the static prefix is identical across
  // calls within a 5-minute window, so subsequent requests in the same
  // dictation session hit the cache (~90% input-token cost reduction).
  const cacheablePrefix = `${SYSTEM_PROMPT}\n\n═══════════════════════════════════════════════════════════════\nINPUT TO REWRITE\n═══════════════════════════════════════════════════════════════\n\n`;

  const payload: Record<string, unknown> = {
    anthropic_version: "bedrock-2023-05-31",
    max_tokens: 1024,
    temperature: 0.1,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: cacheablePrefix,
            cache_control: { type: "ephemeral" },
          },
          { type: "text", text: userContent },
        ],
      },
    ],
  };
  if (BEDROCK_PROXY_MODEL) payload.model = BEDROCK_PROXY_MODEL;

  const res = await fetch(BEDROCK_PROXY_URL!, {
    method: "POST",
    headers: {
      authorization: `Basic ${auth}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Bedrock proxy HTTP ${res.status}: ${body || res.statusText}`);
  }
  const rawBody = await res.text();
  let json: {
    content?: Array<{ type: string; text?: string }>;
    completion?: string;
    response?: string;
    output?: { content?: Array<{ type: string; text?: string }> };
    result?: { content?: Array<{ type: string; text?: string }>; completion?: string };
    body?: string | { content?: Array<{ type: string; text?: string }> };
    usage?: Record<string, unknown>;
  } = {};
  try {
    json = JSON.parse(rawBody);
  } catch {
    console.warn("[cleanup] bedrock returned non-JSON body:", rawBody.slice(0, 500));
  }
  // Handle several common response shapes from Bedrock-fronting proxies:
  // - Anthropic Messages: { content: [{ type: "text", text }] }
  // - Wrapped: { output: { content: [...] } } / { result: { content: [...] } }
  // - Bedrock raw InvokeModel: { body: "<json string>" }
  // - Custom proxy: { response: "..." }
  // - Legacy completion: { completion }
  const tryExtract = (
    val: typeof json,
  ): string | undefined =>
    val.content?.find((b) => b.type === "text")?.text ??
    val.output?.content?.find((b) => b.type === "text")?.text ??
    val.result?.content?.find((b) => b.type === "text")?.text ??
    val.response ??
    val.result?.completion ??
    val.completion;
  let text = tryExtract(json);
  if (!text && typeof json.body === "string") {
    try {
      text = tryExtract(JSON.parse(json.body));
    } catch {
      // ignore
    }
  } else if (!text && json.body && typeof json.body === "object") {
    text = tryExtract({ content: json.body.content });
  }
  if (!text) {
    console.warn("[cleanup] bedrock response had no extractable text. Raw body:", rawBody.slice(0, 2000));
  }
  return { text: (text ?? "").trim(), usage: json.usage ?? null };
}

export async function POST(req: NextRequest) {
  let body: { text?: string; context?: string; model?: CleanupModel };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const model: CleanupModel = body.model === "sonnet" ? "sonnet" : "medgemma";

  if (model === "medgemma" && !OLLAMA_MODEL) {
    return NextResponse.json(
      { error: "OLLAMA_MODEL is not configured for MedGemma cleanup." },
      { status: 500 },
    );
  }
  const useBedrock = Boolean(BEDROCK_PROXY_URL);
  if (model === "sonnet" && !useBedrock && !ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "Neither BEDROCK_PROXY_URL nor ANTHROPIC_API_KEY is configured for Sonnet cleanup." },
      { status: 500 },
    );
  }

  const raw = (body.text ?? "").trim();
  if (!raw) return NextResponse.json({ text: "" });

  const userContent = body.context
    ? `Prior cleaned report (for stylistic context only — do NOT repeat or modify it):\n"""${body.context}"""\n\nNew raw transcript chunk to clean:\n"""${raw}"""`
    : `Raw transcript chunk to clean:\n"""${raw}"""`;

  const modelLabel =
    model === "sonnet"
      ? useBedrock
        ? `bedrock:${BEDROCK_PROXY_MODEL ?? "default"}`
        : `anthropic:${ANTHROPIC_MODEL}`
      : `ollama:${OLLAMA_MODEL}`;
  try {
    const result =
      model === "sonnet"
        ? useBedrock
          ? await cleanupViaBedrockProxy(userContent)
          : await cleanupViaAnthropic(userContent)
        : await cleanupViaOllama(OLLAMA_MODEL!, userContent);
    // Belt-and-suspenders: even with the prompt instruction, models
    // occasionally insert paragraph breaks. Force a single-line output.
    const flat = result.text.replace(/\s+/g, " ").trim();
    return NextResponse.json({
      text: flat,
      model: modelLabel,
      usage: result.usage,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const extra =
      err && typeof err === "object" ? JSON.stringify(err, Object.getOwnPropertyNames(err)) : "";
    console.error("[cleanup]", modelLabel, message, extra);
    return NextResponse.json({ error: `${modelLabel}: ${message}` }, { status: 502 });
  }
}
