import { FONT_FAMILY, getFontString } from "@excalidraw/common";
import { exportScene } from "@excalidraw/excalidraw/scene/export";

import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import { compare, readSize, readTiledPng } from "./checks";
import { createScene, CROP, files, getCrops } from "./scene";

import "./style.css";

const STORAGE_KEY = "excalidraw-png-test";
const COMMIT = import.meta.env.VITE_APP_GIT_SHA || "local";

type Row = {
  test: string;
  size: string;
  ms?: number;
  longestFreezeMs?: number;
  mb?: number;
  worker?: "yes" | "no" | "failed";
  checks?: string;
  ok?: boolean;
  error?: string;
};

type Results = {
  commit: string;
  startedAt: string;
  finished: boolean;
  running: string | null;
  wasHidden: boolean;
  environment: Record<string, unknown>;
  rows: Row[];
  canvasLimits: Record<string, string>;
  offscreenText: Record<string, unknown> | null;
};

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const runButton = $<HTMLButtonElement>("run");
const copyButton = $<HTMLButtonElement>("copy");

let results: Results | null = null;

// The exporter falls back silently when its worker doesn't start or fails.
let workers = { started: 0, bands: 0, failed: 0 };
const NativeWorker = window.Worker;
window.Worker = class extends NativeWorker {
  constructor(url: string | URL, options?: WorkerOptions) {
    super(url, options);
    if (/png-worker/.test(String(url))) {
      workers.started++;
      this.addEventListener("message", ({ data }) =>
        data ? workers.bands++ : workers.failed++,
      );
      this.addEventListener("error", () => workers.failed++);
    }
  }
};

const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Safari may kill a page that runs out of memory. Keep what we have so far. */
const persist = () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(results));
  } catch {}
};

const measure = async <T>(run: () => Promise<T>) => {
  let longest = 0;
  let last = performance.now();
  let active = true;
  const tick = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    if (active) {
      requestAnimationFrame(tick);
    }
  };
  await nextFrame();
  longest = 0;
  last = performance.now();
  requestAnimationFrame(tick);
  workers = { started: 0, bands: 0, failed: 0 };
  const start = performance.now();
  try {
    const value = await run();
    const ms = Math.round(performance.now() - start);
    await nextFrame();
    return { value, ms, freeze: Math.round(longest) };
  } finally {
    active = false;
  }
};

const getConfig = (width: number, height: number, options: Options) => ({
  x: 0,
  y: 0,
  width,
  height,
  padding: 0,
  scale: 1,
  canvasBackgroundColor: options.transparent ? (false as const) : "#ffffff",
  theme: options.dark ? ("dark" as const) : ("light" as const),
});

type Options = { transparent?: boolean; dark?: boolean };

const exportTiled = (
  elements: readonly NonDeletedExcalidrawElement[],
  width: number,
  height: number,
  options: Options = {},
) =>
  exportScene({
    type: "png",
    data: { elements, files },
    config: getConfig(width, height, options),
  });

const exportSingleCanvas = async (
  elements: readonly NonDeletedExcalidrawElement[],
  width: number,
  height: number,
) => {
  const canvas = await exportScene({
    type: "canvas",
    data: { elements, files },
    config: getConfig(width, height, {}),
  });
  const [red, , , alpha] = canvas
    .getContext("2d")!
    .getImageData(width - 20, height - 20, 1, 1).data;
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve),
  );
  canvas.width = canvas.height = 0;
  if (!blob || red < 200 || !alpha) {
    throw new Error(blob ? "The canvas came out blank" : "No PNG returned");
  }
  return blob;
};

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const mb = (blob: Blob) => +(blob.size / 1e6).toFixed(1);
const size = (width: number, height: number) =>
  `${width.toLocaleString("en")} × ${height.toLocaleString("en")}`;

const showCrops = (title: string, parts: [string, ImageData][]) => {
  const figure = document.createElement("figure");
  const caption = document.createElement("figcaption");
  caption.textContent = title;
  const set = document.createElement("div");
  set.className = "set";
  for (const [label, data] of parts) {
    const cell = document.createElement("div");
    const canvas = document.createElement("canvas");
    canvas.width = data.width;
    canvas.height = data.height;
    canvas.getContext("2d")!.putImageData(data, 0, 0);
    const small = document.createElement("small");
    small.textContent = label;
    cell.append(canvas, small);
    set.append(cell);
  }
  figure.append(caption, set);
  $("crops").append(figure);
};

/** Checks every row of the PNG, and the joins against a single canvas. */
const verify = async (
  blob: Blob,
  elements: readonly NonDeletedExcalidrawElement[],
  title: string,
  options: Options = {},
) => {
  const { width, height } = await readSize(blob);
  const crops = getCrops(width, height);
  const { complete, rows, images } = await readTiledPng(blob, crops);
  if (new URLSearchParams(location.search).has("defect")) {
    // makes sure that the check can fail: repeats the line before the join
    const { data, width: w } = images[0];
    const y = crops[0].seamY;
    data.copyWithin(y * w * 4, (y - 25) * w * 4, (y - 24) * w * 4);
  }
  const compared = [];
  for (const [i, crop] of crops.entries()) {
    const canvas = await exportScene({
      type: "canvas",
      data: { elements, files },
      config: {
        ...getConfig(width, height, options),
        x: crop.x,
        y: crop.y,
        width: CROP.width,
        height: CROP.height,
      },
    });
    const reference = canvas
      .getContext("2d")!
      .getImageData(0, 0, CROP.width, CROP.height);
    const result = compare(images[i], reference, crop);
    compared.push(result);
    if (i === 0 || result.seam) {
      showCrops(`${title}, where four tiles meet`, [
        ["Tiled export", images[i]],
        ["Single canvas", reference],
        ["Difference", result.diff],
      ]);
    }
    canvas.width = canvas.height = 0;
  }
  const seam = compared.some((result) => result.seam);
  const visible = Math.max(...compared.map((result) => result.visiblePercent));
  return {
    ok: complete && !seam && visible < 5,
    checks: [
      complete ? "all rows present" : `incomplete, ${rows} rows`,
      seam ? "VISIBLE JOIN" : "no visible joins",
      `${visible}% pixels differ, ${Math.max(
        ...compared.map((result) => result.seamPercent),
      )}% along a join`,
    ].join("; "),
  };
};

const getEnvironment = () => {
  const context = document.createElement("canvas").getContext("2d")!;
  return {
    userAgent: navigator.userAgent,
    touchPoints: navigator.maxTouchPoints,
    cores: navigator.hardwareConcurrency,
    screen: `${screen.width} × ${screen.height} @${devicePixelRatio}`,
    offscreenCanvas: typeof OffscreenCanvas !== "undefined",
    offscreen2d:
      typeof OffscreenCanvas !== "undefined" &&
      !!new OffscreenCanvas(1, 1).getContext("2d"),
    compressionStream: typeof CompressionStream !== "undefined",
    decompressionStream: typeof DecompressionStream !== "undefined",
    canvasFilter: "filter" in context,
    showSaveFilePicker: "showSaveFilePicker" in window,
  };
};

/** Would text land in the same place if we drew in a worker instead? */
const compareOffscreenText = () => {
  if (typeof OffscreenCanvas === "undefined") {
    return null;
  }
  const offscreen = new OffscreenCanvas(1, 1).getContext("2d");
  const regular = document.createElement("canvas").getContext("2d")!;
  if (!offscreen) {
    return null;
  }
  const shifts = [];
  for (const fontFamily of [FONT_FAMILY.Excalifont, FONT_FAMILY.Nunito]) {
    for (const fontSize of [20, 28, 110]) {
      for (const text of [
        "Juniper Loop",
        "The quick brown fox jumps",
        "Available Tuesday, To AV",
      ]) {
        regular.font = offscreen.font = getFontString({ fontSize, fontFamily });
        shifts.push(
          Math.abs(
            regular.measureText(text).width - offscreen.measureText(text).width,
          ),
        );
      }
    }
  }
  return {
    lines: shifts.length,
    medianPx: +median(shifts).toFixed(2),
    maxPx: +Math.max(...shifts).toFixed(2),
  };
};

const probeCanvas = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  try {
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      return "no context";
    }
    context.fillStyle = "#f00";
    context.fillRect(width - 2, height - 2, 2, 2);
    return context.getImageData(width - 1, height - 1, 1, 1).data[0] === 255
      ? "works"
      : "blank";
  } catch (error: any) {
    return String(error.message || error);
  } finally {
    canvas.width = canvas.height = 0;
  }
};

const getSummary = () => {
  if (!results) {
    return [];
  }
  const { rows } = results;
  const tiled = rows.filter((row) => row.checks !== undefined);
  const find = (test: string) => rows.find((row) => row.test === test);
  const single = find("Single canvas");
  const medium = find("Tiled");
  const lines: [state: "good" | "bad" | "warn", text: string][] = [];
  const failed = rows.filter((row) => row.error && row !== single);
  if (!results.finished) {
    lines.push([
      "bad",
      `Not finished. ${
        results.running
          ? `Stopped during “${results.running}”. If the page reloaded by itself, it most likely ran out of memory.`
          : ""
      }`,
    ]);
  }
  for (const row of failed) {
    lines.push(["bad", `${row.test} (${row.size}) failed: ${row.error}`]);
  }
  const broken = tiled.filter((row) => !row.ok);
  for (const row of broken) {
    lines.push(["bad", `${row.test} (${row.size}): ${row.checks}`]);
  }
  if (tiled.length && !broken.length) {
    lines.push([
      "good",
      `All ${tiled.length} checked exports are complete, with no visible joins`,
    ]);
  }
  if (medium?.worker) {
    lines.push(
      medium.worker === "yes"
        ? ["good", "Compression ran in a worker"]
        : results.environment.compressionStream
        ? ["warn", "Compression didn't run in a worker"]
        : ["good", "Compression ran on the page, as expected in this browser"],
    );
  }
  if (single && medium?.ms) {
    lines.push(
      single.error
        ? [
            "warn",
            `A single canvas can't export ${single.size}: ${single.error}`,
          ]
        : [
            medium.longestFreezeMs! <= single.longestFreezeMs!
              ? "good"
              : "warn",
            `${single.size}: longest freeze ${medium.longestFreezeMs} ms tiled, ${single.longestFreezeMs} ms with a single canvas. Total ${medium.ms} ms, ${single.ms} ms`,
          ],
    );
  }
  if (results.offscreenText) {
    lines.push([
      (results.offscreenText.maxPx as number) > 0.5 ? "warn" : "good",
      `Text in an OffscreenCanvas is up to ${results.offscreenText.maxPx} px wider or narrower`,
    ]);
  }
  if (results.wasHidden) {
    lines.push([
      "warn",
      "The tab was hidden during the test. Please run again",
    ]);
  }
  return lines;
};

const getReport = () => {
  const lines = getSummary().map(
    ([state, text]) =>
      `${state === "good" ? "OK" : state === "bad" ? "FAIL" : "NOTE"}: ${text}`,
  );
  return `Excalidraw PNG export test\n${lines.join("\n")}\n\n${JSON.stringify(
    results,
    null,
    1,
  )}`;
};

const render = () => {
  if (!results) {
    return;
  }
  const columns = ["Test", "Size", "Time", "Longest freeze", "File", "Checks"];
  const table = $<HTMLTableElement>("results");
  table.replaceChildren();
  const head = table.createTHead().insertRow();
  for (const column of columns) {
    const cell = document.createElement("th");
    cell.textContent = column;
    head.append(cell);
  }
  const body = table.createTBody();
  for (const row of results.rows) {
    const line = body.insertRow();
    const texts = [
      row.test,
      row.size,
      row.ms === undefined ? "–" : `${(row.ms / 1000).toFixed(2)} s`,
      row.longestFreezeMs === undefined ? "–" : `${row.longestFreezeMs} ms`,
      row.mb === undefined ? "–" : `${row.mb} MB`,
      row.error ?? row.checks ?? "–",
    ];
    texts.forEach((text, i) => {
      const cell = line.insertCell();
      cell.textContent = text;
      if (i === 5 && (row.error || row.ok !== undefined)) {
        cell.className = row.error || !row.ok ? "bad" : "good";
      }
    });
  }
  $("verdict").replaceChildren(
    ...(runButton.disabled
      ? []
      : getSummary().map(([state, text]) => {
          const line = document.createElement("div");
          line.className = state;
          line.textContent = text;
          return line;
        })),
  );
  $<HTMLTextAreaElement>("raw").value = getReport();
};

const run = async () => {
  runButton.disabled = copyButton.disabled = true;
  copyButton.textContent = "Copy results to clipboard";
  $("crops").replaceChildren();
  const progress = $<HTMLProgressElement>("progress");
  progress.hidden = false;
  const current: Results = (results = {
    commit: COMMIT,
    startedAt: new Date().toISOString(),
    finished: false,
    running: null,
    wasHidden: document.hidden,
    environment: getEnvironment(),
    rows: [],
    canvasLimits: {},
    offscreenText: null,
  });
  const onHide = () => {
    current.wasHidden ||= document.hidden;
  };
  document.addEventListener("visibilitychange", onHide);

  const steps: [name: string, run: () => Promise<void>][] = [];
  const add = (
    test: string,
    width: number,
    height: number,
    export_: (elements: NonDeletedExcalidrawElement[]) => Promise<Blob>,
    {
      runs = 1,
      check,
      ...options
    }: { runs?: number; check?: boolean } & Options = {},
  ) => {
    steps.push([
      `${test}, ${size(width, height)}`,
      async () => {
        const row: Row = { test, size: size(width, height) };
        current.rows.push(row);
        try {
          const elements = createScene(width, height);
          const measured = [];
          for (let i = 0; i < runs; i++) {
            measured.push(await measure(() => export_(elements)));
            await pause(150);
          }
          const { value: blob } = measured[measured.length - 1];
          row.ms = median(measured.map((result) => result.ms));
          row.longestFreezeMs = median(measured.map((r) => r.freeze));
          row.mb = mb(blob);
          if (test !== "Single canvas" && Math.max(width, height) > 4096) {
            row.worker = workers.failed
              ? "failed"
              : workers.bands
              ? "yes"
              : "no";
          }
          const actual = await readSize(blob);
          if (actual.width !== width || actual.height !== height) {
            throw new Error(`Came out as ${size(actual.width, actual.height)}`);
          }
          if (check) {
            Object.assign(
              row,
              await verify(
                blob,
                elements,
                `${test}, ${size(width, height)}`,
                options,
              ),
            );
          }
        } catch (error: any) {
          row.error = String(error?.message || error);
        }
      },
    ]);
  };

  const tiled =
    (width: number, height: number, options?: Options) =>
    (elements: NonDeletedExcalidrawElement[]) =>
      exportTiled(elements, width, height, options);

  // loads the fonts and code, so that the first result isn't an outlier
  add("Warm-up", 1500, 1000, tiled(1500, 1000));
  add("Small, not tiled", 3000, 2000, tiled(3000, 2000), { runs: 3 });
  add("Tiled", 6000, 5000, tiled(6000, 5000), { runs: 3, check: true });
  add(
    "Single canvas",
    6000,
    5000,
    (elements) => exportSingleCanvas(elements, 6000, 5000),
    { runs: 3 },
  );
  add(
    "Tiled, no worker",
    6000,
    5000,
    async (elements) => {
      const { CompressionStream } = window;
      Object.assign(window, { CompressionStream: undefined });
      try {
        return await exportTiled(elements, 6000, 5000);
      } finally {
        Object.assign(window, { CompressionStream });
      }
    },
    { check: true },
  );
  add(
    "Tiled, transparent",
    6000,
    5000,
    tiled(6000, 5000, { transparent: true }),
    { check: true, transparent: true },
  );
  add("Tiled, dark mode", 6000, 5000, tiled(6000, 5000, { dark: true }), {
    check: true,
    dark: true,
  });
  add("Tiled", 7249, 9616, tiled(7249, 9616), { check: true });
  add("Tiled", 16000, 12000, tiled(16000, 12000), { check: true });
  if ($<HTMLInputElement>("extra").checked) {
    add("Tiled", 30000, 25000, tiled(30000, 25000), { check: true });
  }
  steps.push([
    "Text in an OffscreenCanvas",
    async () => {
      current.offscreenText = compareOffscreenText();
    },
  ]);
  // last, since this is the most likely to run out of memory
  for (const edge of [4096, 5792, 8192]) {
    steps.push([
      `Canvas of ${size(edge, edge)}`,
      async () => {
        current.canvasLimits[`${edge}x${edge}`] = probeCanvas(edge, edge);
        await pause(200);
      },
    ]);
  }

  for (const [i, [name, step]] of steps.entries()) {
    current.running = name;
    $("status").textContent = `${i + 1} of ${steps.length}: ${name}`;
    progress.value = i / steps.length;
    persist();
    await nextFrame();
    try {
      await step();
    } catch (error) {
      console.error(error);
    }
    render();
    await pause(100);
  }

  current.running = null;
  current.finished = true;
  persist();
  document.removeEventListener("visibilitychange", onHide);
  progress.hidden = true;
  $("status").textContent = "Done";
  runButton.disabled = copyButton.disabled = false;
  runButton.textContent = "Run again";
  render();
};

runButton.addEventListener("click", () => void run());

copyButton.addEventListener("click", async () => {
  const report = getReport();
  try {
    await navigator.clipboard.writeText(report);
  } catch {
    const raw = $<HTMLTextAreaElement>("raw");
    raw.closest("details")!.open = true;
    raw.focus();
    raw.select();
    if (!document.execCommand("copy")) {
      copyButton.textContent = "Select and copy the text below";
      return;
    }
  }
  copyButton.textContent = "Copied";
});

// what's left of a run that didn't make it to the end
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
  if (saved) {
    results = saved as Results;
    $("status").textContent = results.finished
      ? "Results of the last run"
      : "The last run didn't finish";
    copyButton.disabled = false;
    render();
  }
} catch {}
