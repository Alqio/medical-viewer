import {
  BufferGeometry,
  Float32BufferAttribute,
  Uint32BufferAttribute,
  Mesh,
  MeshPhongMaterial,
  DoubleSide,
  FrontSide,
} from "three";
import type { MeshData, MeshOptions } from "../types";

const DEFAULT_COLOR = 0xcccccc;

export class MeshObject {
  readonly mesh: Mesh;
  private geometry: BufferGeometry;
  private material: MeshPhongMaterial;

  constructor(data: MeshData, options: MeshOptions = {}) {
    this.geometry = this.buildGeometry(data);
    this.material = new MeshPhongMaterial({
      color: options.color ?? DEFAULT_COLOR,
      transparent: options.opacity !== undefined && options.opacity < 1,
      opacity: options.opacity ?? 1,
      wireframe: options.wireframe ?? false,
      side: options.doubleSided ? DoubleSide : FrontSide,
      depthWrite: options.opacity === undefined || options.opacity >= 1,
    });
    this.mesh = new Mesh(this.geometry, this.material);
  }

  private buildGeometry(data: MeshData): BufferGeometry {
    const geo = new BufferGeometry();
    geo.setAttribute("position", new Float32BufferAttribute(data.vertices, 3));
    geo.setAttribute("normal", new Float32BufferAttribute(data.normals, 3));
    geo.setIndex(new Uint32BufferAttribute(data.indices, 1));
    return geo;
  }

  updateData(data: Partial<MeshData>): void {
    if (data.vertices) {
      this.geometry.setAttribute(
        "position",
        new Float32BufferAttribute(data.vertices, 3),
      );
    }
    if (data.normals) {
      this.geometry.setAttribute(
        "normal",
        new Float32BufferAttribute(data.normals, 3),
      );
    }
    if (data.indices) {
      this.geometry.setIndex(new Uint32BufferAttribute(data.indices, 1));
    }
    this.geometry.computeBoundingSphere();
  }

  setOpacity(opacity: number): void {
    this.material.transparent = opacity < 1;
    this.material.opacity = opacity;
    this.material.depthWrite = opacity >= 1;
    this.material.needsUpdate = true;
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
