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
  studyDescription: string;
  seriesDescription: string;
  modality: string; // CT, MR, etc.
  photometricInterpretation: string;
  samplesPerPixel: number;
}

export interface DicomSeries {
  images: DicomImage[];
  modality: string;
  patientName: string;
  studyDescription: string;
  seriesDescription: string;
}
