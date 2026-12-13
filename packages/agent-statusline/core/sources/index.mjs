// The input builders for the tools that start the render script with JSON on stdin.
import { buildData } from "../data.mjs";
import { buildAgyData } from "./agy.mjs";
import { buildCopilotData } from "./copilot.mjs";

export const STDIN_SOURCES = { claude: buildData, agy: buildAgyData, copilot: buildCopilotData };
