// Which image model the app starts on, and which ones it falls back to.
// Shared by the Bun side and the UI, so it has no Bun or React in it.

import type { ImageModel } from "./types.js";

// What the app uses when OpenRouter's live list can't be loaded (offline, no key).
// It only has to be a sensible start: the live list replaces it on every launch.
export const OFFLINE_MODELS: ImageModel[] = [
  { id: "google/gemini-nano-banana-3", name: "Google: Nano Banana 3" },
  { id: "google/gemini-nano-banana-2.1", name: "Google: Nano Banana 2.1" },
  { id: "google/gemini-3.1-flash-image", name: "Google: Nano Banana 2 (Gemini 3.1 Flash Image)" },
];

// The default comes from Google's full image models, where newer has been better.
// Lite models, variants such as ":batch" and other providers stay in the picker.
const DEFAULT_PROVIDER_PREFIX = "google/";
const FALLBACK_COUNT = 3;

export function isDefaultCandidateId(id: string): boolean {
  return id.startsWith(DEFAULT_PROVIDER_PREFIX) && !id.includes(":") && !/lite/i.test(id);
}

// Default candidates newest first, then the rest newest first. Models without a
// date keep the order they came in.
export function sortImageModels<T extends { id: string; created?: number }>(models: T[]): T[] {
  const newestFirst = (a: T, b: T) => (b.created ?? 0) - (a.created ?? 0);
  const candidates = models.filter((m) => isDefaultCandidateId(m.id)).sort(newestFirst);
  const rest = models.filter((m) => !isDefaultCandidateId(m.id)).sort(newestFirst);
  return [...candidates, ...rest];
}

// The models tried, in order, when one is rate-limited. Expects a sorted list.
export function listFallbackModelIds(sortedModels: { id: string }[]): string[] {
  const candidateIds = sortedModels.map((m) => m.id).filter(isDefaultCandidateId);
  if (candidateIds.length === 0) return OFFLINE_MODELS.map((m) => m.id);
  return candidateIds.slice(0, FALLBACK_COUNT);
}

// The model the picker shows once the live list has loaded: the newest, unless
// the user already picked one that is still offered.
export function chooseModelId(currentId: string, sortedModels: ImageModel[], isPickedByUser: boolean): string {
  if (isPickedByUser && sortedModels.some((m) => m.id === currentId)) return currentId;
  return sortedModels[0].id;
}
