import { InferenceClient } from "@huggingface/inference";

const token = process.env.HF_TOKEN;
if (!token && process.env.NODE_ENV !== "test") {
  console.warn("[rad-flow] HF_TOKEN is not set. /api/* routes will return 500.");
}

export const hf = new InferenceClient(token ?? "");
export const HF_PROVIDER = process.env.HF_PROVIDER as
  | "hf-inference"
  | "together"
  | "replicate"
  | "fireworks-ai"
  | "nebius"
  | "novita"
  | "sambanova"
  | undefined;

export const ASR_MODEL = process.env.ASR_MODEL ?? "openai/whisper-large-v3-turbo";
export const LLM_MODEL = process.env.LLM_MODEL ?? "google/medgemma-1.5-4b-it";

// Optional local-LLM path. If OLLAMA_MODEL is set, /api/cleanup can use Ollama
// for MedGemma. Whether it does is determined by the `model` param the client
// sends.
export const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434";
export const OLLAMA_MODEL = process.env.OLLAMA_MODEL;

// Anthropic API for the Claude Sonnet cleanup option (direct).
export const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
export const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-6";

// Bedrock-via-proxy mode. When BEDROCK_PROXY_URL is set, /api/cleanup uses
// this instead of the direct Anthropic API for the "sonnet" option.
export const BEDROCK_PROXY_URL = process.env.BEDROCK_PROXY_URL;
export const BEDROCK_PROXY_USERNAME = process.env.BEDROCK_PROXY_USERNAME;
export const BEDROCK_PROXY_PASSWORD = process.env.BEDROCK_PROXY_PASSWORD;
export const BEDROCK_PROXY_MODEL = process.env.BEDROCK_PROXY_MODEL;
