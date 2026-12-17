import { FONT_FAMILY, ROUNDNESS } from "@excalidraw/common";
import {
  newArrowElement,
  newElement,
  newFrameElement,
  newFreeDrawElement,
  newImageElement,
  newTextElement,
} from "@excalidraw/element";
import { pointFrom } from "@excalidraw/math";

import type {
  FileId,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";
import type { LocalPoint, Radians } from "@excalidraw/math";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";

// How the exporter cuts a drawing up (see `scene/tiledPng.ts`).
const TILE_SIZE = 4064;
const getBandHeight = (width: number, height: number) =>
  Math.min(height, TILE_SIZE, Math.floor(1024 ** 2 / width));

export const CROP = { width: 420, height: 260 };

export type Crop = { x: number; y: number; seamX: number; seamY: number };

/** Areas where a vertical and a horizontal tile join cross. */
export const getCrops = (width: number, height: number): Crop[] => {
  const band = getBandHeight(width, height);
  const seamsX = [TILE_SIZE, TILE_SIZE * 3].filter((x) => x < width - 300);
  return [0.3, 0.75].map((at, i) => {
    const seamX = seamsX[i % seamsX.length];
    const seamY = Math.round((height * at) / band) * band;
    return {
      x: seamX - CROP.width / 2,
      y: seamY - CROP.height / 2,
      seamX: CROP.width / 2,
      seamY: CROP.height / 2,
    };
  });
};

const PHOTO = "photo" as FileId;
const SVG = "svg" as FileId;

const createFiles = (): BinaryFiles => {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 420;
  const context = canvas.getContext("2d")!;
  const gradient = context.createLinearGradient(0, 0, 640, 420);
  gradient.addColorStop(0, "#f9b233");
  gradient.addColorStop(0.5, "#3a86c8");
  gradient.addColorStop(1, "#3c1a5b");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 640, 420);
  for (let i = 0; i < 60; i++) {
    context.fillStyle = `hsl(${i * 31} 70% ${35 + (i % 5) * 9}%)`;
    context.beginPath();
    context.arc((i * 97) % 640, (i * 61) % 420, 8 + (i % 7) * 5, 0, 7);
    context.fill();
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400"><rect x="20" y="20" width="560" height="360" rx="30" fill="#ffe8a3" stroke="#222" stroke-width="12"/><circle cx="200" cy="200" r="110" fill="#2b6cb0"/><path d="M60 340L540 60M60 60l480 280" stroke="#c53030" stroke-width="18"/></svg>`;
  return Object.fromEntries(
    [
      [PHOTO, "image/jpeg", canvas.toDataURL("image/jpeg", 0.9)],
      [SVG, "image/svg+xml", `data:image/svg+xml;base64,${btoa(svg)}`],
    ].map(([id, mimeType, dataURL]) => [
      id,
      { id, mimeType, dataURL, created: 1 },
    ]),
  ) as BinaryFiles;
};

export const files = createFiles();

const image = (
  fileId: FileId,
  x: number,
  y: number,
  width: number,
  height: number,
) => ({
  ...newImageElement({
    type: "image",
    fileId,
    status: "saved",
    scale: [1, 1],
    x,
    y,
  }),
  width,
  height,
});

export const createScene = (width: number, height: number) => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const colors = ["#a5d8ff", "#ffc9c9", "#b2f2bb", "#ffec99", "#d0bfff"];
  const style = { strokeColor: "#1e1e1e", strokeWidth: 2, roughness: 1 };
  const elements: NonDeletedExcalidrawElement[] = [];

  for (let i = 0; i < 260; i++) {
    const x = random() * (width - 700);
    const y = random() * (height - 500);
    elements.push(
      newElement({
        type: (["rectangle", "ellipse", "diamond"] as const)[i % 3],
        x,
        y,
        width: 120 + random() * 500,
        height: 80 + random() * 350,
        backgroundColor: colors[i % colors.length],
        fillStyle: i % 4 ? "hachure" : "solid",
        roundness: i % 2 ? { type: ROUNDNESS.ADAPTIVE_RADIUS } : null,
        ...style,
      }),
    );
    if (i % 2) {
      elements.push(
        newTextElement({
          text: `Label ${i}`,
          x: x + 20,
          y: y + 20,
          fontSize: 20 + (i % 4) * 8,
          fontFamily: i % 4 === 1 ? FONT_FAMILY.Excalifont : FONT_FAMILY.Nunito,
          strokeColor: "#2f9e44",
        }),
      );
    }
  }

  for (const { x, y } of getCrops(width, height)) {
    elements.push(
      // covers the joins completely, so a missing line can't go unnoticed
      image(PHOTO, x + 20, y + 20, 380, 220),
      image(SVG, x + 230, y + 70, 170, 150),
      newElement({
        type: "ellipse",
        x: x + 60,
        y: y + 50,
        width: 300,
        height: 170,
        backgroundColor: "#ffd8a8",
        fillStyle: "hachure",
        ...style,
        strokeWidth: 4,
      }),
      newTextElement({
        text: "Across the joins 😀 123",
        x: x + 70,
        y: y + 112,
        fontSize: 28,
        fontFamily: FONT_FAMILY.Excalifont,
      }),
      newTextElement({
        text: "مرحبا بالعالم",
        x: x + 130,
        y: y + 160,
        fontSize: 28,
        fontFamily: FONT_FAMILY.Nunito,
      }),
      newTextElement({
        text: "Rotated",
        x: x + 170,
        y: y + 70,
        fontSize: 30,
        angle: 0.7 as Radians,
        fontFamily: FONT_FAMILY.Nunito,
        strokeColor: "#e03131",
      }),
      newArrowElement({
        type: "arrow",
        x: x + 30,
        y: y + 30,
        width: 360,
        height: 200,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(360, 200)],
        endArrowhead: "arrow",
        ...style,
        strokeWidth: 4,
      }),
      newFreeDrawElement({
        type: "freedraw",
        x: x + 150,
        y: y + 200,
        points: Array.from({ length: 60 }, (_, i) =>
          pointFrom<LocalPoint>(i * 2.5, Math.sin(i / 4) * 18),
        ),
        simulatePressure: true,
        strokeColor: "#1971c2",
        strokeWidth: 3,
      }),
    );
  }

  // larger than a tile, the case Safari needs special handling for in dark mode
  elements.unshift(image(SVG, 100, 100, width - 400, height - 400));
  elements.push(
    newFrameElement({
      x: width * 0.1,
      y: height * 0.5,
      width: width * 0.3,
      height: height * 0.2,
      name: "Frame",
    }),
    // the last pixels of the drawing
    newElement({
      type: "rectangle",
      x: width - 60,
      y: height - 60,
      width: 60,
      height: 60,
      strokeColor: "transparent",
      backgroundColor: "#ff0000",
      fillStyle: "solid",
      roughness: 0,
    }),
  );
  return elements.map((element, i) => ({
    ...element,
    id: `e${i}`,
    seed: i + 1,
  })) as NonDeletedExcalidrawElement[];
};
