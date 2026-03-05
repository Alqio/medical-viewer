# Development Log

Chronological record of design decisions and implementation rationale for the med-viewer project.

## Session 1 — 2026-03-05

### Initial Goal

Build a web-based visualization tool for CT scans and MRI images. Target: DICOM files. Likely no ready-made 3D mesh data, so volumetric rendering (ray marching) would eventually be needed. Start simple: visualize mesh data (vertices, normals, indices).

### Phase 1: Mesh Viewer

**Decision: Three.js with custom shaders (not raw WebGL, not thin wrappers)**

We evaluated four options:
- Raw WebGL2: full control but massive boilerplate for camera/controls/matrix math
- regl/twgl (thin wrappers): still need manual camera/controls, small communities
- Three.js full: good ecosystem but heavy
- Three.js core + custom shaders: use Three.js for what it solves (scene graph, camera, orbit controls) and custom GLSL later for medical-specific rendering

Three.js won because camera controls are a solved problem, and when we need ray marching later, `RawShaderMaterial` with custom GLSL doesn't fight the framework.

**Decision: Framework-agnostic library**

The viewer is a plain class that takes an `HTMLElement` container. Any framework (React, Angular, Vue, vanilla) just passes a DOM element. This was a hard requirement from the start.

**Decision: Render on demand, not continuous rAF**

Medical data viewing is mostly static — user orbits, then stops. Continuous rendering wastes GPU. We only re-render when camera moves or data changes. The rAF loop still runs (for OrbitControls damping) but skips `renderer.render()` when nothing changed.

**Decision: Vite for both library build and dev server**

Single config handles both modes: `vite build` produces an ES module with `three` as external dependency (6KB gzipped), `vite dev` serves the demo page. No need for separate tooling.

**Key types:**
```typescript
interface MeshData {
  vertices: Float32Array;  // directly into BufferGeometry, zero copy
  normals: Float32Array;
  indices: Uint32Array;
}
```

### Phase 2: DICOM Parsing & Slice Viewer

**Problem: How to load and display CT/MRI data?**

CT and MRI both use DICOM format. The pixel data, windowing, and slice ordering work identically. The only difference is value interpretation (Hounsfield units for CT vs signal intensity for MRI) — but the viewer just applies window/level mapping regardless. One viewer handles both.

**Decision: dcmjs for DICOM parsing**

dcmjs handles the DICOM binary format (preamble, tag-value pairs, transfer syntaxes). We considered writing our own parser but the format is complex with many edge cases.

**Bug: White image with random black pixels**

First attempt showed garbage. Root cause: the test data uses JPEG Lossless transfer syntax (1.2.840.10008.1.2.4.70). dcmjs parses the DICOM structure but does NOT decompress JPEG Lossless pixel data — it returns the raw compressed fragments.

Fix: added `jpeg-lossless-decoder-js` to decode the compressed frames before windowing. Debug script confirmed: compressed buffer was 118K values, expected 262K (512×512). After decoding: correct pixel count, HU range -1024 to 1490.

**Bug: Image positioned wrong / overflowing container**

Setting `canvas.width/height` to image dimensions (512×512) with CSS `width:100%; height:100%; object-fit:contain` doesn't work for canvas — it stretches rather than fitting. Fix: size canvas to container, render image at native resolution into an OffscreenCanvas, then `drawImage()` it scaled and centered.

**Bug: ES module import error for jpeg-lossless-decoder-js**

`import default from 'jpeg-lossless-decoder-js'` failed in Vite because the package has `"type": "module"` but uses CJS-style bundling with named exports. Fix: use `import { Decoder } from 'jpeg-lossless-decoder-js'` instead of default import.

**Design: SliceViewer renders to 2D Canvas, not WebGL**

For displaying individual 2D slices, `putImageData` is simpler and faster than a WebGL pipeline. Windowing is a single multiply+clamp per pixel, fast even at 512×512.

**Windowing implementation:**
```
raw = pixel * rescaleSlope + rescaleIntercept
normalized = clamp((raw - (wc - ww/2)) / ww, 0, 1) * 255
```
Handles MONOCHROME1 (inverted) and MONOCHROME2. Falls back to auto-computed window if DICOM tags are missing.

### Phase 3: Volume Construction & Marching Cubes

**Goal: Convert 2D slices into 3D mesh**

Pipeline: DICOM slices → stack into 3D scalar field (Volume) → marching cubes at iso-value → MeshData.

**Decision: Implement marching cubes from scratch**

Standard algorithm with well-known lookup tables (Paul Bourke). Self-contained (~200 lines + tables), no dependency needed. Accepts configurable iso-value (in HU) and step size for quality/speed tradeoff.

**`Volume` class:** Flat `Float32Array` in z-y-x order, values in Hounsfield units (rescaled from raw pixels). `volumeFromSeries()` stacks all slices.

**Demo: Side-by-side layout**

Slice viewer on the left, mesh viewer on the right. Preset thresholds for common structures:
- Bone: 300 HU
- Soft Tissue: 40 HU
- Skin: -200 HU
- Lung: -500 HU

Step=2 for interactive speed, step=1 for full quality.

### Phase 4: Composite Viewer & Cross-linking

**Motivation:** We want multiple viewers side by side with shared state.

**Decision: Interface + composition, not base class**

`Viewer` (3D/WebGL) and `SliceViewer` (2D canvas) share almost nothing in implementation. A base class would be empty abstraction. Instead:
- `ViewerPanel` interface: `{ element: HTMLElement; dispose(): void }`
- `CompositeViewer`: manages flex layout of multiple `ViewerPanel`s

**Cross-linking: Slice position → 3D plane**

`SliceViewer` gained an `onSliceChange` callback that fires normalized position (0..1) through the volume. The demo wires this to `meshViewer.setSlicePlane(z)`, which shows a translucent blue plane cutting through the 3D mesh at the corresponding Z position. Scrolling slices moves the plane in real-time.

### Phase 5: Tissue Segmentation

**Goal: Automatically detect and visualize anatomical structures**

**Decision: Threshold-based segmentation, not ML**

True autosegmentation (nnU-Net, TotalSegmentator) requires large neural networks that won't run client-side. But CT has standardized HU ranges, so threshold-based classification works well:
- Classify voxels by HU range → tissue type
- 3D connected component labeling (flood fill, 6-connectivity) → separate structures
- Contour extraction for 2D overlay (edge detection on label map)
- Per-structure marching cubes for 3D meshes

**Problem: Too many small structures**

First run: "Fat #1" through "Fat #48", "Lung/Air #1" through "#19". Each disconnected pocket got its own structure.

**Fix: `maxComponents` per tissue preset**

- `maxComponents: 1` → merge all components into one structure (good for fat, soft tissue)
- `maxComponents: 2` → keep 2 largest as separate (good for lungs: left + right)
- `maxComponents: 10` → keep 10 largest, merge rest into biggest (good for bones)
- Overflow components merge into the largest structure's label

**Revised presets:** Dropped fat and soft tissue (not interesting for CT visualization). Kept:
- Lung (-1000 to -200 HU, maxComponents=2)
- Bone (200 to 4000 HU, maxComponents=10)

**Structure visibility:** Checkboxes in a side panel toggle both the 2D contour overlay and 3D mesh visibility simultaneously. Colors are consistent between 2D and 3D views.

---

## Architecture Summary (as of end of session 1)

```
src/
  core/
    Viewer.ts           # 3D mesh viewer (Three.js, WebGL)
    CompositeViewer.ts  # Layout manager for multiple panels
    ViewerPanel.ts      # Shared interface
  slice/
    SliceViewer.ts      # 2D DICOM slice viewer (Canvas 2D)
  dicom/
    DicomParser.ts      # DICOM parsing + JPEG Lossless decoding
    types.ts            # DicomImage, DicomSeries
  volume/
    Volume.ts           # 3D scalar field from DICOM slices
    marchingCubes.ts    # Isosurface extraction
    tables.ts           # MC lookup tables
  segmentation/
    Segmenter.ts        # Threshold + connected components
    contours.ts         # 2D contour extraction for overlay
    types.ts            # TissuePreset, Structure, SegmentationResult
  types.ts              # MeshData, ViewerOptions, MeshOptions
  index.ts              # Public API exports
demo/
  index.html + main.ts      # Mesh viewer demo (icospheres)
  slices.html + slices.ts   # DICOM slice viewer demo
  volume.html + volume.ts   # Full demo: side-by-side with segmentation
```

### Dependencies
- `three` — 3D rendering, scene graph, camera controls
- `dcmjs` — DICOM binary format parsing
- `jpeg-lossless-decoder-js` — JPEG Lossless decompression for DICOM pixel data
- `vite`, `typescript`, `vitest` — dev tooling

### Future directions discussed but not yet implemented
- Ray marching for direct volume rendering (no mesh extraction needed)
- ONNX Runtime Web for real ML-based segmentation
- Multi-planar reconstruction (MPR) views
- Measurement tools
- Order-independent transparency for overlapping structures
