import { inflateInPieces } from "@excalidraw/excalidraw/scene/pngTestInflate";

import { CROP } from "./scene";

import type { Crop } from "./scene";

export const readSize = async (blob: Blob) => {
  const view = new DataView(await blob.slice(16, 26).arrayBuffer());
  return {
    width: view.getUint32(0),
    height: view.getUint32(4),
    channels: view.getUint8(9) === 2 ? 3 : 4,
  };
};

/**
 * Inflates a tiled PNG row by row, without ever holding all of it: checks
 * that every row is there, and picks out the crops.
 */
export const readTiledPng = async (blob: Blob, crops: Crop[]) => {
  const { width, height, channels } = await readSize(blob);
  const idat: Blob[] = [];
  let ended = false;
  for (let offset = 8; offset < blob.size; ) {
    const head = new DataView(
      await blob.slice(offset, offset + 8).arrayBuffer(),
    );
    const length = head.getUint32(0);
    const name = String.fromCharCode(
      ...[4, 5, 6, 7].map((i) => head.getUint8(i)),
    );
    if (name === "IDAT") {
      idat.push(blob.slice(offset + 8, offset + 8 + length));
    }
    ended = name === "IEND";
    offset += length + 12;
  }

  const stride = 1 + width * channels;
  const images = crops.map(() => new ImageData(CROP.width, CROP.height));
  let position = 0;
  let filtersOk = true;
  const row = new Uint8Array(stride);
  const onData = (value: Uint8Array) => {
    for (let read = 0; read < value.length; ) {
      const column = position % stride;
      const size = Math.min(stride - column, value.length - read);
      const y = Math.floor(position / stride);
      const wanted = crops.some((c) => y >= c.y && y < c.y + CROP.height);
      if (wanted) {
        row.set(value.subarray(read, read + size), column);
      }
      if (column === 0 && value[read] !== 0) {
        filtersOk = false;
      }
      position += size;
      read += size;
      if (wanted && column + size === stride) {
        crops.forEach((crop, i) => {
          if (y < crop.y || y >= crop.y + CROP.height) {
            return;
          }
          const { data } = images[i];
          for (let x = 0; x < CROP.width; x++) {
            const from = 1 + (crop.x + x) * channels;
            const to = ((y - crop.y) * CROP.width + x) * 4;
            data[to] = row[from];
            data[to + 1] = row[from + 1];
            data[to + 2] = row[from + 2];
            data[to + 3] = channels === 4 ? row[from + 3] : 255;
          }
        });
      }
    }
  };
  const data = new Blob(idat);
  if (typeof DecompressionStream === "undefined") {
    await inflateInPieces(data, onData);
  } else {
    const reader = data
      .stream()
      .pipeThrough(new DecompressionStream("deflate"))
      .getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      onData(value);
    }
  }
  return {
    complete: ended && filtersOk && position === stride * height,
    rows: position / stride,
    images,
  };
};

/** Compares a crop of the tiled PNG with the same area drawn in one go. */
export const compare = (a: ImageData, b: ImageData, crop: Crop) => {
  const { width, height } = a;
  const diff = new ImageData(width, height);
  const columns = new Float64Array(width);
  const rows = new Float64Array(height);
  let visible = 0;
  let max = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let value = Math.abs(a.data[i + 3] - b.data[i + 3]);
      for (let c = 0; c < 3; c++) {
        value = Math.max(
          value,
          Math.abs(
            a.data[i + c] * a.data[i + 3] - b.data[i + c] * b.data[i + 3],
          ) / 255,
        );
      }
      max = Math.max(max, value);
      if (value > 40) {
        visible++;
        columns[x]++;
        rows[y]++;
      }
      const shade = 255 - Math.min(255, value * 3);
      diff.data.set([255, shade, shade, 255], i);
    }
  }
  // a join is the last line of one tile and the first line of the next
  const share = (line: number, other: number) => line / other;
  const seamX = Math.max(
    share(columns[crop.seamX - 1], height),
    share(columns[crop.seamX], height),
  );
  const seamY = Math.max(
    share(rows[crop.seamY - 1], width),
    share(rows[crop.seamY], width),
  );
  const average = visible / (width * height);
  return {
    diff,
    visiblePercent: +(average * 100).toFixed(2),
    max: Math.round(max),
    seamPercent: +(Math.max(seamX, seamY) * 100).toFixed(1),
    // a visible line differs along much of the join, unlike edges crossing it
    seam: Math.max(seamX, seamY) > 0.15 + average * 2,
  };
};
