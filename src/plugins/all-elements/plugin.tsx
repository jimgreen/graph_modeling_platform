import type { AppPlugin } from "../types";
import { allElementsManifest } from "./manifest";
import { AllElementsPanel } from "./Panel";

export const allElementsPlugin: AppPlugin = {
  manifest: allElementsManifest,
  setup: () => undefined,
  renderPanel: AllElementsPanel
};
