import type { SegmentationResult } from "./types";

export interface ContourPixel {
  x: number;
  y: number;
  structureId: number;
}

/**
 * Extract contour pixels for a single slice from the label volume.
 * A pixel is a contour pixel if it has a label and at least one
 * 4-connected neighbor has a different label (or is at the edge).
 */
export function extractSliceContours(
  seg: SegmentationResult,
  sliceIndex: number,
): ContourPixel[] {
  const { labels, dimX, dimY, dimZ } = seg;
  if (sliceIndex < 0 || sliceIndex >= dimZ) return [];

  const offset = sliceIndex * dimY * dimX;
  const contours: ContourPixel[] = [];

  for (let y = 0; y < dimY; y++) {
    for (let x = 0; x < dimX; x++) {
      const idx = offset + y * dimX + x;
      const label = labels[idx];
      if (label === 0) continue;

      // Check 4-connected neighbors
      const isEdge =
        x === 0 || x === dimX - 1 || y === 0 || y === dimY - 1 ||
        labels[idx - 1] !== label ||
        labels[idx + 1] !== label ||
        labels[idx - dimX] !== label ||
        labels[idx + dimX] !== label;

      if (isEdge) {
        contours.push({ x, y, structureId: label });
      }
    }
  }

  return contours;
}
