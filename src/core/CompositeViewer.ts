import type { ViewerPanel } from "./ViewerPanel";

export type LayoutDirection = "horizontal" | "vertical";

export interface CompositeViewerOptions {
  container: HTMLElement;
  direction?: LayoutDirection;
}

export class CompositeViewer implements ViewerPanel {
  readonly element: HTMLElement;
  private container: HTMLElement;
  private panels: { panel: ViewerPanel; wrapper: HTMLElement }[] = [];

  constructor(options: CompositeViewerOptions) {
    this.container = options.container;
    this.element = this.container;

    this.container.style.display = "flex";
    this.container.style.flexDirection =
      (options.direction ?? "horizontal") === "horizontal" ? "row" : "column";
    this.container.style.width = "100%";
    this.container.style.height = "100%";
    this.container.style.overflow = "hidden";
  }

  addPanel(panel: ViewerPanel, flex = 1): void {
    const wrapper = panel.element;
    wrapper.style.flex = String(flex);
    wrapper.style.minWidth = "0";
    wrapper.style.minHeight = "0";
    wrapper.style.position = "relative";

    this.container.appendChild(wrapper);
    this.panels.push({ panel, wrapper });
  }

  removePanel(panel: ViewerPanel): void {
    const idx = this.panels.findIndex((p) => p.panel === panel);
    if (idx === -1) return;
    const { wrapper } = this.panels[idx];
    this.container.removeChild(wrapper);
    this.panels.splice(idx, 1);
  }

  dispose(): void {
    for (const { panel } of this.panels) {
      panel.dispose();
    }
    this.panels = [];
  }
}
