import { Viewer } from "../src/index";
import type { MeshData } from "../src/index";

// Generate an icosphere for a more interesting demo shape
function generateIcosphere(
  radius: number,
  subdivisions: number,
): MeshData {
  // Start with icosahedron vertices
  const t = (1 + Math.sqrt(5)) / 2;
  const verts: number[] = [
    -1, t, 0,  1, t, 0,  -1, -t, 0,  1, -t, 0,
    0, -1, t,  0, 1, t,  0, -1, -t,  0, 1, -t,
    t, 0, -1,  t, 0, 1,  -t, 0, -1,  -t, 0, 1,
  ];
  let faces: number[] = [
    0,11,5,  0,5,1,  0,1,7,  0,7,10,  0,10,11,
    1,5,9,  5,11,4,  11,10,2,  10,7,6,  7,1,8,
    3,9,4,  3,4,2,  3,2,6,  3,6,8,  3,8,9,
    4,9,5,  2,4,11,  6,2,10,  8,6,7,  9,8,1,
  ];

  // Midpoint cache for subdivision
  const midpointCache = new Map<string, number>();

  function addVertex(x: number, y: number, z: number): number {
    const len = Math.sqrt(x * x + y * y + z * z);
    verts.push((x / len) * radius, (y / len) * radius, (z / len) * radius);
    return verts.length / 3 - 1;
  }

  function getMidpoint(a: number, b: number): number {
    const key = Math.min(a, b) + "_" + Math.max(a, b);
    const cached = midpointCache.get(key);
    if (cached !== undefined) return cached;

    const ax = verts[a * 3], ay = verts[a * 3 + 1], az = verts[a * 3 + 2];
    const bx = verts[b * 3], by = verts[b * 3 + 1], bz = verts[b * 3 + 2];
    const idx = addVertex((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    midpointCache.set(key, idx);
    return idx;
  }

  // Normalize initial vertices to sphere
  for (let i = 0; i < 12; i++) {
    const x = verts[i * 3], y = verts[i * 3 + 1], z = verts[i * 3 + 2];
    const len = Math.sqrt(x * x + y * y + z * z);
    verts[i * 3] = (x / len) * radius;
    verts[i * 3 + 1] = (y / len) * radius;
    verts[i * 3 + 2] = (z / len) * radius;
  }

  for (let s = 0; s < subdivisions; s++) {
    const newFaces: number[] = [];
    for (let i = 0; i < faces.length; i += 3) {
      const a = faces[i], b = faces[i + 1], c = faces[i + 2];
      const ab = getMidpoint(a, b);
      const bc = getMidpoint(b, c);
      const ca = getMidpoint(c, a);
      newFaces.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    faces = newFaces;
    midpointCache.clear();
  }

  // Normals for a sphere are just the normalized position
  const vertices = new Float32Array(verts);
  const normals = new Float32Array(verts.length);
  for (let i = 0; i < verts.length; i += 3) {
    const x = verts[i], y = verts[i + 1], z = verts[i + 2];
    const len = Math.sqrt(x * x + y * y + z * z);
    normals[i] = x / len;
    normals[i + 1] = y / len;
    normals[i + 2] = z / len;
  }

  return {
    vertices,
    normals,
    indices: new Uint32Array(faces),
  };
}

// --- Setup ---

const container = document.getElementById("viewer")!;
const viewer = new Viewer({
  container,
  background: 0x1a1a2e,
  antialias: true,
});

// Add two icospheres
const sphere1 = generateIcosphere(1, 3);
const id1 = viewer.addMesh(sphere1, { color: 0xe94560, opacity: 1 });

const sphere2 = generateIcosphere(0.6, 3);
// Offset the second sphere
for (let i = 0; i < sphere2.vertices.length; i += 3) {
  sphere2.vertices[i] += 1.2;
}
const id2 = viewer.addMesh(sphere2, { color: 0x0f3460, opacity: 0.7 });

viewer.fitToScene();

// --- UI Controls ---

document.getElementById("btn-fit")!.addEventListener("click", () => {
  viewer.fitToScene();
});

document.getElementById("btn-reset")!.addEventListener("click", () => {
  viewer.resetCamera();
});

const opacitySlider = document.getElementById("opacity") as HTMLInputElement;
opacitySlider.addEventListener("input", () => {
  const val = parseFloat(opacitySlider.value);
  viewer.setMeshOpacity(id1, val);
  viewer.setMeshOpacity(id2, val);
});

let wireframeOn = false;
document.getElementById("btn-wireframe")!.addEventListener("click", () => {
  wireframeOn = !wireframeOn;
  // For wireframe toggle we need to expose it - for now remove and re-add
  viewer.removeMesh(id1);
  viewer.removeMesh(id2);
  const newId1 = viewer.addMesh(sphere1, {
    color: 0xe94560,
    opacity: parseFloat(opacitySlider.value),
    wireframe: wireframeOn,
  });
  const newId2 = viewer.addMesh(sphere2, {
    color: 0x0f3460,
    opacity: parseFloat(opacitySlider.value),
    wireframe: wireframeOn,
  });
  // Update references (simplified - in a real app you'd track these better)
  (window as any)._ids = [newId1, newId2];
});
