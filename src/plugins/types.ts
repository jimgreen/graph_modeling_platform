import type { ComponentType } from "react";
import type { UiExtension } from "./extensionRegistry";
import type { CustomValidationResult, CustomValidationRule } from "./topology-validation/rules";
import type { ModelNode, Edge } from "../model";

export type PluginPermission = "http.shortCircuit" | "dom.mount" | "commands.register";
export type PluginManifest = { id: string; version: string; name?: string; description?: string; permissions?: PluginPermission[]; requires?: string[]; hotUnload?: boolean; enabledByDefault?: boolean; toolbar?: { label: string; icon?: string; order?: number }; panel?: boolean; panelWidth?: number };
export type PluginCommand = { name: string; execute: (params: Record<string, unknown>, context: unknown) => unknown | Promise<unknown> };
export type PluginEventName = "model.changed" | "selection.changed" | "space.changed";
export type PluginPanelProps = { host: PluginHost; close: () => void; scope: Record<string, unknown> };
export type PluginHost = {
  manifest: PluginManifest;
  signal: AbortSignal;
  ui: { register(extension: UiExtension): { dispose(): void } };
  commands: { register(command: PluginCommand): { dispose(): void } };
  events: { on(name: PluginEventName, handler: (payload: unknown) => void): { dispose(): void } };
  runtime: { getSnapshot(): unknown };
  dom: { mount(mountPoint: Element, content: Node): { dispose(): void }; observe(target: Node, callback: MutationCallback): { dispose(): void } };
  validation: { register(rule: CustomValidationRule): { dispose(): void }; run(context: { nodes: readonly ModelNode[]; edges: readonly Edge[]; models?: readonly unknown[] }): readonly CustomValidationResult[] };
  dispose(): void;
};
export type AppPlugin = { manifest: PluginManifest; setup(host: PluginHost): void | (() => void); renderPanel?: ComponentType<PluginPanelProps> };
export type PluginStatus = "loaded" | "failed" | "unloaded";
export type PluginDiagnostic = { id: string; status: PluginStatus; error?: unknown };
export type UiComponent = ComponentType<Record<string, unknown>>;
