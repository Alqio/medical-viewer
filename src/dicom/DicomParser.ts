import dcmjs from "dcmjs";
import { Decoder as JpegLosslessDecoder } from "jpeg-lossless-decoder-js";
import type { DicomImage, DicomSeries } from "./types";

const { DicomMessage, DicomMetaDictionary } = dcmjs.data;

// JPEG Lossless transfer syntaxes
const JPEG_LOSSLESS_UIDS = [
  "1.2.840.10008.1.2.4.57", // JPEG Lossless, Non-Hierarchical
  "1.2.840.10008.1.2.4.70", // JPEG Lossless, Non-Hierarchical, First-Order Prediction
];

// JPEG Baseline/Extended transfer syntaxes
const JPEG_BASELINE_UIDS = [
  "1.2.840.10008.1.2.4.50", // JPEG Baseline (Process 1)
  "1.2.840.10008.1.2.4.51", // JPEG Extended (Process 2 & 4)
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

  const samplesPerPixel = getNumber(dataset, "SamplesPerPixel", 1);
  const expectedBytes = rows * columns * samplesPerPixel * (bitsAllocated / 8);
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

// --- Fallback manual DICOM parser for files dcmjs can't handle ---

interface ManualParseResult {
  transferSyntax: string;
  rows: number;
  columns: number;
  bitsAllocated: number;
  bitsStored: number;
  pixelRepresentation: number;
  samplesPerPixel: number;
  photometricInterpretation: string;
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
  modality: string;
  pixelDataFrames: ArrayBuffer[];
}

function readExplicitVRTag(view: DataView, offset: number): {
  group: number;
  element: number;
  vr: string;
  valueOffset: number;
  valueLength: number;
  nextOffset: number;
} | null {
  if (offset + 8 > view.byteLength) return null;

  const group = view.getUint16(offset, true);
  const element = view.getUint16(offset + 2, true);
  const vr = String.fromCharCode(view.getUint8(offset + 4), view.getUint8(offset + 5));

  // Check if VR is valid ASCII letters
  const isValidVR = /^[A-Z]{2}$/.test(vr);
  if (!isValidVR) return null;

  // Long-form VRs: OB, OD, OF, OL, OW, SQ, UC, UN, UR, UT
  const longVRs = ["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UN", "UR", "UT"];
  if (longVRs.includes(vr)) {
    if (offset + 12 > view.byteLength) return null;
    const valueLength = view.getUint32(offset + 8, true);
    return { group, element, vr, valueOffset: offset + 12, valueLength, nextOffset: offset + 12 + (valueLength === 0xFFFFFFFF ? 0 : valueLength) };
  }

  const valueLength = view.getUint16(offset + 6, true);
  return { group, element, vr, valueOffset: offset + 8, valueLength, nextOffset: offset + 8 + valueLength };
}

function readStringValue(view: DataView, offset: number, length: number): string {
  const bytes = new Uint8Array(view.buffer, view.byteOffset + offset, length);
  let str = "";
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) break;
    str += String.fromCharCode(bytes[i]);
  }
  return str.trim();
}

function manualParseDicom(arrayBuffer: ArrayBuffer): ManualParseResult {
  const view = new DataView(arrayBuffer);

  // Verify DICM magic at offset 128
  const magic = String.fromCharCode(
    view.getUint8(128), view.getUint8(129), view.getUint8(130), view.getUint8(131),
  );
  if (magic !== "DICM") {
    throw new Error("Not a valid DICOM file (no DICM magic)");
  }

  const result: ManualParseResult = {
    transferSyntax: "",
    rows: 0,
    columns: 0,
    bitsAllocated: 16,
    bitsStored: 16,
    pixelRepresentation: 0,
    samplesPerPixel: 1,
    photometricInterpretation: "MONOCHROME2",
    rescaleSlope: 1,
    rescaleIntercept: 0,
    windowCenter: 0,
    windowWidth: 0,
    sliceLocation: 0,
    instanceNumber: 0,
    patientName: "",
    patientId: "",
    studyInstanceUID: "",
    seriesInstanceUID: "",
    studyDescription: "",
    seriesDescription: "",
    modality: "",
    pixelDataFrames: [],
  };

  // Parse meta header (group 0002) to get length and transfer syntax
  let offset = 132;

  // First tag should be (0002,0000) FileMetaInformationGroupLength
  const firstTag = readExplicitVRTag(view, offset);
  if (!firstTag || firstTag.group !== 0x0002 || firstTag.element !== 0x0000) {
    throw new Error("Missing FileMetaInformationGroupLength");
  }

  offset = firstTag.nextOffset;

  // Parse meta header tags — scan until we leave group 0002
  // (don't trust FileMetaInformationGroupLength, it's often wrong)
  while (offset < view.byteLength) {
    const tag = readExplicitVRTag(view, offset);
    if (!tag || tag.group !== 0x0002) break;

    if (tag.element === 0x0010) {
      result.transferSyntax = readStringValue(view, tag.valueOffset, tag.valueLength);
    }
    offset = tag.nextOffset;
  }

  // Parse dataset tags
  while (offset < view.byteLength) {
    const tag = readExplicitVRTag(view, offset);
    if (!tag) break;

    const tagId = (tag.group << 16) | tag.element;

    switch (tagId) {
      case 0x00080060: // Modality
        result.modality = readStringValue(view, tag.valueOffset, tag.valueLength);
        break;
      case 0x00081030: // StudyDescription
        result.studyDescription = readStringValue(view, tag.valueOffset, tag.valueLength);
        break;
      case 0x0008103E: // SeriesDescription
        result.seriesDescription = readStringValue(view, tag.valueOffset, tag.valueLength);
        break;
      case 0x00100010: // PatientName
        result.patientName = readStringValue(view, tag.valueOffset, tag.valueLength);
        break;
      case 0x00100020: // PatientID
        result.patientId = readStringValue(view, tag.valueOffset, tag.valueLength);
        break;
      case 0x0020000D: // StudyInstanceUID
        result.studyInstanceUID = readStringValue(view, tag.valueOffset, tag.valueLength);
        break;
      case 0x0020000E: // SeriesInstanceUID
        result.seriesInstanceUID = readStringValue(view, tag.valueOffset, tag.valueLength);
        break;
      case 0x00200013: // InstanceNumber
        result.instanceNumber = parseInt(readStringValue(view, tag.valueOffset, tag.valueLength)) || 0;
        break;
      case 0x00201041: // SliceLocation
        result.sliceLocation = parseFloat(readStringValue(view, tag.valueOffset, tag.valueLength)) || 0;
        break;
      case 0x00280002: // SamplesPerPixel
        result.samplesPerPixel = view.getUint16(tag.valueOffset, true);
        break;
      case 0x00280004: // PhotometricInterpretation
        result.photometricInterpretation = readStringValue(view, tag.valueOffset, tag.valueLength);
        break;
      case 0x00280010: // Rows
        result.rows = view.getUint16(tag.valueOffset, true);
        break;
      case 0x00280011: // Columns
        result.columns = view.getUint16(tag.valueOffset, true);
        break;
      case 0x00280100: // BitsAllocated
        result.bitsAllocated = view.getUint16(tag.valueOffset, true);
        break;
      case 0x00280101: // BitsStored
        result.bitsStored = view.getUint16(tag.valueOffset, true);
        break;
      case 0x00280103: // PixelRepresentation
        result.pixelRepresentation = view.getUint16(tag.valueOffset, true);
        break;
      case 0x00281050: // WindowCenter
        result.windowCenter = parseFloat(readStringValue(view, tag.valueOffset, tag.valueLength)) || 0;
        break;
      case 0x00281051: // WindowWidth
        result.windowWidth = parseFloat(readStringValue(view, tag.valueOffset, tag.valueLength)) || 0;
        break;
      case 0x00281052: // RescaleIntercept
        result.rescaleIntercept = parseFloat(readStringValue(view, tag.valueOffset, tag.valueLength)) || 0;
        break;
      case 0x00281053: // RescaleSlope
        result.rescaleSlope = parseFloat(readStringValue(view, tag.valueOffset, tag.valueLength)) || 1;
        break;
      case 0x7FE00010: // PixelData
        if (tag.valueLength === 0xFFFFFFFF) {
          // Encapsulated pixel data — parse item sequence
          result.pixelDataFrames = parseEncapsulatedPixelData(view, tag.valueOffset);
        } else {
          result.pixelDataFrames = [arrayBuffer.slice(tag.valueOffset, tag.valueOffset + tag.valueLength)];
        }
        // PixelData is typically the last meaningful tag
        offset = view.byteLength; // stop parsing
        continue;
    }

    offset = tag.nextOffset;
    if (tag.valueLength === 0xFFFFFFFF) {
      // Undefined length — skip to next tag we can parse
      break;
    }
  }

  return result;
}

function parseEncapsulatedPixelData(view: DataView, offset: number): ArrayBuffer[] {
  const frames: ArrayBuffer[] = [];

  while (offset + 8 <= view.byteLength) {
    const itemTag = view.getUint16(offset, true);
    const itemElement = view.getUint16(offset + 2, true);
    const itemLength = view.getUint32(offset + 4, true);
    offset += 8;

    // Sequence delimiter (FFFE,E0DD)
    if (itemTag === 0xFFFE && itemElement === 0xE0DD) break;

    // Item tag (FFFE,E000)
    if (itemTag === 0xFFFE && itemElement === 0xE000) {
      if (itemLength > 0 && offset + itemLength <= view.byteLength) {
        // Skip the first empty item (Basic Offset Table)
        if (itemLength > 0) {
          const start = view.byteOffset + offset;
          frames.push((view.buffer as ArrayBuffer).slice(start, start + itemLength));
        }
        offset += itemLength;
      }
    }
  }

  // The first frame is often the Basic Offset Table (empty or offsets)
  // If first frame is small (< 100 bytes) and we have more frames, it's likely the BOT
  if (frames.length > 1 && frames[0].byteLength < 100) {
    frames.shift();
  }

  return frames;
}

/** Decode a JPEG frame using the browser's native decoder */
async function decodeJpegFrame(
  jpegData: ArrayBuffer,
  rows: number,
  columns: number,
  samplesPerPixel: number,
): Promise<Uint8Array> {
  const blob = new Blob([jpegData], { type: "image/jpeg" });
  const bitmap = await createImageBitmap(blob);

  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  const rgba = imageData.data;

  if (samplesPerPixel === 3) {
    // Extract RGB from RGBA
    const rgb = new Uint8Array(bitmap.width * bitmap.height * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      rgb[j] = rgba[i];
      rgb[j + 1] = rgba[i + 1];
      rgb[j + 2] = rgba[i + 2];
    }
    return rgb;
  }

  // Grayscale: take the red channel
  const gray = new Uint8Array(bitmap.width * bitmap.height);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) {
    gray[j] = rgba[i];
  }
  return gray;
}

// --- Main parse function (now async for JPEG Baseline support) ---

export async function parseDicomFile(arrayBuffer: ArrayBuffer): Promise<DicomImage> {
  // First try dcmjs
  let dataset: Record<string, unknown> | null = null;
  let transferSyntax = "";

  try {
    const dicomDict = DicomMessage.readFile(arrayBuffer);
    transferSyntax = getTransferSyntax(dicomDict);
    const ds = DicomMetaDictionary.naturalizeDataset(dicomDict.dict);

    // Check if dcmjs actually extracted meaningful data
    if (ds.Rows !== undefined && ds.Columns !== undefined) {
      dataset = ds;
    }
  } catch {
    // dcmjs failed — will use manual parser
  }

  // dcmjs succeeded and it's not JPEG Baseline — use the old path
  if (dataset && !JPEG_BASELINE_UIDS.includes(transferSyntax)) {
    return parseDicomFileFromDataset(dataset, transferSyntax);
  }

  // Fallback: manual parser
  const manual = manualParseDicom(arrayBuffer);
  transferSyntax = manual.transferSyntax;

  const isJpegBaseline = JPEG_BASELINE_UIDS.includes(transferSyntax);
  const isJpegLossless = JPEG_LOSSLESS_UIDS.includes(transferSyntax);

  let pixels: Int16Array | Uint16Array | Uint8Array;

  if (isJpegBaseline && manual.pixelDataFrames.length > 0) {
    pixels = await decodeJpegFrame(
      manual.pixelDataFrames[0],
      manual.rows,
      manual.columns,
      manual.samplesPerPixel,
    );
  } else if (isJpegLossless && manual.pixelDataFrames.length > 0) {
    const decoder = new JpegLosslessDecoder();
    const decoded = decoder.decode(manual.pixelDataFrames[0]);
    pixels = asTypedPixels(decoded.buffer as ArrayBuffer, manual.bitsAllocated, manual.pixelRepresentation);
  } else if (manual.pixelDataFrames.length > 0) {
    pixels = asTypedPixels(manual.pixelDataFrames[0], manual.bitsAllocated, manual.pixelRepresentation);
  } else {
    throw new Error("No pixel data found in DICOM file");
  }

  // Compute window if missing
  let { windowCenter, windowWidth } = manual;
  if (windowWidth === 0) {
    if (manual.samplesPerPixel === 3) {
      // RGB: default window for 8-bit
      windowCenter = 128;
      windowWidth = 256;
    } else {
      let min = Infinity;
      let max = -Infinity;
      for (let i = 0; i < pixels.length; i++) {
        const v = pixels[i] * manual.rescaleSlope + manual.rescaleIntercept;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      windowCenter = (min + max) / 2;
      windowWidth = max - min || 1;
    }
  }

  return {
    pixels,
    rows: manual.rows,
    columns: manual.columns,
    bitsAllocated: manual.bitsAllocated,
    bitsStored: manual.bitsStored,
    pixelRepresentation: manual.pixelRepresentation,
    rescaleSlope: manual.rescaleSlope,
    rescaleIntercept: manual.rescaleIntercept,
    windowCenter,
    windowWidth,
    sliceLocation: manual.sliceLocation,
    instanceNumber: manual.instanceNumber,
    patientName: manual.patientName,
    patientId: manual.patientId,
    studyInstanceUID: manual.studyInstanceUID,
    seriesInstanceUID: manual.seriesInstanceUID,
    studyDescription: manual.studyDescription,
    seriesDescription: manual.seriesDescription,
    modality: manual.modality,
    photometricInterpretation: manual.photometricInterpretation,
    samplesPerPixel: manual.samplesPerPixel,
  };
}

function parseDicomFileFromDataset(
  dataset: Record<string, unknown>,
  transferSyntax: string,
): DicomImage {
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
    patientId: getString(dataset, "PatientID", ""),
    studyInstanceUID: getString(dataset, "StudyInstanceUID", ""),
    seriesInstanceUID: getString(dataset, "SeriesInstanceUID", ""),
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

/** Heuristic key for grouping when UIDs are missing or unreliable */
function heuristicKey(img: DicomImage): string {
  const patient = img.patientId || img.patientName || "unknown";
  return `${patient}|${img.modality}|${img.rows}x${img.columns}|${img.samplesPerPixel}ch`;
}

function buildSeriesLabel(first: DicomImage, count: number): string {
  const parts: string[] = [];
  if (first.patientId) parts.push(first.patientId);
  else if (first.patientName) parts.push(first.patientName);
  if (first.modality) parts.push(first.modality);
  if (first.seriesDescription) parts.push(first.seriesDescription);
  else if (first.studyDescription) parts.push(first.studyDescription);
  parts.push(`${first.columns}×${first.rows}`);
  parts.push(`${count} slices`);
  return parts.join(" · ");
}

function sortImages(images: DicomImage[]): DicomImage[] {
  return [...images].sort((a, b) => {
    if (a.instanceNumber !== b.instanceNumber) {
      return a.instanceNumber - b.instanceNumber;
    }
    return a.sliceLocation - b.sliceLocation;
  });
}

/**
 * Build a single series from images (legacy API — assumes all images belong together).
 */
export function buildSeries(images: DicomImage[]): DicomSeries {
  const sorted = sortImages(images);
  const first = sorted[0];
  const key = first ? (first.seriesInstanceUID || heuristicKey(first)) : "";
  return {
    images: sorted,
    seriesKey: key,
    modality: first?.modality ?? "",
    patientName: first?.patientName ?? "",
    patientId: first?.patientId ?? "",
    studyInstanceUID: first?.studyInstanceUID ?? "",
    seriesInstanceUID: first?.seriesInstanceUID ?? "",
    studyDescription: first?.studyDescription ?? "",
    seriesDescription: first?.seriesDescription ?? "",
    label: first ? buildSeriesLabel(first, sorted.length) : "Empty",
  };
}

function groupBy(images: DicomImage[], keyFn: (img: DicomImage) => string): Map<string, DicomImage[]> {
  const groups = new Map<string, DicomImage[]>();
  for (const img of images) {
    const key = keyFn(img);
    let group = groups.get(key);
    if (!group) {
      group = [];
      groups.set(key, group);
    }
    group.push(img);
  }
  return groups;
}

function buildSeriesList(groups: Map<string, DicomImage[]>): DicomSeries[] {
  const seriesList: DicomSeries[] = [];
  for (const [key, groupImages] of groups) {
    const sorted = sortImages(groupImages);
    const first = sorted[0];
    seriesList.push({
      images: sorted,
      seriesKey: key,
      modality: first.modality,
      patientName: first.patientName,
      patientId: first.patientId,
      studyInstanceUID: first.studyInstanceUID,
      seriesInstanceUID: first.seriesInstanceUID,
      studyDescription: first.studyDescription,
      seriesDescription: first.seriesDescription,
      label: buildSeriesLabel(first, sorted.length),
    });
  }
  seriesList.sort((a, b) => b.images.length - a.images.length);
  return seriesList;
}

/**
 * Group images into multiple series.
 *
 * Strategy:
 * 1. Try grouping by SeriesInstanceUID
 * 2. If UIDs are unreliable (>50% of groups are singletons), fall back to
 *    heuristic grouping by patient + modality + dimensions
 *
 * Returns series sorted by slice count (largest first).
 */
export function groupIntoSeries(images: DicomImage[]): DicomSeries[] {
  // First pass: group by SeriesInstanceUID
  const hasUIDs = images.filter((img) => img.seriesInstanceUID);

  if (hasUIDs.length > 0) {
    const uidGroups = groupBy(images, (img) =>
      img.seriesInstanceUID || `no-uid:${heuristicKey(img)}`,
    );

    // Check if UIDs are reliable (not all singletons)
    const singletons = [...uidGroups.values()].filter((g) => g.length === 1).length;
    const singletonRatio = singletons / uidGroups.size;

    if (singletonRatio <= 0.5) {
      // UIDs are reliable — use them
      return buildSeriesList(uidGroups);
    }
  }

  // Fallback: heuristic grouping
  const heuristicGroups = groupBy(images, heuristicKey);
  return buildSeriesList(heuristicGroups);
}
