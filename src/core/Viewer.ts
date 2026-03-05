import {
  WebGLRenderer,
  Scene,
  PerspectiveCamera,
  AmbientLight,
  DirectionalLight,
  Box3,
  Vector3,
  Color,
  PlaneGeometry,
  MeshBasicMaterial,
  Mesh as ThreeMesh,
  DoubleSide,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { ViewerPanel } from "./ViewerPanel";
import { MeshObject } from "../mesh/MeshObject";
import type { MeshData, MeshOptions, ViewerOptions } from "../types";

let nextId = 0;

export class Viewer implements ViewerPanel {
  readonly element: HTMLElement;
  private renderer: WebGLRenderer;
  private scene: Scene;
  private camera: PerspectiveCamera;
  private controls: OrbitControls;
  private container: HTMLElement;
  private meshes = new Map<string, MeshObject>();
  private resizeObserver: ResizeObserver;
  private needsRender = true;
  private slicePlane: ThreeMesh | null = null;
  private slicePlaneGeo: PlaneGeometry | null = null;
  private slicePlaneMat: MeshBasicMaterial | null = null;

  constructor(options: ViewerOptions) {
    this.container = options.container;
    this.element = this.container;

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

  /**
   * Show a translucent plane at a given Z position in the scene,
   * representing the current slice. Pass null to hide.
   */
  setSlicePlane(zPosition: number | null): void {
    if (zPosition === null) {
      if (this.slicePlane) {
        this.scene.remove(this.slicePlane);
        this.slicePlaneGeo?.dispose();
        this.slicePlaneMat?.dispose();
        this.slicePlane = null;
        this.slicePlaneGeo = null;
        this.slicePlaneMat = null;
        this.needsRender = true;
      }
      return;
    }

    // Compute scene bounds to size the plane
    const box = new Box3();
    for (const obj of this.meshes.values()) {
      box.expandByObject(obj.mesh);
    }
    if (box.isEmpty()) return;

    const size = box.getSize(new Vector3());
    const center = box.getCenter(new Vector3());
    const planeW = Math.max(size.x, size.y) * 1.2;
    const planeH = Math.max(size.x, size.y) * 1.2;

    if (!this.slicePlane) {
      this.slicePlaneGeo = new PlaneGeometry(1, 1);
      this.slicePlaneMat = new MeshBasicMaterial({
        color: 0x4488ff,
        transparent: true,
        opacity: 0.15,
        side: DoubleSide,
        depthWrite: false,
      });
      this.slicePlane = new ThreeMesh(this.slicePlaneGeo, this.slicePlaneMat);
      this.scene.add(this.slicePlane);
    }

    this.slicePlane.scale.set(planeW, planeH, 1);
    this.slicePlane.position.set(center.x, center.y, zPosition);
    this.needsRender = true;
  }

  dispose(): void {
    this.setSlicePlane(null);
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
