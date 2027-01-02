import { bayGarageTools } from "./bayGarageTools";
import { exteriorTools } from "./exteriorTools";
import { furnitureTools } from "./furnitureTools";
import { designInteriorTools } from "./designInterior";
import { gardenTools } from "./gardenTools";
import { houseTools } from "./houseTools";
import { lookTools } from "./lookTools";
import { createToolRegistry, type ToolRegistry } from "./registry";
import { roomTools } from "./roomTools";
import { tasteTools } from "./tasteTools";
import { builtinTools } from "./tools";
import { windowTools } from "./windowTools";

/**
 * Everything the assistant can do. The server gives these to the model; the
 * browser tries its suggestions out on them (ideas.ts), so it never suggests
 * something the assistant can't do. Add a new module of tools here.
 */
export const agentRegistry: ToolRegistry = createToolRegistry([...builtinTools, ...houseTools, ...windowTools, ...exteriorTools, ...bayGarageTools, ...gardenTools, ...lookTools, ...roomTools, ...furnitureTools, ...designInteriorTools, ...tasteTools]);
