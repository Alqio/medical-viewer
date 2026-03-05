import type { MeshData } from "../types";
import type { Volume } from "./Volume";
import { EDGE_TABLE, TRI_TABLE } from "./tables";

export interface ExtractSurfaceOptions {
  /** Iso-value threshold (in the volume's value space, e.g. Hounsfield Units) */
  isoValue: number;
  /** Step size for sampling. 1 = full resolution, 2 = half, etc. Default: 1 */
  step?: number;
}

// Edge-to-vertex mapping: which two corners define each edge
// prettier-ignore
const EDGE_CORNERS: [number, number][] = [
  [0,1],[1,2],[2,3],[3,0],
  [4,5],[5,6],[6,7],[7,4],
  [0,4],[1,5],[2,6],[3,7],
];

// Corner offsets in (x, y, z) relative to cube origin
// prettier-ignore
const CORNER_OFFSETS: [number, number, number][] = [
  [0,0,0],[1,0,0],[1,1,0],[0,1,0],
  [0,0,1],[1,0,1],[1,1,1],[0,1,1],
];

export function extractSurface(
  volume: Volume,
  options: ExtractSurfaceOptions,
): MeshData {
  const { isoValue, step = 1 } = options;
  const { dimX, dimY, dimZ, data } = volume;

  const vertices: number[] = [];
  const indices: number[] = [];

  // Helper to sample volume
  const sample = (x: number, y: number, z: number): number =>
    data[z * dimY * dimX + y * dimX + x];

  // Interpolate along edge between two corners
  const interpolate = (
    x1: number, y1: number, z1: number, v1: number,
    x2: number, y2: number, z2: number, v2: number,
  ): [number, number, number] => {
    if (Math.abs(isoValue - v1) < 1e-6) return [x1, y1, z1];
    if (Math.abs(isoValue - v2) < 1e-6) return [x2, y2, z2];
    if (Math.abs(v1 - v2) < 1e-6) return [x1, y1, z1];

    const t = (isoValue - v1) / (v2 - v1);
    return [
      x1 + t * (x2 - x1),
      y1 + t * (y2 - y1),
      z1 + t * (z2 - z1),
    ];
  };

  const edgeVerts: [number, number, number][] = new Array(12);

  for (let z = 0; z < dimZ - step; z += step) {
    for (let y = 0; y < dimY - step; y += step) {
      for (let x = 0; x < dimX - step; x += step) {
        // Sample 8 corners
        const cornerVals: number[] = new Array(8);
        for (let i = 0; i < 8; i++) {
          const [dx, dy, dz] = CORNER_OFFSETS[i];
          cornerVals[i] = sample(
            Math.min(x + dx * step, dimX - 1),
            Math.min(y + dy * step, dimY - 1),
            Math.min(z + dz * step, dimZ - 1),
          );
        }

        // Compute cube index
        let cubeIndex = 0;
        for (let i = 0; i < 8; i++) {
          if (cornerVals[i] < isoValue) cubeIndex |= 1 << i;
        }

        const edgeBits = EDGE_TABLE[cubeIndex];
        if (edgeBits === 0) continue;

        // Compute interpolated vertices on each active edge
        for (let e = 0; e < 12; e++) {
          if (!(edgeBits & (1 << e))) continue;

          const [c1, c2] = EDGE_CORNERS[e];
          const [dx1, dy1, dz1] = CORNER_OFFSETS[c1];
          const [dx2, dy2, dz2] = CORNER_OFFSETS[c2];

          edgeVerts[e] = interpolate(
            x + dx1 * step, y + dy1 * step, z + dz1 * step, cornerVals[c1],
            x + dx2 * step, y + dy2 * step, z + dz2 * step, cornerVals[c2],
          );
        }

        // Emit triangles
        const triRow = TRI_TABLE[cubeIndex];
        for (let t = 0; t < triRow.length && triRow[t] !== -1; t += 3) {
          const baseIdx = vertices.length / 3;

          for (let v = 0; v < 3; v++) {
            const [vx, vy, vz] = edgeVerts[triRow[t + v]];
            vertices.push(vx, vy, vz);
          }

          indices.push(baseIdx, baseIdx + 1, baseIdx + 2);
        }
      }
    }
  }

  // Compute normals via face normals (averaged at shared positions would be
  // better but requires vertex deduplication; face normals are fine for now)
  const normals = new Float32Array(vertices.length);
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;

    const ax = vertices[i1] - vertices[i0];
    const ay = vertices[i1 + 1] - vertices[i0 + 1];
    const az = vertices[i1 + 2] - vertices[i0 + 2];
    const bx = vertices[i2] - vertices[i0];
    const by = vertices[i2 + 1] - vertices[i0 + 1];
    const bz = vertices[i2 + 2] - vertices[i0 + 2];

    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    // Assign face normal to all 3 vertices
    normals[i0] = nx; normals[i0 + 1] = ny; normals[i0 + 2] = nz;
    normals[i1] = nx; normals[i1 + 1] = ny; normals[i1 + 2] = nz;
    normals[i2] = nx; normals[i2 + 1] = ny; normals[i2 + 2] = nz;
  }

  return {
    vertices: new Float32Array(vertices),
    normals,
    indices: new Uint32Array(indices),
  };
}
