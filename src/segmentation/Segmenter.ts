import type { Volume } from "../volume/Volume";
import type {
  TissuePreset,
  Structure,
  SegmentationResult,
} from "./types";
import { DEFAULT_TISSUE_PRESETS } from "./types";

export interface SegmenterOptions {
  presets?: TissuePreset[];
  /** Minimum voxel count for a structure to be kept */
  minVoxels?: number;
}

/**
 * Segment a CT volume by HU threshold ranges, then label connected components.
 */
export function segmentVolume(
  volume: Volume,
  options: SegmenterOptions = {},
): SegmentationResult {
  const presets = options.presets ?? DEFAULT_TISSUE_PRESETS;
  const minVoxels = options.minVoxels ?? 500;
  const { dimX, dimY, dimZ, data } = volume;
  const totalVoxels = dimX * dimY * dimZ;

  // Step 1: classify each voxel by tissue type (1-indexed, 0 = background)
  const tissueMap = new Uint8Array(totalVoxels);
  for (let i = 0; i < totalVoxels; i++) {
    const hu = data[i];
    for (let p = 0; p < presets.length; p++) {
      if (hu >= presets[p].minHU && hu < presets[p].maxHU) {
        tissueMap[i] = p + 1;
        break;
      }
    }
  }

  // Step 2: connected component labeling per tissue type
  const labels = new Uint16Array(totalVoxels);
  let nextLabel = 1;
  const structures: Structure[] = [];

  for (let p = 0; p < presets.length; p++) {
    const tissueId = p + 1;
    const componentLabels = connectedComponents3D(
      tissueMap,
      tissueId,
      dimX,
      dimY,
      dimZ,
    );

    // Count voxels per component
    const counts = new Map<number, number>();
    for (let i = 0; i < totalVoxels; i++) {
      const cl = componentLabels[i];
      if (cl > 0) {
        counts.set(cl, (counts.get(cl) ?? 0) + 1);
      }
    }

    // Sort components by size (largest first), filter by minVoxels
    const sortedComponents = [...counts.entries()]
      .filter(([, count]) => count >= minVoxels)
      .sort((a, b) => b[1] - a[1]);

    const maxComp = presets[p].maxComponents ?? 1;

    if (maxComp === 1 && sortedComponents.length > 0) {
      // Merge all components into one structure
      const globalLabel = nextLabel++;
      let totalVoxelCount = 0;

      for (const [componentId, voxelCount] of sortedComponents) {
        totalVoxelCount += voxelCount;
        for (let i = 0; i < totalVoxels; i++) {
          if (componentLabels[i] === componentId) {
            labels[i] = globalLabel;
          }
        }
      }

      structures.push({
        id: globalLabel,
        label: presets[p].name,
        tissue: presets[p].name,
        color: presets[p].color,
        voxelCount: totalVoxelCount,
        visible: true,
      });
    } else {
      // Keep up to maxComp separate components, merge the rest into the largest
      const kept = sortedComponents.slice(0, maxComp);
      const merged = sortedComponents.slice(maxComp);

      for (let ci = 0; ci < kept.length; ci++) {
        const [componentId, voxelCount] = kept[ci];
        const globalLabel = nextLabel++;

        for (let i = 0; i < totalVoxels; i++) {
          if (componentLabels[i] === componentId) {
            labels[i] = globalLabel;
          }
        }

        // Merge overflow components into the first (largest) structure
        let extraVoxels = 0;
        if (ci === 0) {
          for (const [mergedId, mergedCount] of merged) {
            extraVoxels += mergedCount;
            for (let i = 0; i < totalVoxels; i++) {
              if (componentLabels[i] === mergedId) {
                labels[i] = globalLabel;
              }
            }
          }
        }

        const suffix = kept.length > 1 ? ` #${ci + 1}` : "";
        structures.push({
          id: globalLabel,
          label: `${presets[p].name}${suffix}`,
          tissue: presets[p].name,
          color: presets[p].color,
          voxelCount: voxelCount + extraVoxels,
          visible: true,
        });
      }
    }
  }

  return { labels, structures, dimX, dimY, dimZ };
}

/**
 * 3D connected component labeling using flood fill.
 * Only considers voxels matching `targetTissue` in the tissue map.
 * Returns a label array where each connected region has a unique positive integer.
 */
function connectedComponents3D(
  tissueMap: Uint8Array,
  targetTissue: number,
  dimX: number,
  dimY: number,
  dimZ: number,
): Uint32Array {
  const total = dimX * dimY * dimZ;
  const result = new Uint32Array(total);
  let label = 0;

  // 6-connectivity offsets
  const offsets = [-1, 1, -dimX, dimX, -(dimX * dimY), dimX * dimY];

  const stack: number[] = [];

  for (let i = 0; i < total; i++) {
    if (tissueMap[i] !== targetTissue || result[i] !== 0) continue;

    label++;
    stack.push(i);
    result[i] = label;

    while (stack.length > 0) {
      const idx = stack.pop()!;
      const x = idx % dimX;
      const y = Math.floor(idx / dimX) % dimY;
      const z = Math.floor(idx / (dimX * dimY));

      for (let d = 0; d < 6; d++) {
        const ni = idx + offsets[d];

        // Bounds check
        if (d === 0 && x === 0) continue;
        if (d === 1 && x === dimX - 1) continue;
        if (d === 2 && y === 0) continue;
        if (d === 3 && y === dimY - 1) continue;
        if (d === 4 && z === 0) continue;
        if (d === 5 && z === dimZ - 1) continue;

        if (tissueMap[ni] === targetTissue && result[ni] === 0) {
          result[ni] = label;
          stack.push(ni);
        }
      }
    }
  }

  return result;
}
