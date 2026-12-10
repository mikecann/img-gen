import { describe, it, expect } from "bun:test";
import {
  chooseModelId,
  isDefaultCandidateId,
  listFallbackModelIds,
  OFFLINE_MODELS,
  sortImageModels,
} from "../src/shared/models.js";
import { filterImageModels } from "../src/bun/generation.js";

const image = { modality: "text+image->text+image" };

// A cut of OpenRouter's list from December 2026, oldest first on purpose.
const LIVE = [
  { id: "google/gemini-2.5-flash-image", name: "Nano Banana", created: 100, architecture: image },
  { id: "openai/gpt-5-image", name: "GPT-5 Image", created: 110, architecture: image },
  { id: "google/gemini-3.1-flash-image-preview", name: "Nano Banana 2 Preview", created: 200, architecture: image },
  { id: "google/gemini-3.1-flash-lite-image", name: "Nano Banana 2 Lite", created: 300, architecture: image },
  { id: "google/gemini-nano-banana-2.1", name: "Nano Banana 2.1", created: 400, architecture: image },
  { id: "google/gemini-nano-banana-2.1:batch", name: "Nano Banana 2.1 (batch)", created: 400, architecture: image },
  { id: "openai/gpt-6-image", name: "GPT-6 Image", created: 450, architecture: image },
  { id: "openrouter/auto-code", name: "Auto Code", created: 460, architecture: image },
  { id: "google/gemini-nano-banana-3", name: "Nano Banana 3", created: 500, architecture: image },
  { id: "google/gemini-5-neon", name: "Text only", created: 600, architecture: { modality: "text->text" } },
];

describe("isDefaultCandidateId", () => {
  it("takes full Google image models", () => {
    expect(isDefaultCandidateId("google/gemini-nano-banana-3")).toBe(true);
    expect(isDefaultCandidateId("google/gemini-3-pro-image-preview")).toBe(true);
  });

  it("leaves out lite models, variants and other providers", () => {
    expect(isDefaultCandidateId("google/gemini-3.1-flash-lite-image")).toBe(false);
    expect(isDefaultCandidateId("google/gemini-nano-banana-2.1:batch")).toBe(false);
    expect(isDefaultCandidateId("openai/gpt-6-image")).toBe(false);
  });
});

describe("sortImageModels", () => {
  it("puts the newest full Google model first, so a new release becomes the default", () => {
    const imageOnly = LIVE.filter((m) => m.architecture === image);
    expect(sortImageModels(imageOnly)[0].id).toBe("google/gemini-nano-banana-3");
  });

  it("lists default candidates newest first, then everything else newest first", () => {
    const ids = sortImageModels(filterImageModels(LIVE)).map((m) => m.id);
    expect(ids).toEqual([
      "google/gemini-nano-banana-3",
      "google/gemini-nano-banana-2.1",
      "google/gemini-3.1-flash-image-preview",
      "google/gemini-2.5-flash-image",
      "openai/gpt-6-image",
      "google/gemini-nano-banana-2.1:batch",
      "google/gemini-3.1-flash-lite-image",
      "openai/gpt-5-image",
    ]);
  });

  it("keeps the given order when nothing has a date", () => {
    const ids = sortImageModels([
      { id: "google/a", name: "A" },
      { id: "google/b", name: "B" },
    ]).map((m) => m.id);
    expect(ids).toEqual(["google/a", "google/b"]);
  });

  it("still orders a list with no Google model, newest first", () => {
    const ids = sortImageModels([
      { id: "openai/old", name: "Old", created: 1 },
      { id: "openai/new", name: "New", created: 2 },
    ]).map((m) => m.id);
    expect(ids).toEqual(["openai/new", "openai/old"]);
  });
});

describe("filterImageModels", () => {
  it("returns the live list ready for the picker: routers and text models gone, newest Google first", () => {
    const result = filterImageModels(LIVE);
    expect(result[0]).toEqual({ id: "google/gemini-nano-banana-3", name: "Nano Banana 3" });
    expect(result.some((m) => m.id.startsWith("openrouter/"))).toBe(false);
    expect(result.some((m) => m.id === "google/gemini-5-neon")).toBe(false);
  });

  it("reads output_modalities when modality is missing", () => {
    const result = filterImageModels([
      { id: "google/x", name: "X", architecture: { output_modalities: ["image", "text"] } },
      { id: "google/y", name: "Y", architecture: { output_modalities: ["text"] } },
    ]);
    expect(result.map((m) => m.id)).toEqual(["google/x"]);
  });
});

describe("listFallbackModelIds", () => {
  it("is the three newest default candidates", () => {
    expect(listFallbackModelIds(filterImageModels(LIVE))).toEqual([
      "google/gemini-nano-banana-3",
      "google/gemini-nano-banana-2.1",
      "google/gemini-3.1-flash-image-preview",
    ]);
  });

  it("falls back to the offline list when the live one has no candidate", () => {
    expect(listFallbackModelIds([{ id: "openai/gpt-6-image", name: "GPT-6 Image" }])).toEqual(
      OFFLINE_MODELS.map((m) => m.id),
    );
  });
});

describe("chooseModelId", () => {
  const list = [
    { id: "google/new", name: "New" },
    { id: "google/old", name: "Old" },
  ];

  it("moves to the newest model when the list loads", () => {
    expect(chooseModelId("google/old", list, false)).toBe("google/new");
  });

  it("keeps a model the user picked while the list loaded", () => {
    expect(chooseModelId("google/old", list, true)).toBe("google/old");
  });

  it("drops a picked model the live list no longer offers", () => {
    expect(chooseModelId("google/gone", list, true)).toBe("google/new");
  });
});
