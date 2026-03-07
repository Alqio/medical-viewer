export interface DicomImage {
  pixels: Int16Array | Uint16Array | Uint8Array;
  rows: number;
  columns: number;
  bitsAllocated: number;
  bitsStored: number;
  pixelRepresentation: number; // 0 = unsigned, 1 = signed
  rescaleSlope: number;
  rescaleIntercept: number;
  windowCenter: number;
  windowWidth: number;
  sliceLocation: number;
  instanceNumber: number;
  patientName: string;
  patientId: string;
  studyInstanceUID: string;
  seriesInstanceUID: string;
  studyDescription: string;
  seriesDescription: string;
  modality: string; // CT, MR, etc.
  photometricInterpretation: string;
  samplesPerPixel: number;
}

export interface DicomSeries {
  images: DicomImage[];
  seriesKey: string;
  modality: string;
  patientName: string;
  patientId: string;
  studyInstanceUID: string;
  seriesInstanceUID: string;
  studyDescription: string;
  seriesDescription: string;
  /** Human-readable label for series picker UI */
  label: string;
}
