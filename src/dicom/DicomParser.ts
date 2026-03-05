import dcmjs from "dcmjs";
import { Decoder as JpegLosslessDecoder } from "jpeg-lossless-decoder-js";
import type { DicomImage, DicomSeries } from "./types";

const { DicomMessage, DicomMetaDictionary } = dcmjs.data;

// JPEG Lossless transfer syntaxes
const JPEG_LOSSLESS_UIDS = [
  "1.2.840.10008.1.2.4.57", // JPEG Lossless, Non-Hierarchical
  "1.2.840.10008.1.2.4.70", // JPEG Lossless, Non-Hierarchical, First-Order Prediction
];

function getTag(dataset: Record<string, unknown>, keyword: string): unknown {
  return dataset[keyword];
}

function getNumber(
  dataset: Record<string, unknown>,
  keyword: string,
  fallback: number,
): number {
  const val = getTag(dataset, keyword);
  if (val === undefined || val === null) return fallback;
  if (Array.isArray(val)) return Number(val[0]) || fallback;
  return Number(val) || fallback;
}

function getString(
  dataset: Record<string, unknown>,
  keyword: string,
  fallback: string,
): string {
  const val = getTag(dataset, keyword);
  if (val === undefined || val === null) return fallback;
  if (Array.isArray(val)) return String(val[0]);
  return String(val);
}

function getTransferSyntax(
  dicomDict: Record<string, unknown>,
): string {
  const meta = dicomDict.meta as Record<string, unknown> | undefined;
  if (!meta) return "";
  const naturalMeta = DicomMetaDictionary.naturalizeDataset(meta);
  return getString(naturalMeta, "TransferSyntaxUID", "");
}

function extractPixelData(
  dataset: Record<string, unknown>,
  transferSyntax: string,
  bitsAllocated: number,
  pixelRepresentation: number,
  rows: number,
  columns: number,
): Int16Array | Uint16Array | Uint8Array {
  const pixelDataRaw = dataset["PixelData"];
  if (!pixelDataRaw) {
    throw new Error("No PixelData found in DICOM file");
  }

  const isJpegLossless = JPEG_LOSSLESS_UIDS.includes(transferSyntax);

  // For encapsulated (compressed) data, dcmjs returns an array of frame buffers
  if (Array.isArray(pixelDataRaw) && isJpegLossless) {
    const compressedFrame = pixelDataRaw[0] as ArrayBuffer;
    const decoder = new JpegLosslessDecoder();
    const decoded = decoder.decode(compressedFrame);
    // decoder.decode returns a Uint16Array for 16-bit, typed view over decoded data
    return asTypedPixels(decoded.buffer as ArrayBuffer, bitsAllocated, pixelRepresentation);
  }

  // Uncompressed data
  let buffer: ArrayBuffer;
  if (Array.isArray(pixelDataRaw)) {
    buffer = pixelDataRaw[0] as ArrayBuffer;
  } else {
    buffer = pixelDataRaw as ArrayBuffer;
  }

  const expectedBytes = rows * columns * (bitsAllocated / 8);
  if (buffer.byteLength < expectedBytes) {
    throw new Error(
      `PixelData too small: got ${buffer.byteLength} bytes, expected ${expectedBytes}. ` +
        `Transfer syntax ${transferSyntax} may require a decoder that is not yet supported.`,
    );
  }

  return asTypedPixels(buffer, bitsAllocated, pixelRepresentation);
}

function asTypedPixels(
  buffer: ArrayBuffer,
  bitsAllocated: number,
  pixelRepresentation: number,
): Int16Array | Uint16Array | Uint8Array {
  if (bitsAllocated === 8) {
    return new Uint8Array(buffer);
  }
  if (pixelRepresentation === 1) {
    return new Int16Array(buffer);
  }
  return new Uint16Array(buffer);
}

export function parseDicomFile(arrayBuffer: ArrayBuffer): DicomImage {
  const dicomDict = DicomMessage.readFile(arrayBuffer);
  const transferSyntax = getTransferSyntax(dicomDict);
  const dataset = DicomMetaDictionary.naturalizeDataset(dicomDict.dict);

  const bitsAllocated = getNumber(dataset, "BitsAllocated", 16);
  const pixelRepresentation = getNumber(dataset, "PixelRepresentation", 0);
  const rows = getNumber(dataset, "Rows", 0);
  const columns = getNumber(dataset, "Columns", 0);

  const pixels = extractPixelData(
    dataset,
    transferSyntax,
    bitsAllocated,
    pixelRepresentation,
    rows,
    columns,
  );

  // Window center/width can be arrays (multiple windows) - take first
  let windowCenter = getNumber(dataset, "WindowCenter", 0);
  let windowWidth = getNumber(dataset, "WindowWidth", 0);

  // If no window values, compute from pixel range
  if (windowWidth === 0) {
    let min = Infinity;
    let max = -Infinity;
    const slope = getNumber(dataset, "RescaleSlope", 1);
    const intercept = getNumber(dataset, "RescaleIntercept", 0);
    for (let i = 0; i < pixels.length; i++) {
      const v = pixels[i] * slope + intercept;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    windowCenter = (min + max) / 2;
    windowWidth = max - min || 1;
  }

  return {
    pixels,
    rows,
    columns,
    bitsAllocated,
    bitsStored: getNumber(dataset, "BitsStored", bitsAllocated),
    pixelRepresentation,
    rescaleSlope: getNumber(dataset, "RescaleSlope", 1),
    rescaleIntercept: getNumber(dataset, "RescaleIntercept", 0),
    windowCenter,
    windowWidth,
    sliceLocation: getNumber(dataset, "SliceLocation", 0),
    instanceNumber: getNumber(dataset, "InstanceNumber", 0),
    patientName: getString(dataset, "PatientName", ""),
    studyDescription: getString(dataset, "StudyDescription", ""),
    seriesDescription: getString(dataset, "SeriesDescription", ""),
    modality: getString(dataset, "Modality", ""),
    photometricInterpretation: getString(
      dataset,
      "PhotometricInterpretation",
      "MONOCHROME2",
    ),
    samplesPerPixel: getNumber(dataset, "SamplesPerPixel", 1),
  };
}

export function buildSeries(images: DicomImage[]): DicomSeries {
  // Sort by instance number, then by slice location as fallback
  const sorted = [...images].sort((a, b) => {
    if (a.instanceNumber !== b.instanceNumber) {
      return a.instanceNumber - b.instanceNumber;
    }
    return a.sliceLocation - b.sliceLocation;
  });

  const first = sorted[0];
  return {
    images: sorted,
    modality: first?.modality ?? "",
    patientName: first?.patientName ?? "",
    studyDescription: first?.studyDescription ?? "",
    seriesDescription: first?.seriesDescription ?? "",
  };
}
