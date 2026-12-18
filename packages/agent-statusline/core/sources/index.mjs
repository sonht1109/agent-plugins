// The input builders for the tools that start the render script with JSON on stdin.
import { buildData } from "../data.mjs";
import { buildAgyData } from "./agy.mjs";
import { buildCodexData } from "./codex.mjs";
import { buildCopilotData } from "./copilot.mjs";

export const STDIN_SOURCES = { claude: buildData, codex: buildCodexData, agy: buildAgyData, copilot: buildCopilotData };
