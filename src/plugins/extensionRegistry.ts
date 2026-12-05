import type { ComponentType } from "react";

export type UiExtensionPoint = "topbar.actions" | "left-panel.tabs" | "right-panel.tabs" | "canvas.overlay" | "context-menu.items" | "settings.sections" | "routes";
export type Disposable = { dispose(): void };
export type UiExtension = { extensionPoint: UiExtensionPoint; id: string; pluginId: string; order?: number; visible?: (context: unknown) => boolean; render: ComponentType<Record<string, unknown>> | (() => unknown) };

export type ExtensionRegistry = ReturnType<typeof createExtensionRegistry>;

export function createExtensionRegistry() {
  const ui = new Map<UiExtensionPoint, UiExtension[]>();
  const registerUi = (extension: UiExtension): Disposable => {
    const items = ui.get(extension.extensionPoint) ?? [];
    if (items.some((item) => item.pluginId === extension.pluginId && item.id === extension.id)) {
      throw new Error(`duplicate UI extension: ${extension.pluginId}:${extension.id}`);
    }
    items.push(extension);
    ui.set(extension.extensionPoint, items);
    let active = true;
    return { dispose() { if (!active) return; active = false; const current = ui.get(extension.extensionPoint) ?? []; ui.set(extension.extensionPoint, current.filter((item) => item !== extension)); } };
  };
  return {
    registerUi,
    getUi(point: UiExtensionPoint) { return [...(ui.get(point) ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); },
    disposePlugin(pluginId: string) { for (const [point, items] of ui) ui.set(point, items.filter((item) => item.pluginId !== pluginId)); }
  };
}
