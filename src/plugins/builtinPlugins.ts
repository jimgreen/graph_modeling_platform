import type { AppPlugin } from "./types";
import { ieeePresetsPlugin } from "./ieee-presets/plugin";
import { allElementsPlugin } from "./all-elements/plugin";
import { stateEstimationPlugin } from "./state-estimation/plugin";
import { topologyValidationPlugin } from "./topology-validation/plugin";

export const builtinPlugins: readonly AppPlugin[] = [
  stateEstimationPlugin,
  topologyValidationPlugin,
  ieeePresetsPlugin,
  allElementsPlugin
];
