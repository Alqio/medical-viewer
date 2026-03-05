export interface TissuePreset {
  name: string;
  minHU: number;
  maxHU: number;
  color: [number, number, number]; // RGB 0-255
  /** Max number of separate components to keep. 1 = merge all into one structure. Default: 1 */
  maxComponents?: number;
}

export interface Structure {
  id: number;
  label: string;
  tissue: string;
  color: [number, number, number];
  voxelCount: number;
  visible: boolean;
}

export interface SegmentationResult {
  /** Label volume: same dimensions as source, each voxel is a structure id (0 = background) */
  labels: Uint16Array;
  structures: Structure[];
  dimX: number;
  dimY: number;
  dimZ: number;
}

export const DEFAULT_TISSUE_PRESETS: TissuePreset[] = [
  { name: "Lung", minHU: -1000, maxHU: -200, color: [70, 130, 230], maxComponents: 2 },
  { name: "Bone", minHU: 200, maxHU: 4000, color: [240, 240, 220], maxComponents: 10 },
];
