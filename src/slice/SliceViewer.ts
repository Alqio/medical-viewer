import type { ViewerPanel } from "../core/ViewerPanel";
import type { DicomImage, DicomSeries } from "../dicom/types";
import type { SegmentationResult, Structure } from "../segmentation/types";
import { extractSliceContours } from "../segmentation/contours";

export interface SliceChangeEvent {
  index: number;
  total: number;
  /** Normalized position 0..1 through the volume */
  normalizedPosition: number;
  sliceLocation: number;
}

export interface SliceViewerOptions {
  container: HTMLElement;
  background?: string;
  onSliceChange?: (event: SliceChangeEvent) => void;
}

export class SliceViewer implements ViewerPanel {
  readonly element: HTMLElement;
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private overlay: HTMLDivElement;
  private series: DicomSeries | null = null;
  private currentIndex = 0;
  private resizeObserver: ResizeObserver;

  private onSliceChange: ((event: SliceChangeEvent) => void) | null = null;
  private segmentation: SegmentationResult | null = null;
  private visibleStructures = new Set<number>();

  // Windowing state (user-adjustable)
  private windowCenter = 0;
  private windowWidth = 1;
  private customWindow = false;

  constructor(options: SliceViewerOptions) {
    this.container = options.container;
    this.element = this.container;
    this.container.style.position = "relative";
    this.container.style.overflow = "hidden";
    this.onSliceChange = options.onSliceChange ?? null;

    this.canvas = document.createElement("canvas");
    this.canvas.style.display = "block";
    this.canvas.style.background = options.background ?? "#000";
    this.container.appendChild(this.canvas);

    this.ctx = this.canvas.getContext("2d")!;

    // Overlay for metadata display
    this.overlay = document.createElement("div");
    this.overlay.style.cssText = `
      position: absolute; top: 8px; left: 8px; right: 8px;
      color: #ccc; font: 13px monospace;
      pointer-events: none; display: flex; justify-content: space-between;
    `;
    this.container.appendChild(this.overlay);

    // Scroll to change slice
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });

    // Click+drag for window/level
    this.canvas.addEventListener("mousedown", this.onMouseDown);

    this.resizeObserver = new ResizeObserver(() => this.render());
    this.resizeObserver.observe(this.container);
  }

  setSeries(series: DicomSeries): void {
    this.series = series;
    this.currentIndex = 0;
    this.customWindow = false;

    if (series.images.length > 0) {
      const img = series.images[0];
      this.windowCenter = img.windowCenter;
      this.windowWidth = img.windowWidth;
    }

    this.render();
    this.emitSliceChange();
  }

  get sliceIndex(): number {
    return this.currentIndex;
  }

  get sliceCount(): number {
    return this.series?.images.length ?? 0;
  }

  setSliceIndex(index: number): void {
    if (!this.series) return;
    this.currentIndex = Math.max(
      0,
      Math.min(index, this.series.images.length - 1),
    );
    this.render();
    this.emitSliceChange();
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (!this.series || this.series.images.length === 0) return;

    const delta = e.deltaY > 0 ? 1 : -1;
    this.setSliceIndex(this.currentIndex + delta);
  };

  // Window/level adjustment via click+drag
  private onMouseDown = (e: MouseEvent): void => {
    // Right-click or middle-click for window/level
    if (e.button !== 2 && e.button !== 1) return;
    e.preventDefault();

    const startX = e.clientX;
    const startY = e.clientY;
    const startCenter = this.windowCenter;
    const startWidth = this.windowWidth;

    const onMouseMove = (ev: MouseEvent): void => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      // Horizontal = width, Vertical = center
      this.windowWidth = Math.max(1, startWidth + dx * 2);
      this.windowCenter = startCenter - dy * 2;
      this.customWindow = true;
      this.render();
    };

    const onMouseUp = (): void => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  };

  private render(): void {
    if (!this.series || this.series.images.length === 0) return;

    const image = this.series.images[this.currentIndex];
    const { rows, columns } = image;

    // Match canvas resolution to container size
    const containerW = this.container.clientWidth;
    const containerH = this.container.clientHeight;
    this.canvas.width = containerW;
    this.canvas.height = containerH;
    this.canvas.style.width = containerW + "px";
    this.canvas.style.height = containerH + "px";

    // Use per-image window if user hasn't adjusted
    const wc = this.customWindow ? this.windowCenter : image.windowCenter;
    const ww = this.customWindow ? this.windowWidth : image.windowWidth;

    // Render windowed pixels into an offscreen ImageData at native resolution
    const imageData = new ImageData(columns, rows);
    this.applyWindowing(image, wc, ww, imageData.data);

    // Create an offscreen canvas to hold the image at native res
    const offscreen = new OffscreenCanvas(columns, rows);
    const offCtx = offscreen.getContext("2d")!;
    offCtx.putImageData(imageData, 0, 0);

    // Compute scale to fit image in container (contain behavior)
    const scale = Math.min(containerW / columns, containerH / rows);
    const drawW = columns * scale;
    const drawH = rows * scale;
    const offsetX = (containerW - drawW) / 2;
    const offsetY = (containerH - drawH) / 2;

    // Clear and draw scaled
    this.ctx.fillStyle = "#000";
    this.ctx.fillRect(0, 0, containerW, containerH);
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(offscreen, offsetX, offsetY, drawW, drawH);

    // Draw segmentation contours
    if (this.segmentation && this.visibleStructures.size > 0) {
      this.drawContours(offsetX, offsetY, scale);
    }

    this.updateOverlay(image, wc, ww);
  }

  private applyWindowing(
    image: DicomImage,
    wc: number,
    ww: number,
    rgba: Uint8ClampedArray,
  ): void {
    const { pixels, rescaleSlope, rescaleIntercept, photometricInterpretation, samplesPerPixel } =
      image;

    // RGB images: copy pixel data directly (no windowing)
    if (samplesPerPixel === 3) {
      const pixelCount = image.rows * image.columns;
      for (let i = 0; i < pixelCount; i++) {
        const src = i * 3;
        const dst = i * 4;
        rgba[dst] = pixels[src];
        rgba[dst + 1] = pixels[src + 1];
        rgba[dst + 2] = pixels[src + 2];
        rgba[dst + 3] = 255;
      }
      return;
    }

    const lower = wc - ww / 2;
    const upper = wc + ww / 2;
    const range = upper - lower;
    const invert = photometricInterpretation === "MONOCHROME1";

    for (let i = 0; i < pixels.length; i++) {
      const raw = pixels[i] * rescaleSlope + rescaleIntercept;

      let normalized: number;
      if (raw <= lower) {
        normalized = 0;
      } else if (raw >= upper) {
        normalized = 255;
      } else {
        normalized = ((raw - lower) / range) * 255;
      }

      if (invert) normalized = 255 - normalized;

      const j = i * 4;
      rgba[j] = normalized;
      rgba[j + 1] = normalized;
      rgba[j + 2] = normalized;
      rgba[j + 3] = 255;
    }
  }

  private drawContours(
    offsetX: number,
    offsetY: number,
    scale: number,
  ): void {
    const seg = this.segmentation!;
    const contours = extractSliceContours(seg, this.currentIndex);
    if (contours.length === 0) return;

    // Build color lookup from structures
    const colorMap = new Map<number, [number, number, number]>();
    for (const s of seg.structures) {
      colorMap.set(s.id, s.color);
    }

    // Draw contour pixels as small rectangles
    const pxSize = Math.max(1, Math.ceil(scale));
    for (const { x, y, structureId } of contours) {
      if (!this.visibleStructures.has(structureId)) continue;
      const color = colorMap.get(structureId);
      if (!color) continue;

      this.ctx.fillStyle = `rgb(${color[0]},${color[1]},${color[2]})`;
      this.ctx.fillRect(
        offsetX + x * scale,
        offsetY + y * scale,
        pxSize,
        pxSize,
      );
    }
  }

  private updateOverlay(image: DicomImage, wc: number, ww: number): void {
    const total = this.series!.images.length;
    const left = [
      this.series!.patientName,
      this.series!.studyDescription,
      `${image.modality} | ${image.columns}x${image.rows}`,
    ]
      .filter(Boolean)
      .join("<br>");

    const right = [
      `Slice: ${this.currentIndex + 1}/${total}`,
      `WC: ${Math.round(wc)} WW: ${Math.round(ww)}`,
      `Loc: ${image.sliceLocation.toFixed(1)}`,
    ].join("<br>");

    this.overlay.innerHTML = `<div>${left}</div><div style="text-align:right">${right}</div>`;
  }

  setSegmentation(seg: SegmentationResult | null): void {
    this.segmentation = seg;
    this.visibleStructures.clear();
    if (seg) {
      for (const s of seg.structures) {
        if (s.visible) this.visibleStructures.add(s.id);
      }
    }
    this.render();
  }

  setStructureVisibility(structureId: number, visible: boolean): void {
    if (visible) {
      this.visibleStructures.add(structureId);
    } else {
      this.visibleStructures.delete(structureId);
    }
    this.render();
  }

  private emitSliceChange(): void {
    if (!this.onSliceChange || !this.series || this.series.images.length === 0)
      return;
    const total = this.series.images.length;
    const image = this.series.images[this.currentIndex];
    this.onSliceChange({
      index: this.currentIndex,
      total,
      normalizedPosition: total > 1 ? this.currentIndex / (total - 1) : 0,
      sliceLocation: image.sliceLocation,
    });
  }

  dispose(): void {
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("mousedown", this.onMouseDown);
    this.resizeObserver.disconnect();
    this.container.removeChild(this.canvas);
    this.container.removeChild(this.overlay);
  }
}
