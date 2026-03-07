import { SliceViewer, parseDicomFile, buildSeries } from "../src/index";
import type { DicomImage } from "../src/index";

const container = document.getElementById("viewer")!;
const viewer = new SliceViewer({ container });

const fileInput = document.getElementById("file-input") as HTMLInputElement;
const dropZone = document.getElementById("drop-zone")!;
const progress = document.getElementById("progress")!;

// Prevent default drag behavior on the whole page
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => e.preventDefault());

// Drop zone events
dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("dragover");
});
dropZone.addEventListener("dragleave", () => {
  dropZone.classList.remove("dragover");
});
dropZone.addEventListener("drop", async (e) => {
  e.preventDefault();
  dropZone.classList.remove("dragover");

  const items = e.dataTransfer?.items;
  if (!items) return;

  const files: File[] = [];
  // Handle both folder drops and file drops
  const entries: FileSystemEntry[] = [];
  for (let i = 0; i < items.length; i++) {
    const entry = items[i].webkitGetAsEntry();
    if (entry) entries.push(entry);
  }

  await collectDicomFiles(entries, files);
  if (files.length > 0) {
    await loadFiles(files);
  }
});

async function collectDicomFiles(
  entries: FileSystemEntry[],
  files: File[],
): Promise<void> {
  for (const entry of entries) {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      const file = await new Promise<File>((resolve) =>
        fileEntry.file(resolve),
      );
      if (file.name.endsWith(".dcm") || !file.name.includes(".")) {
        files.push(file);
      }
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const childEntries = await new Promise<FileSystemEntry[]>((resolve) =>
        reader.readEntries(resolve),
      );
      await collectDicomFiles(childEntries, files);
    }
  }
}

// File input
fileInput.addEventListener("change", async () => {
  const files = Array.from(fileInput.files ?? []);
  if (files.length > 0) {
    await loadFiles(files);
  }
});

async function loadFiles(files: File[]): Promise<void> {
  progress.textContent = `Parsing 0/${files.length} files...`;

  const images: DicomImage[] = [];
  let parsed = 0;

  // Parse in batches to keep UI responsive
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
    progress.textContent = `Parsing ${parsed}/${files.length} files...`;

    // Yield to UI
    await new Promise((r) => setTimeout(r, 0));
  }

  if (images.length === 0) {
    progress.textContent = "No valid DICOM images found.";
    return;
  }

  const series = buildSeries(images);
  viewer.setSeries(series);
  progress.textContent = `Loaded ${images.length} slices (${series.modality})`;
}

// Also support loading from testdata via URL for convenience during dev
async function loadFromUrl(basePath: string, fileNames: string[]) {
  progress.textContent = `Fetching ${fileNames.length} files...`;
  const files: File[] = [];

  for (let i = 0; i < fileNames.length; i++) {
    const url = `${basePath}/${fileNames[i]}`;
    const resp = await fetch(url);
    const blob = await resp.blob();
    files.push(new File([blob], fileNames[i]));
    if ((i + 1) % 20 === 0) {
      progress.textContent = `Fetching ${i + 1}/${fileNames.length} files...`;
    }
  }

  await loadFiles(files);
}

// Expose for console use during dev
(window as any).loadFromUrl = loadFromUrl;
