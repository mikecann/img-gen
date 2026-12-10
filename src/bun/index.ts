import { BrowserWindow, BrowserView } from "electrobun/bun";
import type { ImgGenRPC, GenerateParams, SseEvent, GeneratedImage } from "../shared/types.js";
import {
  MODELS,
  generateWithFallback,
  fetchImageModels,
} from "./generation.js";
import { createEventsServer } from "./events.js";
import { OFFLINE_MODELS, listFallbackModelIds } from "../shared/models.js";
import * as path from "path";
import * as fs from "fs";
import * as crypto from "crypto";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const folderPath = process.env["FOLDER_PATH"] ?? process.cwd();
const sessionId = crypto.randomUUID();
const apiKey = process.env["OPENROUTER_API_KEY"];

// Tried in order when a model is rate-limited. Replaced by the newest models
// once the live list has loaded.
let fallbackModelIds = MODELS;

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

const logPath = path.join(process.env["TEMP"] ?? "/tmp", "img-gen", "img-gen.log");
fs.mkdirSync(path.dirname(logPath), { recursive: true });

function log(msg: string) {
  const line = `${new Date().toISOString()} ${msg}\n`;
  fs.appendFileSync(logPath, line);
  console.log(msg);
}

// ---------------------------------------------------------------------------
// Temp directory
// ---------------------------------------------------------------------------

const tempDir = path.join(process.env["TEMP"] ?? "/tmp", "img-gen", sessionId);
fs.mkdirSync(tempDir, { recursive: true });

const imageStore = new Map<string, { tempPath: string }>();

// ---------------------------------------------------------------------------
// HTTP server - images + SSE
// ---------------------------------------------------------------------------

const { server, broadcast: broadcastSse, urlFor } = createEventsServer<SseEvent>((req) => {
  const url = new URL(req.url);
  const match = url.pathname.match(/^\/images\/([^/]+\.png)$/);
  if (match) {
    const filePath = path.join(tempDir, match[1]);
    if (fs.existsSync(filePath))
      return new Response(Bun.file(filePath), {
        headers: { "Content-Type": "image/png", "Access-Control-Allow-Origin": "*" },
      });
  }

  return new Response("Not found", { status: 404 });
});

log(`img-gen server at http://127.0.0.1:${server.port} | apiKey=${apiKey ? "set" : "MISSING"}`);

// ---------------------------------------------------------------------------
// Background generation task
// ---------------------------------------------------------------------------

async function runGeneration(params: GenerateParams) {
  const { jobId } = params;
  const count = Math.min(Math.max(params.variations ?? 1, 1), 4);

  log(`[${jobId}] Starting generation: count=${count} model=${params.model ?? "default"}`);
  broadcastSse({ kind: "generating", jobId });

  try {
    for (let i = 0; i < count; i++) {
      try {
        log(`[${jobId}] Calling OpenRouter (variation ${i + 1}/${count})...`);
        const { b64, comment } = await generateWithFallback(
          {
            prompt: params.prompt,
            inputDataUrl: params.inputImageDataUrl,
            aspectRatio: params.aspectRatio,
            imageSize: params.imageSize,
            model: params.model,
            apiKey: apiKey ?? "",
          },
          fallbackModelIds,
        );

        const imageId = crypto.randomUUID();
        const filename = `${imageId}.png`;
        const tempPath = path.join(tempDir, filename);
        fs.writeFileSync(tempPath, Buffer.from(b64, "base64"));
        imageStore.set(imageId, { tempPath });

        log(`[${jobId}] Success: ${imageId}`);
        broadcastSse({
          kind: "imageResult",
          jobId,
          image: { imageId, serveUrl: urlFor(`/images/${filename}`), tempPath, modelComment: comment },
        });
      } catch (err) {
        log(`[${jobId}] Error: ${err}`);
        broadcastSse({ kind: "imageError", jobId, error: String(err) });
      }
    }
  } catch (err) {
    // Outer catch - unexpected crash before or between iterations
    broadcastSse({ kind: "imageError", jobId, error: `Unexpected error: ${err}` });
  } finally {
    broadcastSse({ kind: "done", jobId });
  }
}

// ---------------------------------------------------------------------------
// RPC
// ---------------------------------------------------------------------------

const rpc = BrowserView.defineRPC<ImgGenRPC>({
  maxRequestTime: 15_000,
  handlers: {
    requests: {
      getConfig: () => ({ workingDir: folderPath, eventsUrl: urlFor("/events") }),

      getModels: async () => {
        if (!apiKey) return OFFLINE_MODELS;
        try {
          const models = await fetchImageModels(apiKey);
          if (models.length === 0) return OFFLINE_MODELS;
          fallbackModelIds = listFallbackModelIds(models);
          return models;
        } catch (err) {
          console.warn(`getModels failed: ${err}`);
          return OFFLINE_MODELS;
        }
      },

      generate: (params) => {
        if (!apiKey)
          throw new Error("OPENROUTER_API_KEY is not set. Add it to .env in the repo root.");
        // Fire-and-forget - result arrives via SSE, not via RPC response
        runGeneration(params).catch(console.error);
        return { jobId: params.jobId };
      },

      download: ({ imageId }) => {
        const entry = imageStore.get(imageId);
        if (!entry) throw new Error(`Unknown imageId: ${imageId}`);

        const filename = path.basename(entry.tempPath);
        let destPath = path.join(folderPath, filename);
        let counter = 1;
        while (fs.existsSync(destPath)) {
          const ext = path.extname(filename);
          const base = path.basename(filename, ext);
          destPath = path.join(folderPath, `${base}-${counter++}${ext}`);
        }

        fs.copyFileSync(entry.tempPath, destPath);
        console.log(`Downloaded to: ${destPath}`);
        return { savedPath: destPath };
      },
    },
  },
});

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

const win = new BrowserWindow({
  title: "Image Gen",
  url: "views://img-gen-ui/index.html",
  frame: { width: 900, height: 720, x: 120, y: 80 },
  rpc,
});

// Electrobun/WebView2 on Windows sometimes paints the initial webview before
// the native window settles into its final client size. A tiny native resize
// pulse reproduces the manual drag-resize fix.
function pulseWindowSize() {
  try {
    const { width, height } = win.getFrame();
    win.setSize(width + 1, height + 1);
    setTimeout(() => {
      try {
        win.setSize(width, height);
      } catch (err) {
        log(`[window] resize restore failed: ${err}`);
      }
    }, 40);
  } catch (err) {
    log(`[window] resize pulse failed: ${err}`);
  }
}

for (const delay of [150, 500, 1000]) {
  setTimeout(() => {
    log(`[window] resize pulse at ${delay}ms`);
    pulseWindowSize();
  }, delay);
}
