// The input builders for the tools that start the render script with JSON on stdin.
import { buildData } from "../data.mjs";
import { buildAgyData } from "./agy.mjs";

export const STDIN_SOURCES = { claude: buildData, agy: buildAgyData };
