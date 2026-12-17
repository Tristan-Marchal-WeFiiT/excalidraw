import { Inflate } from "pako";

/**
 * Only for the PNG export test page on this branch: inflates in pieces where
 * there's no `DecompressionStream` (Safari before 16.4).
 */
export const inflateInPieces = async (
  blob: Blob,
  onData: (data: Uint8Array) => void,
) => {
  const size = 1024 ** 2;
  const inflate = new Inflate();
  inflate.onData = (chunk) => onData(chunk as Uint8Array);
  for (let offset = 0; offset < blob.size; offset += size) {
    const bytes = await blob.slice(offset, offset + size).arrayBuffer();
    inflate.push(new Uint8Array(bytes), offset + size >= blob.size);
    if (inflate.err) {
      throw new Error(inflate.msg || "Couldn't read the PNG back");
    }
  }
};
