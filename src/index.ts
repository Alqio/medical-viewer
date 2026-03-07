export type { ViewerPanel } from "./core/ViewerPanel";
export { Viewer } from "./core/Viewer";
export { CompositeViewer } from "./core/CompositeViewer";
export type { LayoutDirection, CompositeViewerOptions } from "./core/CompositeViewer";
export type { MeshData, MeshOptions, ViewerOptions } from "./types";

export { SliceViewer } from "./slice/SliceViewer";
export type { SliceViewerOptions, SliceChangeEvent } from "./slice/SliceViewer";

export { parseDicomFile, buildSeries, groupIntoSeries } from "./dicom/DicomParser";
export type { DicomImage, DicomSeries } from "./dicom/types";

export { Volume, volumeFromSeries } from "./volume/Volume";
export { extractSurface } from "./volume/marchingCubes";
export type { ExtractSurfaceOptions } from "./volume/marchingCubes";

export { segmentVolume } from "./segmentation/Segmenter";
export type { SegmenterOptions } from "./segmentation/Segmenter";
export { extractSliceContours } from "./segmentation/contours";
export type {
  TissuePreset,
  Structure,
  SegmentationResult,
} from "./segmentation/types";
export { DEFAULT_TISSUE_PRESETS } from "./segmentation/types";
