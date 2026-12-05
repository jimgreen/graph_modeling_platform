import type { AppPlugin } from "../types";
import { StateEstimationPanel } from "./Panel";

import { stateEstimationManifest } from "./manifest";

export const stateEstimationPlugin: AppPlugin = {
  manifest: stateEstimationManifest,
  setup: () => undefined,
  renderPanel: StateEstimationPanel
};

