// Pure generation logic - no Bun/Electrobun dependencies, fully testable.

import { OFFLINE_MODELS, sortImageModels } from "../shared/models.js";

// Only used when the live list can't be loaded. See src/shared/models.ts.
export const MODELS = OFFLINE_MODELS.map((m) => m.id);

export const API_URL = "https://openrouter.ai/api/v1/chat/completions";
export const MODELS_URL = "https://openrouter.ai/api/v1/models";

export type GenerateOneArgs = {
  prompt: string;
  inputDataUrl?: string;
  aspectRatio?: string;
  imageSize?: string;
  model: string;
  apiKey: string;
};

export type GenerateOneResult = { b64: string; comment: string };

export type OpenRouterModel = {
  id: string;
  name: string;
  created?: number;
  architecture?: { modality?: string; output_modalities?: string[] };
};

// ---------------------------------------------------------------------------
// Pure helpers - these are tested directly
// ---------------------------------------------------------------------------

export function buildRequestBody({
  prompt,
  inputDataUrl,
  aspectRatio,
  imageSize,
  model,
}: Omit<GenerateOneArgs, "apiKey">): Record<string, unknown> {
  const content: unknown[] = [];
  if (inputDataUrl) content.push({ type: "image_url", image_url: { url: inputDataUrl } });
  content.push({ type: "text", text: prompt });

  const imageConfig: Record<string, string> = {};
  if (aspectRatio && aspectRatio !== "auto") imageConfig.aspect_ratio = aspectRatio;
  if (imageSize && imageSize !== "auto") imageConfig.image_size = imageSize;

  const body: Record<string, unknown> = {
    model,
    modalities: ["image", "text"],
    messages: [{ role: "user", content }],
  };
  if (Object.keys(imageConfig).length > 0) body.image_config = imageConfig;
  return body;
}

export function extractImage(data: {
  choices?: Array<{
    message: { images?: Array<{ image_url: { url: string } }>; content?: string };
  }>;
  error?: { message?: string; code?: number | string };
}): GenerateOneResult {
  // OpenRouter can answer 200 with only an error object (a provider failure).
  const message = data.choices?.[0]?.message;
  if (!message) {
    // The code is kept in the text, so a 429 sent this way still falls back to the next model.
    const code = data.error?.code ? ` (code ${data.error.code})` : "";
    throw new Error(`No image in response${code}: ${data.error?.message ?? "the response had no choices"}`);
  }
  if (!message.images?.length)
    throw new Error(`No image in response. Model said: ${message.content ?? "(nothing)"}`);
  const b64 = message.images[0].image_url?.url?.split(",", 2)[1];
  if (!b64) throw new Error("No image in response: the image data was empty");
  return { b64, comment: message.content?.trim() ?? "" };
}

function hasImageOutput(model: OpenRouterModel): boolean {
  const outputs = model.architecture?.output_modalities;
  if (outputs) return outputs.includes("image");
  return (model.architecture?.modality?.split("->")[1] ?? "").includes("image");
}

// The live list as the picker shows it: image models only, no routers, and the
// newest full Google model first so it becomes the default.
export function filterImageModels(models: OpenRouterModel[]): { id: string; name: string }[] {
  const imageModels = models.filter((m) => !m.id.startsWith("openrouter/") && hasImageOutput(m));
  return sortImageModels(imageModels).map((m) => ({ id: m.id, name: m.name }));
}

export function buildFallbackOrder(preferred: string, allModels: string[]): string[] {
  return [preferred, ...allModels.filter((m) => m !== preferred)];
}

// ---------------------------------------------------------------------------
// Network calls - injected fetch for testability
// ---------------------------------------------------------------------------

const REQUEST_TIMEOUT_MS = 90_000;

function timeout(ms: number): Promise<never> {
  return new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`Request timed out after ${ms / 1000}s`)), ms),
  );
}

export async function generateOne(
  args: GenerateOneArgs,
  fetchFn: typeof fetch = fetch,
): Promise<GenerateOneResult> {
  const body = buildRequestBody(args);
  const res = await Promise.race([
    fetchFn(API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${args.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://github.com/mikecann/img-gen",
        "X-Title": "img-gen",
      },
      body: JSON.stringify(body),
    }),
    timeout(REQUEST_TIMEOUT_MS),
  ]);

  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  return extractImage(await res.json() as Parameters<typeof extractImage>[0]);
}

export async function fetchImageModels(
  apiKey: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ id: string; name: string }[]> {
  const res = await fetchFn(MODELS_URL, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as { data: OpenRouterModel[] };
  return filterImageModels(json.data);
}

export async function generateWithFallback(
  args: Omit<GenerateOneArgs, "model"> & { model?: string },
  fallbackModels: string[],
  fetchFn: typeof fetch = fetch,
): Promise<GenerateOneResult> {
  const preferred = args.model ?? fallbackModels[0];
  const order = buildFallbackOrder(preferred, fallbackModels);

  for (const model of order) {
    try {
      return await generateOne({ ...args, model }, fetchFn);
    } catch (err) {
      if (String(err).includes("429")) {
        console.warn(`Model ${model} rate-limited, trying next...`);
        continue;
      }
      throw err;
    }
  }
  throw new Error("All models rate-limited. Try again later.");
}
