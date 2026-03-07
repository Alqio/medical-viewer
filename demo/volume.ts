import {
  Viewer,
  SliceViewer,
  CompositeViewer,
  parseDicomFile,
  groupIntoSeries,
  volumeFromSeries,
  extractSurface,
  segmentVolume,
  Volume,
} from "../src/index";
import type {
  DicomImage,
  DicomSeries,
  SegmentationResult,
  Structure,
} from "../src/index";

// --- UI Elements ---
const fileInput = document.getElementById("file-input") as HTMLInputElement;
const seriesPicker = document.getElementById("series-picker") as HTMLSelectElement;
const presetSelect = document.getElementById("preset") as HTMLSelectElement;
const thresholdSlider = document.getElementById("threshold") as HTMLInputElement;
const thresholdVal = document.getElementById("threshold-val")!;
const stepSelect = document.getElementById("step") as HTMLSelectElement;
const extractBtn = document.getElementById("btn-extract") as HTMLButtonElement;
const segmentBtn = document.getElementById("btn-segment") as HTMLButtonElement;
const status = document.getElementById("status")!;
const structuresList = document.getElementById("structures-list")!;

// --- Create panels ---
const slicePanel = document.createElement("div");
const meshPanel = document.createElement("div");

// --- Composite layout ---
const composite = new CompositeViewer({
  container: document.getElementById("viewers")!,
  direction: "horizontal",
});

// --- State ---
let allSeriesList: DicomSeries[] = [];
let currentSeries: DicomSeries | null = null;
let currentVolume: Volume | null = null;
let currentMeshId: string | null = null;
let currentSegmentation: SegmentationResult | null = null;
const structureMeshIds = new Map<number, string>();

// --- Mesh viewer ---
const meshViewer = new Viewer({
  container: meshPanel,
  background: 0x1a1a2e,
  antialias: true,
});

// --- Slice viewer ---
const sliceViewer = new SliceViewer({
  container: slicePanel,
  onSliceChange: (event) => {
    if (!currentVolume) return;
    const z = event.normalizedPosition * (currentVolume.dimZ - 1);
    meshViewer.setSlicePlane(z);
  },
});

composite.addPanel(sliceViewer);
composite.addPanel(meshViewer);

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

// --- Series picker ---
seriesPicker.addEventListener("change", () => {
  const idx = Number(seriesPicker.value);
  if (idx >= 0 && idx < allSeriesList.length) {
    selectSeries(allSeriesList[idx]);
  }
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
  segmentBtn.disabled = true;
  seriesPicker.style.display = "none";

  const images: DicomImage[] = [];
  let parsed = 0;

  const batchSize = 10;
  for (let i = 0; i < files.length; i += batchSize) {
    const batch = files.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (file) => {
        const buffer = await file.arrayBuffer();
        try {
          return await parseDicomFile(buffer);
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

  // Group into series
  allSeriesList = groupIntoSeries(images);

  if (allSeriesList.length > 1) {
    // Show series picker
    seriesPicker.innerHTML = "";
    for (let i = 0; i < allSeriesList.length; i++) {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = allSeriesList[i].label;
      seriesPicker.appendChild(opt);
    }
    seriesPicker.style.display = "";
    status.textContent = `Found ${allSeriesList.length} series from ${images.length} files. Select a series.`;
  }

  // Auto-select the first (largest) series
  selectSeries(allSeriesList[0]);
}

async function selectSeries(series: DicomSeries): Promise<void> {
  // Clear previous state
  clearMeshes();
  currentSegmentation = null;
  sliceViewer.setSegmentation(null);
  structuresList.innerHTML = "Load data and click Segment";

  currentSeries = series;
  sliceViewer.setSeries(currentSeries);

  status.textContent = `Building volume from ${series.images.length} slices (${series.label})...`;
  await new Promise((r) => setTimeout(r, 0));

  currentVolume = volumeFromSeries(currentSeries);
  extractBtn.disabled = false;
  segmentBtn.disabled = false;

  status.textContent = `${series.label} — ${currentVolume.dimX}×${currentVolume.dimY}×${currentVolume.dimZ} volume`;
}

function clearMeshes(): void {
  for (const [, meshId] of structureMeshIds) {
    meshViewer.removeMesh(meshId);
  }
  structureMeshIds.clear();
  if (currentMeshId) {
    meshViewer.removeMesh(currentMeshId);
    currentMeshId = null;
  }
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
  await new Promise((r) => setTimeout(r, 16));

  const t0 = performance.now();
  const meshData = extractSurface(currentVolume, { isoValue, step });
  const elapsed = (performance.now() - t0).toFixed(0);

  const triCount = meshData.indices.length / 3;

  if (currentMeshId) {
    meshViewer.removeMesh(currentMeshId);
  }

  currentMeshId = meshViewer.addMesh(meshData, {
    color: 0xe8d5b7,
    opacity: 1,
  });
  meshViewer.fitToScene();

  if (currentVolume) {
    const norm =
      sliceViewer.sliceCount > 1
        ? sliceViewer.sliceIndex / (sliceViewer.sliceCount - 1)
        : 0;
    meshViewer.setSlicePlane(norm * (currentVolume.dimZ - 1));
  }

  extractBtn.disabled = false;
  status.textContent = `Extracted in ${elapsed}ms: ${triCount.toLocaleString()} triangles`;
}

// --- Segmentation ---
segmentBtn.addEventListener("click", () => {
  if (!currentVolume) return;
  runSegmentation();
});

async function runSegmentation(): Promise<void> {
  if (!currentVolume) return;

  status.textContent = "Segmenting volume...";
  segmentBtn.disabled = true;
  await new Promise((r) => setTimeout(r, 16));

  const t0 = performance.now();
  currentSegmentation = segmentVolume(currentVolume, { minVoxels: 500 });
  const elapsed = (performance.now() - t0).toFixed(0);

  // Set contour overlay on slice viewer
  sliceViewer.setSegmentation(currentSegmentation);

  status.textContent = `Segmented in ${elapsed}ms: ${currentSegmentation.structures.length} structures found. Extracting 3D surfaces...`;
  await new Promise((r) => setTimeout(r, 16));

  // Extract 3D meshes per structure
  await extractStructureMeshes(currentSegmentation);

  // Build structure list UI
  renderStructureList(currentSegmentation.structures);

  segmentBtn.disabled = false;
  status.textContent = `Segmented: ${currentSegmentation.structures.length} structures`;
}

async function extractStructureMeshes(seg: SegmentationResult): Promise<void> {
  clearMeshes();

  const step = Number(stepSelect.value);

  for (const structure of seg.structures) {
    // Create a binary volume for this structure
    const binaryData = new Float32Array(seg.labels.length);
    for (let i = 0; i < seg.labels.length; i++) {
      binaryData[i] = seg.labels[i] === structure.id ? 1 : 0;
    }

    const binaryVolume = new Volume(
      binaryData,
      seg.dimX,
      seg.dimY,
      seg.dimZ,
    );

    const meshData = extractSurface(binaryVolume, { isoValue: 0.5, step });
    if (meshData.indices.length === 0) continue;

    const [r, g, b] = structure.color;
    const color = (r << 16) | (g << 8) | b;

    const meshId = meshViewer.addMesh(meshData, {
      color,
      opacity: 0.7,
    });
    structureMeshIds.set(structure.id, meshId);

    // Yield periodically
    await new Promise((r) => setTimeout(r, 0));
    status.textContent = `Extracting structure: ${structure.label}...`;
  }

  meshViewer.fitToScene();
}

function renderStructureList(structures: Structure[]): void {
  structuresList.innerHTML = "";

  for (const s of structures) {
    const item = document.createElement("label");
    item.className = "structure-item";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = s.visible;
    checkbox.addEventListener("change", () => {
      s.visible = checkbox.checked;
      // Update slice overlay
      sliceViewer.setStructureVisibility(s.id, checkbox.checked);
      // Update 3D mesh
      const meshId = structureMeshIds.get(s.id);
      if (meshId) {
        meshViewer.setMeshVisibility(meshId, checkbox.checked);
      }
    });

    const swatch = document.createElement("span");
    swatch.className = "structure-swatch";
    swatch.style.background = `rgb(${s.color[0]},${s.color[1]},${s.color[2]})`;

    const label = document.createElement("span");
    label.className = "structure-label";
    label.textContent = s.label;

    const count = document.createElement("span");
    count.className = "structure-count";
    count.textContent = `${(s.voxelCount / 1000).toFixed(0)}k`;

    item.appendChild(checkbox);
    item.appendChild(swatch);
    item.appendChild(label);
    item.appendChild(count);
    structuresList.appendChild(item);
  }
}
