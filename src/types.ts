export interface MeshData {
  vertices: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

export interface ViewerOptions {
  container: HTMLElement;
  background?: number;
  antialias?: boolean;
}

export interface MeshOptions {
  color?: number;
  opacity?: number;
  wireframe?: boolean;
  doubleSided?: boolean;
}
