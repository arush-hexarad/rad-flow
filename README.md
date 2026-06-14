# rad-flow

Ambient dictation tool for radiologists. The radiologist clicks **Dictate** and
speaks naturally as they read a scan. Audio is captured in the browser, and
every time they pause for half a second the segment is finalized through a
two-stage pipeline:

1. **MedASR** ([`google/medasr`](https://huggingface.co/google/medasr)) —
   transcribes the audio segment.
2. **MedGemma** ([`google/medgemma-1.5-4b-it`](https://huggingface.co/google/medgemma-1.5-4b-it)) —
   fixes likely ASR errors (especially medical terms), removes filler words,
   and splits the chunk into clean sentences.

The cleaned text replaces the pending raw transcript in-place inside a single
text container, so the radiologist sees the report build up live.

## Setup

1. Install dependencies:
   ```sh
   npm install
   ```

2. Accept the model licenses on Hugging Face while signed in:
   - https://huggingface.co/google/medasr
   - https://huggingface.co/google/medgemma-1.5-4b-it

3. Create a token at https://huggingface.co/settings/tokens (read access is
   sufficient) and put it in `.env.local`:
   ```sh
   cp .env.local.example .env.local
   # then edit HF_TOKEN
   ```

4. Run:
   ```sh
   npm run dev
   ```
   Open http://localhost:3000 and grant microphone permission.

## Notes

- The browser records `audio/webm;codecs=opus` chunks. The MedASR endpoint on
  HF Inference accepts this format directly; if you self-host you may need to
  transcode to 16 kHz mono WAV.
- HF serverless inference does not always serve gated medical models on every
  account tier. If you get a `402`/`403` from `/api/transcribe` or
  `/api/cleanup`, either deploy your own [Inference Endpoint](https://huggingface.co/inference-endpoints)
  for these models and point `HF_PROVIDER`/the token at it, or run the models
  locally and override `ASR_MODEL` / `LLM_MODEL` to your local gateway.
- Pause threshold (500 ms), silence RMS (0.015), and minimum segment length
  (600 ms) are tunable constants at the top of [`lib/useDictation.ts`](lib/useDictation.ts).

## Layout

```
app/
  layout.tsx            shell
  page.tsx              UI (Dictate button + single live report container)
  globals.css           styles
  api/
    transcribe/route.ts MedASR proxy
    cleanup/route.ts    MedGemma proxy
lib/
  hf.ts                 InferenceClient + env config
  useDictation.ts       mic capture, VAD pause detection, segment pipeline
```
