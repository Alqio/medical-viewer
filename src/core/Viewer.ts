import {
  WebGLRenderer,
  Scene,
  PerspectiveCamera,
  AmbientLight,
  DirectionalLight,
  Box3,
  Vector3,
  Color,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { MeshObject } from "../mesh/MeshObject";
import type { MeshData, MeshOptions, ViewerOptions } from "../types";

let nextId = 0;

export class Viewer {
  private renderer: WebGLRenderer;
  private scene: Scene;
  private camera: PerspectiveCamera;
  private controls: OrbitControls;
  private container: HTMLElement;
  private meshes = new Map<string, MeshObject>();
  private resizeObserver: ResizeObserver;
  private needsRender = true;

  constructor(options: ViewerOptions) {
    this.container = options.container;

    // Renderer
    this.renderer = new WebGLRenderer({
      antialias: options.antialias ?? true,
      alpha: false,
    });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.container.appendChild(this.renderer.domElement);

    // Scene
    this.scene = new Scene();
    this.scene.background = new Color(options.background ?? 0x1a1a2e);

    // Lights
    const ambient = new AmbientLight(0xffffff, 0.6);
    const directional = new DirectionalLight(0xffffff, 0.8);
    directional.position.set(1, 2, 3);
    this.scene.add(ambient, directional);

    // Camera
    const { width, height } = this.getSize();
    this.camera = new PerspectiveCamera(60, width / height, 0.01, 1000);
    this.camera.position.set(0, 0, 3);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.addEventListener("change", () => {
      this.needsRender = true;
    });

    // Resize handling
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.handleResize();

    // Start render loop
    this.animate();
  }

  addMesh(data: MeshData, options?: MeshOptions): string {
    const id = `mesh_${nextId++}`;
    const obj = new MeshObject(data, options);
    this.meshes.set(id, obj);
    this.scene.add(obj.mesh);
    this.needsRender = true;
    return id;
  }

  removeMesh(id: string): void {
    const obj = this.meshes.get(id);
    if (!obj) return;
    this.scene.remove(obj.mesh);
    obj.dispose();
    this.meshes.delete(id);
    this.needsRender = true;
  }

  updateMesh(id: string, data: Partial<MeshData>): void {
    const obj = this.meshes.get(id);
    if (!obj) return;
    obj.updateData(data);
    this.needsRender = true;
  }

  setMeshVisibility(id: string, visible: boolean): void {
    const obj = this.meshes.get(id);
    if (!obj) return;
    obj.setVisible(visible);
    this.needsRender = true;
  }

  setMeshOpacity(id: string, opacity: number): void {
    const obj = this.meshes.get(id);
    if (!obj) return;
    obj.setOpacity(opacity);
    this.needsRender = true;
  }

  resetCamera(): void {
    this.camera.position.set(0, 0, 3);
    this.camera.lookAt(0, 0, 0);
    this.controls.reset();
    this.needsRender = true;
  }

  fitToScene(): void {
    const box = new Box3();
    for (const obj of this.meshes.values()) {
      box.expandByObject(obj.mesh);
    }

    if (box.isEmpty()) return;

    const center = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const fov = this.camera.fov * (Math.PI / 180);
    const distance = maxDim / (2 * Math.tan(fov / 2));

    this.controls.target.copy(center);
    this.camera.position.copy(
      center.clone().add(new Vector3(0, 0, distance * 1.5)),
    );
    this.camera.near = distance * 0.01;
    this.camera.far = distance * 100;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.needsRender = true;
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    for (const obj of this.meshes.values()) {
      obj.dispose();
    }
    this.meshes.clear();
    this.controls.dispose();
    this.renderer.dispose();
    this.container.removeChild(this.renderer.domElement);
  }

  private getSize(): { width: number; height: number } {
    return {
      width: this.container.clientWidth,
      height: this.container.clientHeight,
    };
  }

  private handleResize(): void {
    const { width, height } = this.getSize();
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.needsRender = true;
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);

    // Update damping even when not rendering
    if (this.controls.enableDamping) {
      const changed = this.controls.update();
      if (changed) this.needsRender = true;
    }

    if (this.needsRender) {
      this.renderer.render(this.scene, this.camera);
      this.needsRender = false;
    }
  };
}
