import {
  Viewer,
  SliceViewer,
  parseDicomFile,
  buildSeries,
  volumeFromSeries,
  extractSurface,
} from "../src/index";
import type { DicomImage, DicomSeries, Volume } from "../src/index";

// --- UI Elements ---
const fileInput = document.getElementById("file-input") as HTMLInputElement;
const presetSelect = document.getElementById("preset") as HTMLSelectElement;
const thresholdSlider = document.getElementById("threshold") as HTMLInputElement;
const thresholdVal = document.getElementById("threshold-val")!;
const stepSelect = document.getElementById("step") as HTMLSelectElement;
const extractBtn = document.getElementById("btn-extract") as HTMLButtonElement;
const status = document.getElementById("status")!;

// --- Viewers ---
const sliceViewer = new SliceViewer({
  container: document.getElementById("slice-panel")!,
});

const meshViewer = new Viewer({
  container: document.getElementById("mesh-panel")!,
  background: 0x1a1a2e,
  antialias: true,
});

// --- State ---
let currentSeries: DicomSeries | null = null;
let currentVolume: Volume | null = null;
let currentMeshId: string | null = null;

// --- Preset thresholds ---
const PRESETS: Record<string, number> = {
  bone: 300,
  soft: 40,
  skin: -200,
  lung: -500,
};

presetSelect.addEventListener("change", () => {
  const val = PRESETS[presetSelect.value];
  if (val !== undefined) {
    thresholdSlider.value = String(val);
    thresholdVal.textContent = String(val);
  }
});

thresholdSlider.addEventListener("input", () => {
  thresholdVal.textContent = thresholdSlider.value;
});

// --- File loading ---
fileInput.addEventListener("change", async () => {
  const files = Array.from(fileInput.files ?? []);
  if (files.length === 0) return;
  await loadFiles(files);
});

async function loadFiles(files: File[]): Promise<void> {
  status.textContent = `Parsing 0/${files.length}...`;
  extractBtn.disabled = true;

  const images: DicomImage[] = [];
  let parsed = 0;

  const batchSize = 10;
  for (let i = 0; i < files.length; i += batchSize) {
    const batch = files.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (file) => {
        const buffer = await file.arrayBuffer();
        try {
          return parseDicomFile(buffer);
        } catch (err) {
          console.warn(`Failed to parse ${file.name}:`, err);
          return null;
        }
      }),
    );
    for (const img of results) {
      if (img) images.push(img);
    }
    parsed += batch.length;
    status.textContent = `Parsing ${parsed}/${files.length}...`;
    await new Promise((r) => setTimeout(r, 0));
  }

  if (images.length === 0) {
    status.textContent = "No valid DICOM images found.";
    return;
  }

  currentSeries = buildSeries(images);
  sliceViewer.setSeries(currentSeries);

  status.textContent = `Building volume from ${images.length} slices...`;
  await new Promise((r) => setTimeout(r, 0));

  currentVolume = volumeFromSeries(currentSeries);
  extractBtn.disabled = false;

  status.textContent = `Loaded ${images.length} slices (${currentSeries.modality}), ${currentVolume.dimX}x${currentVolume.dimY}x${currentVolume.dimZ} volume. Ready to extract.`;
}

// --- Surface extraction ---
extractBtn.addEventListener("click", () => {
  if (!currentVolume) return;
  runExtraction();
});

async function runExtraction(): Promise<void> {
  if (!currentVolume) return;

  const isoValue = Number(thresholdSlider.value);
  const step = Number(stepSelect.value);

  status.textContent = `Extracting surface at ${isoValue} HU (step=${step})...`;
  extractBtn.disabled = true;

  // Yield to let status update render
  await new Promise((r) => setTimeout(r, 16));

  const t0 = performance.now();
  const meshData = extractSurface(currentVolume, { isoValue, step });
  const elapsed = (performance.now() - t0).toFixed(0);

  const triCount = meshData.indices.length / 3;
  const vertCount = meshData.vertices.length / 3;

  // Remove old mesh
  if (currentMeshId) {
    meshViewer.removeMesh(currentMeshId);
  }

  currentMeshId = meshViewer.addMesh(meshData, {
    color: 0xe8d5b7,
    opacity: 1,
  });
  meshViewer.fitToScene();

  extractBtn.disabled = false;
  status.textContent = `Extracted in ${elapsed}ms: ${triCount.toLocaleString()} triangles, ${vertCount.toLocaleString()} vertices`;
}
