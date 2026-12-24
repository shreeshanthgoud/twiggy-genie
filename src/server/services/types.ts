import { DIETS, TOKEN_KINDS } from "../db/schema";
import type { Allergen } from "../db/schema";

export type Diet = (typeof DIETS)[number];
export type TokenKind = (typeof TOKEN_KINDS)[number];
export type { Allergen };
