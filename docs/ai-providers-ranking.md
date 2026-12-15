# AI Providers & API Key Ranking (`mba` / New Era Jewels)

> **Security notice:** Never store raw API keys in Git or Markdown docs. All secrets live in gitignored `.env.local` and Vercel Secret env vars. Rotate any API key previously pasted in chat (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, `META_API_KEY`) from their provider dashboards after testing. Also never scrape third-party leaked keys from GitHub—use only official free tiers or your own account keys.

---

## 1. Configured & Active Providers Ranked by Performance, Utility & Capability

| Rank  | Provider                                              | Key Env Var (`mba-api`)                                                | Model Used in `mba`                                                                                                | Vision / Bill OCR Capability                                                                    | Live Probe Result                                                                          | Latency & Quota / Cost                                                | Data Residency                                                    | Best Utility Role in `mba`                                                                   |
| :---: | :---------------------------------------------------- | :--------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------- | :-------------------------------------------------------------------- | :---------------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| **1** | **AWS Bedrock (India)** _(Target Production Default)_ | `AWS_ROLE_ARN` (Vercel OIDC, zero static keys) + `AI_PROVIDER=bedrock` | `in.anthropic.claude-haiku-4-5-20251001-v1:0` + `amazon.titan-embed-text-v2:0`                                     | **Excellent** (native multi-image OCR, crisp JSON schema adherence, Hindi/English estimates)    | Pending AWS Support Case `179726131400355` (`Error 002` account hold)                      | Covered by your **\$179.70 AWS credits** (~12,000 paise/1M est.)      | **India-only (`ap-south-1` / `ap-south-2`)** — Mumbai & Hyderabad | Primary production AI when AWS lifts `Error 002` (compliant without `AI_ALLOW_CROSS_REGION`) |
| **2** | **Google Gemini API** _(Primary Live Vision)_         | `GEMINI_API_KEY` (+ `GEMINI_MODEL=gemini-3.5-flash`)                   | `gemini-3.5-flash` (auto-discovered via `flash()`; avoids retired `gemini-2.5-flash` & slow `gemini-flash-latest`) | **Strongest free/low-cost OCR** on dense handwritten/printed Indian bills + long strip context  | **`200 OK`** (`gemini-3.5-flash`: **2.99s**; `gemini-3.5-flash-lite`: 6.26s)               | Generous Google AI Studio free tier + low cost (~3,000 paise/1M)      | Global / US                                                       | **#1 live bill-photo reader** today while `AI_PROVIDER` awaits Bedrock unlock                |
| **3** | **OpenAI** _(Accuracy Fallback & Proofreader)_        | `OPENAI_API_KEY`                                                       | `gpt-5.4-mini` (`reasoning_effort: low`, `gpt-4o-mini` tested too)                                                 | **Highest structured JSON reliability** on tricky multi-column tables, ditto marks, & pack math | **`200 OK`** (`gpt-5.4-mini`: **2.04s**; `gpt-4o-mini`: 1.10s)                             | Pay-as-you-go credit (~10,000 paise/1M)                               | Global / US                                                       | **#2 high-precision fallback** if Gemini hits rate limits or returns malformed rows          |
| **4** | **Groq** _(Ultra-Fast Backup)_                        | `GROQ_API_KEY`                                                         | `qwen/qwen3.8-27b` (`reasoning_format: hidden` + `<think>` stripping)                                              | **Good** multimodal OCR (`GROQ_VISION_MODEL=off` disables if vision not needed)                 | **`200 OK`** (`qwen/qwen3.8-27b`: **112 ms!**)                                             | Free/high-RPM developer tier (~5,000 paise/1M)                        | Global / US                                                       | **#3 ultra-low-latency backup** (~112 ms) & text-JSON repair / classification                |
| **5** | **Meta Llama API** _(Staged Multimodal Backup)_       | `META_API_KEY` (supports both `LLM_...` & `LLM\|...`)                  | `Llama-4-Maverick-17B-128E-Instruct-FP8`                                                                           | **Strong** Llama 4 open-weight multimodal understanding via `api.llama.com/compat/v1`           | Auth OK, returns **`402 Billing Issue`** (`dev.meta.ai/billing/?team_id=2122501932016333`) | Requires resolving billing on Meta Developer portal (~4,000 paise/1M) | Global / US                                                       | **#4 hot standby** once Meta billing is activated                                            |

---

## 2. Active Fallback Chain in `mba`

Configured via `AI_PHOTO_ORDER` in [vision.ts](file:///C:/Users/Riya%20yadav/.gemini/antigravity/scratch/mba/apps/api/src/vision.ts):

```text
gemini (gemini-3.5-flash)  -->  openai (gpt-5.4-mini)  -->  groq (qwen/qwen3.8-27b)  -->  meta (Llama-4-Maverick-17B-128E-Instruct-FP8)
```

Once AWS Support resolves case `179726131400355`, setting `AI_PROVIDER=bedrock` automatically places **`bedrock` (`in.anthropic.claude-haiku-4-5-20251001-v1:0`, Mumbai/Hyderabad)** at position **#0** ahead of all external providers.

---

## 3. Legitimate Free-Tier Providers from GitHub `free-api-key` Ecosystem

Tracked from `open-free-llm-api/awesome-freellm-apis` and `mnfst/awesome-free-llm-apis` (usable anytime via OpenAI-compatible HTTP calls for future automations):

| Rank  | Provider                                                 | Free Modality               | Key / Quota Notes                                                                                | Best Future Automation Fit                                                    |
| :---: | :------------------------------------------------------- | :-------------------------- | :----------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------- |
| **A** | **OpenRouter (`:free` models)**                          | Text + rotating Open Vision | ~20 RPM, 50 req/day without deposit (1,000 req/day with \$10 lifetime balance), no card to start | Zero-cost experimentation across Qwen-VL / Gemma / Mistral models             |
| **B** | **Z.ai (Zhipu) `GLM-4.6V-Flash`**                        | Native Vision + Text        | Free developer flash tier (throttled at peak hours)                                              | Extra backup bill-photo OCR reader                                            |
| **C** | **Cohere Trial (`Command A Vision`)**                    | Vision + Text + Embed       | ~20 RPM, 1,000 calls/month evaluation quota (non-commercial)                                     | Internal prototyping and similarity tests                                     |
| **D** | **Cerebras / SambaNova / NVIDIA NIM**                    | Fast Open Text Models       | Generous free tokens/sec for Llama / Qwen / DeepSeek text                                        | Non-vision workflows: Vyapar CSV column guessing, customer follow-up drafting |
| **E** | **Mistral Free / GitHub Models / Cloudflare Workers AI** | Open Text + Edge Embeddings | Free daily edge/dev quotas                                                                       | Low-latency catalogue search reranking & multilingual EN/HI copy helpers      |

_(Cross-region disclaimer: any non-India provider in [vision.ts](file:///C:/Users/Riya%20yadav/.gemini/antigravity/scratch/mba/apps/api/src/vision.ts) stays gated behind `AI_ALLOW_CROSS_REGION=true`, `LABEL_EXTERNAL_AI=true`, and `LABEL_PROCESSING_APPROVED=true`.)_
