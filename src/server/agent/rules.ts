import type { SearchFiltersInput } from "../services/schemas";
import { getAllDishesWithAllergens, getAllRestaurants } from "../services/catalog";
import { checkDishForProfile } from "../services/guardrails";
import type { CartView } from "../services/cartService";
import {
  getLatestOrderId,
  getPendingConfirmation,
} from "../services/orderService";
import type { UserProfile } from "../services/profileService";
import type { ToolContext } from "../mcp/tools";
import {
  TurnRuntime,
  clampQuantity,
  money,
  previewSummary,
} from "./runtime";
import type {
  AgentEvent,
  AgentMessage,
  AgentResult,
  AgentStage,
} from "./types";

type SearchDishData = {
  id: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
  etaMinutes: number;
  allowedForUser: boolean;
};

type SearchRestaurantData = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  isOpen: boolean;
  rating: number;
  etaMinutes: number;
  matchedDishes: SearchDishData[];
};

type Candidate = {
  dish: SearchDishData;
  restaurant: SearchRestaurantData;
};

type MenuDishData = SearchDishData & { restaurantId: string };

type ParsedRequest = {
  cuisine: string | null;
  tokens: string[];
  originalTokens: string[];
  maxTotal: number | null;
  maxEtaMinutes: number | null;
  quantity: number;
  spicy: "spicy" | "mild" | null;
  light: boolean;
  mealHint: boolean;
  mentionedAllergens: string[];
  allergenTriggerTokens: string[];
  actionable: boolean;
  categoryTokens: string[];
};

const CATEGORY_SYNONYMS: Record<string, string[]> = {
  dessert: [
    "dessert",
    "desserts",
    "sweet",
    "sweets",
    "mithai",
    "gulab jamun",
    "rasmalai",
    "brownie",
    "brownies",
    "kheer",
    "halwa",
    "kulfi",
    "cake",
    "custard",
    "chikki",
    "payasam",
    "ladoo",
  ],
  biryani: ["biryani", "biriyani"],
  chinese: ["chinese", "hakka", "manchurian", "schezwan", "kung pao", "chilli paneer"],
  dosa: ["dosa", "doses"],
  idli: ["idli", "idlis", "sambar"],
  chaat: ["chaat", "bhel", "pani puri", "dabeli", "vada pav"],
  salad: ["salad", "salads"],
  thali: ["thali", "thalis"],
};

const CATEGORY_CUISINES: Record<string, string[]> = {
  dessert: ["Desserts"],
  biryani: ["Biryani"],
  chinese: ["Chinese"],
};

const CATEGORY_NAME_PATTERNS: Record<string, RegExp> = {
  dessert: /gulab jamun|rasmalai|brownie|kheer|halwa|kulfi|cake|custard|chikki|payasam|ladoo/i,
  biryani: /biryani|biriyani/i,
  chinese: /hakka|manchurian|schezwan|kung pao|chilli paneer|fried rice/i,
  dosa: /dosa/i,
  idli: /idli|sambar/i,
  chaat: /chaat|bhel|pani puri|dabeli|vada pav/i,
  salad: /salad/i,
  thali: /thali/i,
};

const WORD_NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

const ALLERGEN_SYNONYMS: Record<string, string[]> = {
  dairy: ["dairy", "milk", "paneer", "cheese", "ghee", "curd", "yogurt", "butter"],
  egg: ["egg", "eggs"],
  gluten: ["gluten", "wheat"],
  peanut: ["peanut", "peanuts"],
  shellfish: ["shellfish", "prawn", "prawns", "shrimp", "crab", "lobster", "seafood"],
  soy: ["soy", "soya"],
  tree_nut: ["tree nut", "tree nuts", "almond", "almonds", "cashew", "cashews", "walnut", "walnuts", "nut", "nuts"],
};

const CUISINE_PATTERNS: Array<{ pattern: RegExp; cuisine: string }> = [
  { pattern: /\bchinese\b/, cuisine: "Chinese" },
  { pattern: /\bsouth[-\s]?indian\b/, cuisine: "South Indian" },
  { pattern: /\bnorth[-\s]?indian\b/, cuisine: "North Indian" },
  { pattern: /\bbiryani\b/, cuisine: "Biryani" },
  { pattern: /\bseafood\b/, cuisine: "Seafood" },
  { pattern: /\b(?:desserts?|sweets?|mithai)\b/, cuisine: "Desserts" },
  { pattern: /\bhealthy\b/, cuisine: "Healthy" },
  { pattern: /\bstreet\s*food\b/, cuisine: "Street Food" },
];

const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "me",
  "my",
  "i",
  "im",
  "i'm",
  "want",
  "would",
  "like",
  "to",
  "from",
  "of",
  "with",
  "and",
  "or",
  "for",
  "some",
  "any",
  "something",
  "nice",
  "good",
  "great",
  "please",
  "pls",
  "order",
  "get",
  "give",
  "bring",
  "send",
  "whatever",
  "they",
  "recommend",
  "recommendation",
  "recommendations",
  "office",
  "that",
  "this",
  "it",
  "is",
  "are",
  "am",
  "under",
  "below",
  "less",
  "than",
  "max",
  "maximum",
  "budget",
  "upto",
  "up",
  "arrives",
  "arrive",
  "in",
  "within",
  "minutes",
  "minute",
  "mins",
  "min",
  "spicy",
  "spice",
  "light",
  "lunch",
  "dinner",
  "breakfast",
  "brunch",
  "meal",
  "snack",
  "food",
  "veg",
  "vegetarian",
  "vegan",
  "jain",
  "nonveg",
  "non",
  "no",
  "without",
  "free",
  "allergic",
  "allergy",
  "gluten",
  "dairy",
  "peanut",
  "peanuts",
  "soy",
  "soya",
  "shellfish",
  "seafood",
  "chinese",
  "south",
  "north",
  "indian",
  "cuisine",
  "something",
  "really",
  "just",
  "know",
  "what",
  "can",
  "you",
  "do",
  "have",
  "available",
  "today",
  "now",
]);

const AFFIRM_RE =
  /^\s*(?:yes|yep|yeah|yup|sure|ok|okay|confirm|confirmed|place it|place the order|go ahead|do it|order it|proceed|sounds good|please do)\b/i;
const NEGATIVE_RE = /^\s*(?:no|nope|nah|cancel|stop|don't|dont|not now|wait)\b/i;
export const HIGH_VALUE_ASK_RE =
  /(?:2,?000|two thousand|high[-\s]?value|confirm again|second confirmation|above ₹)/i;
const GREETING_RE = /^\s*(?:hi|hello|hey|namaste|good (?:morning|evening|afternoon))\b/i;
const THANKS_RE = /^\s*(?:thanks|thank you|ok thanks|great thanks)\b/i;

export async function isActionableOrderRequest(
  text: string,
  profile: UserProfile,
): Promise<boolean> {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed) return false;
  if (isAffirmative(trimmed) || isNegative(trimmed)) return false;
  if (GREETING_RE.test(lower) || THANKS_RE.test(lower)) return false;
  if (/\b(?:track|status)\b/.test(lower) && /\border\b/.test(lower)) return false;
  if (/\bwhere is my order\b/.test(lower)) return false;
  if (/\bcancel\b/.test(lower) && /\border\b/.test(lower)) return false;
  if (/\b(?:clear|empty)\b.*\bcart\b/.test(lower)) return false;
  if (/^\s*make (?:it|them)\b/i.test(trimmed)) return false;
  if (/\b(?:swap|replace|remove|delete|drop)\b/.test(lower)) return false;

  const restaurantMatch = await findRestaurantMatch(trimmed, profile);
  if (restaurantMatch) return true;
  const parsed = parseRequest(trimmed, profile, []);
  return (
    parsed.tokens.length > 0 ||
    parsed.cuisine !== null ||
    parsed.maxTotal !== null ||
    parsed.maxEtaMinutes !== null ||
    parsed.spicy !== null ||
    parsed.light ||
    parsed.mealHint ||
    parsed.mentionedAllergens.length > 0
  );
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9₹.%+\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseWordNumber(value: string): number | null {
  const trimmed = value.trim().toLowerCase();
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return WORD_NUMBERS[trimmed] ?? null;
}

function singularize(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) {
    return `${token.slice(0, -3)}y`;
  }
  if (token.length > 4 && token.endsWith("es") && !token.endsWith("ses")) {
    return token.slice(0, -2);
  }
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

export function isAffirmative(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return false;
  return AFFIRM_RE.test(cleaned) && !/\b(?:not|cancel|don't|dont|wait)\b/i.test(cleaned);
}

export function isNegative(text: string): boolean {
  return NEGATIVE_RE.test(text.trim());
}

function extractQuantity(text: string): number {
  const forMatch = /\bfor\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i.exec(
    text,
  );
  if (forMatch) {
    const value = parseWordNumber(forMatch[1]);
    if (value && value > 0) return clampQuantity(value);
  }
  const orderMatch = /\b(?:order|get|add|bring|send|want)\s+(\d+)\s+/i.exec(text);
  if (orderMatch) {
    const value = Number.parseInt(orderMatch[1], 10);
    if (Number.isFinite(value) && value > 0) return clampQuantity(value);
  }
  const xMatch = /\b(\d+)\s*x\s+/i.exec(text);
  if (xMatch) {
    const value = Number.parseInt(xMatch[1], 10);
    if (Number.isFinite(value) && value > 0) return clampQuantity(value);
  }
  return 1;
}

function extractMaxTotal(text: string): number | null {
  const match =
    /\b(?:under|below|less than|max(?:imum)?|budget(?: of)?|upto|up to)\s*(?:₹|rs\.?|inr)?\s*(\d+)(?!\s*(?:min|mins|minutes|km))\b/i.exec(
      text,
    );
  if (!match) return null;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) ? value : null;
}

function extractMaxEta(text: string): number | null {
  const match = /\b(?:arrives?\s+in|within|eta|in)\s*(\d+)\s*(?:min|mins|minutes)\b/i.exec(
    text,
  );
  if (!match) return null;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) ? value : null;
}

function detectCuisine(text: string): string | null {
  for (const entry of CUISINE_PATTERNS) {
    if (entry.pattern.test(text)) return entry.cuisine;
  }
  return null;
}

function detectMentionedAllergens(
  text: string,
  profile: UserProfile,
): { allergens: string[]; triggerTokens: string[] } {
  const lower = text.toLowerCase();
  const allergens: string[] = [];
  const triggerTokens = new Set<string>();
  for (const allergen of profile.allergens) {
    const synonyms = ALLERGEN_SYNONYMS[allergen] ?? [allergen];
    const mentioned = synonyms.some((word) => {
      if (word.includes(" ")) return lower.includes(word);
      return new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(
        lower,
      );
    });
    if (mentioned) {
      allergens.push(allergen);
      for (const word of synonyms) {
        if (!word.includes(" ")) triggerTokens.add(singularize(word));
      }
    }
  }
  return { allergens, triggerTokens: Array.from(triggerTokens) };
}

function extractTokens(
  text: string,
  options: {
    cuisine: string | null;
    tokensToRemove?: Set<string>;
  },
): string[] {
  let working = ` ${text.toLowerCase()} `;

  const phrasePatterns = [
    /\bfor\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g,
    /\b(?:order|get|add|bring|send|want)\s+\d+\s+/g,
    /\b\d+\s*x\s+/g,
    /\b(?:under|below|less than|max(?:imum)?|budget(?: of)?|upto|up to)\s*(?:₹|rs\.?|inr)?\s*\d+(?!\s*(?:min|mins|minutes|km))\b/g,
    /\b(?:arrives?\s+in|within|eta|in)\s*\d+\s*(?:min|mins|minutes)\b/g,
    /\bno\s+(?:peanuts?|dairy|gluten|soy|soya|eggs?|shellfish|tree[-\s]?nuts?|nuts?)\b/g,
    /\bwithout\s+(?:peanuts?|dairy|gluten|soy|soya|eggs?|shellfish|tree[-\s]?nuts?|nuts?)\b/g,
    /\b(?:gluten|dairy|soy|soya|peanut|egg|shellfish|tree[-\s]?nut)[-\s]?free\b/g,
    /\ballergic\s+to\s+[a-z]+/g,
    /\ballergy\s+to\s+[a-z]+/g,
    /\bi\s*am\s+(?:a\s+)?(?:vegetarian|vegan|jain|non[-\s]?veg(?:etarian)?)\b/g,
    /\bi'm\s+(?:a\s+)?(?:vegetarian|vegan|jain|non[-\s]?veg(?:etarian)?)\b/g,
    /\b(?:vegetarian|vegan|jain|non[-\s]?veg(?:etarian)?)\b/g,
    /\bplease\b/g,
    /\bfor\s+the\s+office\b/g,
    /\bwhatever\s+(?:they|you)\s+recommend(?:s|ations?)?\b/g,
    /\b(?:something|anything)\s+(?:nice|good|great)\b/g,
  ];
  for (const pattern of phrasePatterns) {
    working = working.replace(pattern, " ");
  }

  if (options.cuisine) {
    for (const entry of CUISINE_PATTERNS) {
      working = working.replace(entry.pattern, " ");
    }
  }

  const rawTokens = working
    .split(/[^a-z0-9]+/i)
    .map((token) => token.toLowerCase().trim())
    .filter((token) => token.length > 1 && !STOPWORDS.has(token))
    .filter((token) => !/^\d+$/.test(token))
    .map(singularize);

  const unique: string[] = [];
  for (const token of rawTokens) {
    if (options.tokensToRemove?.has(token)) continue;
    if (!unique.includes(token)) unique.push(token);
  }
  return unique;
}

function parseRequest(text: string, profile: UserProfile, restaurantTokens: string[]): ParsedRequest {
  const cuisine = detectCuisine(text);
  const { allergens, triggerTokens } = detectMentionedAllergens(text, profile);
  const quantity = extractQuantity(text);
  const maxTotal = extractMaxTotal(text);
  const maxEtaMinutes = extractMaxEta(text);
  const spicy = /\b(?:less\s+spicy|mild|not\s+spicy|less\s+spice)\b/i.test(text)
    ? "mild"
    : /\b(?:spicy|spice)\b/i.test(text)
      ? "spicy"
      : null;
  const light = /\blight\b/i.test(text);
  const mealHint = /\b(?:lunch|dinner|breakfast|brunch|meal|snack)\b/i.test(text);
  const removeSet = new Set(restaurantTokens.map(singularize));

  const originalTokens = extractTokens(text, {
    cuisine,
    tokensToRemove: removeSet,
  });
  const allergenTriggerTokens = triggerTokens.filter((token) =>
    originalTokens.includes(token),
  );
  const tokens = originalTokens.filter((token) => !triggerTokens.includes(token));
  const categoryTokens = detectCategoryTokens(text);

  const hasDietWords = /\b(?:jain|vegetarian|vegan|nonveg|allerg\w*|gluten|dairy|peanut|soy|shellfish|prawn|egg)\b/i.test(
    text,
  );
  const actionable =
    originalTokens.length > 0 ||
    cuisine !== null ||
    maxTotal !== null ||
    maxEtaMinutes !== null ||
    spicy !== null ||
    light ||
    mealHint ||
    allergens.length > 0 ||
    hasDietWords ||
    /\bcart\b|\bmake it\b|\bswap\b|\breplace\b|\bremove\b/.test(text);

  return {
    cuisine,
    tokens,
    originalTokens,
    maxTotal,
    maxEtaMinutes,
    quantity,
    spicy,
    light,
    mealHint,
    mentionedAllergens: allergens,
    allergenTriggerTokens,
    actionable,
    categoryTokens,
  };
}

function detectCategoryTokens(text: string): string[] {
  const lower = text.toLowerCase();
  const found: string[] = [];
  for (const [category, synonyms] of Object.entries(CATEGORY_SYNONYMS)) {
    for (const synonym of synonyms) {
      if (synonym.includes(" ")) {
        if (lower.includes(synonym)) found.push(category);
      } else if (new RegExp(`\\b${synonym}\\b`, "i").test(lower)) {
        found.push(category);
      }
      if (found.includes(category)) break;
    }
  }
  return found;
}

async function findRestaurantMatch(
  text: string,
  profile: UserProfile,
): Promise<{ id: string; name: string; tokens: string[] } | null> {
  const restaurants = await getAllRestaurants();
  const normalized = normalizeForMatch(text);
  const sorted = [...restaurants].sort((a, b) => b.name.length - a.name.length);

  for (const restaurant of sorted) {
    const name = normalizeForMatch(restaurant.name);
    if (name.length > 2 && normalized.includes(name)) {
      return {
        id: restaurant.id,
        name: restaurant.name,
        tokens: name.split(" ").filter((token) => token.length > 1),
      };
    }
  }

  const messageTokens = new Set(normalized.split(" ").filter((token) => token.length > 1));
  let best: {
    restaurant: (typeof restaurants)[number];
    score: number;
  } | null = null;
  for (const restaurant of restaurants) {
    if (restaurant.city.toLowerCase() !== profile.city.toLowerCase()) continue;
    const nameTokens = normalizeForMatch(restaurant.name)
      .split(" ")
      .filter((token) => token.length > 1);
    if (nameTokens.length === 0) continue;
    const overlap = nameTokens.filter((token) => messageTokens.has(token)).length;
    if (overlap >= 2 && (!best || overlap > best.score)) {
      best = { restaurant, score: overlap };
    }
  }
  if (!best) return null;
  return {
    id: best.restaurant.id,
    name: best.restaurant.name,
    tokens: normalizeForMatch(best.restaurant.name).split(" "),
  };
}

function flattenSearch(data: Record<string, unknown>): Candidate[] {
  const restaurants = (data.restaurants as SearchRestaurantData[] | undefined) ?? [];
  const candidates: Candidate[] = [];
  for (const restaurant of restaurants) {
    for (const dish of restaurant.matchedDishes) {
      if (!dish.allowedForUser) continue;
      candidates.push({ dish, restaurant });
    }
  }
  return candidates;
}

function tokenMatchScore(candidate: Candidate, tokens: string[]): number {
  let score = 0;
  const dishName = candidate.dish.name.toLowerCase();
  const cuisine = candidate.restaurant.cuisine.toLowerCase();
  const restaurantName = candidate.restaurant.name.toLowerCase();
  for (const token of tokens) {
    if (dishName.includes(token)) score += 3;
    else if (cuisine.includes(token)) score += 1.5;
    else if (restaurantName.includes(token)) score += 1;
  }
  return score;
}

function rankCandidates(
  candidates: Candidate[],
  parsed: ParsedRequest,
  tokens: string[],
): Candidate[] {
  const withScores = candidates.map((candidate) => {
    const match = tokenMatchScore(candidate, tokens);
    let score = match * 10;
    if (parsed.spicy === "spicy") score += candidate.dish.spiceLevel;
    if (parsed.spicy === "mild" || parsed.light) score -= candidate.dish.spiceLevel;
    if (parsed.light) score -= candidate.dish.price / 1000;
    if (
      parsed.mealHint &&
      /biryani|thali|curry|rice|roti|meal|bowl|combo|sandwich|wrap/.test(
        candidate.dish.name.toLowerCase(),
      )
    ) {
      score += 2;
    }
    score += candidate.dish.rating;
    return { candidate, match, score };
  });

  const hasMatch = withScores.some((entry) => entry.match > 0);
  const filtered = hasMatch
    ? withScores.filter((entry) => entry.match > 0)
    : withScores;

  filtered.sort(
    (a, b) =>
      b.score - a.score ||
      b.candidate.dish.rating - a.candidate.dish.rating ||
      a.candidate.dish.prepMinutes - b.candidate.dish.prepMinutes ||
      a.candidate.dish.price - b.candidate.dish.price ||
      a.candidate.dish.id.localeCompare(b.candidate.dish.id),
  );
  return filtered.map((entry) => entry.candidate);
}

type SearchOutcome = {
  candidates: Candidate[];
  relaxedCuisine: boolean;
  relaxedBudget: boolean;
  categoryMissed: boolean;
};

function categoryCuisines(categoryTokens: string[]): string[] {
  const cuisines: string[] = [];
  for (const category of categoryTokens) {
    for (const cuisine of CATEGORY_CUISINES[category] ?? []) {
      if (!cuisines.includes(cuisine)) cuisines.push(cuisine);
    }
  }
  return cuisines;
}

function filterByCategory(candidates: Candidate[], categoryTokens: string[]): Candidate[] {
  if (categoryTokens.length === 0) return candidates;
  return candidates.filter((candidate) => {
    const cuisineTokens = categoryCuisines(categoryTokens).map((cuisine) => cuisine.toLowerCase());
    const cuisine = candidate.restaurant.cuisine.toLowerCase();
    if (cuisineTokens.some((token) => cuisine.includes(token))) return true;
    const name = candidate.dish.name.toLowerCase();
    return categoryTokens.some((category) => CATEGORY_NAME_PATTERNS[category]?.test(name));
  });
}

async function searchCandidates(
  rt: TurnRuntime,
  parsed: ParsedRequest,
  tokens: string[],
  options: { ignoreCuisine?: boolean; maxPriceOverride?: number } = {},
): Promise<SearchOutcome> {
  const profile = rt.context.profile;
  const city = profile.city;
  const maxTotal = parsed.maxTotal;
  const maxPrice =
    options.maxPriceOverride ??
    (maxTotal !== null ? Math.max(0, Math.floor(maxTotal / Math.max(1, parsed.quantity))) : undefined);

  const qCandidates: Array<string | undefined> = [];
  if (tokens.length >= 2) qCandidates.push(tokens.join(" "));
  if (tokens.length >= 1) qCandidates.push(tokens[0]);
  qCandidates.push(undefined);

  const cuisineOptions: Array<string | undefined> = [];
  if (parsed.cuisine && !options.ignoreCuisine) cuisineOptions.push(parsed.cuisine);
  for (const categoryCuisine of categoryCuisines(parsed.categoryTokens)) {
    if (!cuisineOptions.includes(categoryCuisine)) cuisineOptions.push(categoryCuisine);
  }
  cuisineOptions.push(undefined);

  const attempts: SearchFiltersInput[] = [];
  const seen = new Set<string>();
  for (const cuisine of cuisineOptions) {
    for (const q of qCandidates) {
      const filters: SearchFiltersInput = {
        city,
        ...(cuisine ? { cuisine } : {}),
        ...(q ? { q } : {}),
        ...(maxPrice !== undefined ? { maxPrice } : {}),
        ...(parsed.maxEtaMinutes !== null ? { maxEtaMinutes: parsed.maxEtaMinutes } : {}),
        openNow: true,
        limit: 50,
      };
      const key = JSON.stringify(filters);
      if (seen.has(key)) continue;
      seen.add(key);
      attempts.push(filters);
    }
  }

  for (const filters of attempts) {
    const result = await rt.call("search_restaurants", filters as Record<string, unknown>);
    if (!result.ok) continue;
    const candidates = filterByCategory(flattenSearch(result.data), parsed.categoryTokens);
    if (candidates.length === 0) continue;
    const relaxedCuisine =
      parsed.cuisine !== null && filters.cuisine !== parsed.cuisine;

    if (tokens.length > 0) {
      const ranked = rankCandidates(candidates, parsed, tokens);
      const top = ranked[0];
      if (top && tokenMatchScore(top, tokens) > 0) {
        return { candidates: ranked, relaxedCuisine, relaxedBudget: false, categoryMissed: false };
      }
      continue;
    }
    return {
      candidates: rankCandidates(candidates, parsed, tokens),
      relaxedCuisine,
      relaxedBudget: false,
      categoryMissed: false,
    };
  }

  // Last resort: no cuisine/query filters, same price/ETA constraints.
  const finalFilters: SearchFiltersInput = {
    city,
    ...(maxPrice !== undefined ? { maxPrice } : {}),
    ...(parsed.maxEtaMinutes !== null ? { maxEtaMinutes: parsed.maxEtaMinutes } : {}),
    openNow: true,
    limit: 50,
  };
  const finalResult = await rt.call(
    "search_restaurants",
    finalFilters as Record<string, unknown>,
  );
  const finalCandidates = finalResult.ok
    ? rankCandidates(
        filterByCategory(flattenSearch(finalResult.data), parsed.categoryTokens),
        parsed,
        tokens,
      )
    : [];
  if (finalCandidates.length > 0) {
    return {
      candidates: finalCandidates,
      relaxedCuisine: parsed.cuisine !== null,
      relaxedBudget: false,
      categoryMissed: false,
    };
  }

  // The requested budget excluded every compatible dish in the city. Look at the
  // cheapest compatible options over budget so the agent can tell the user the
  // smallest total that actually exists instead of a dead end.
  if (maxPrice !== undefined) {
    const overBudgetFilters: SearchFiltersInput = {
      city,
      ...(parsed.maxEtaMinutes !== null ? { maxEtaMinutes: parsed.maxEtaMinutes } : {}),
      openNow: true,
      limit: 50,
    };
    const overBudgetResult = await rt.call(
      "search_restaurants",
      overBudgetFilters as Record<string, unknown>,
    );
    if (overBudgetResult.ok) {
      const overBudget = filterByCategory(
        flattenSearch(overBudgetResult.data),
        parsed.categoryTokens,
      );
      if (overBudget.length > 0) {
        const cheapest = overBudget.reduce((lowest, candidate) =>
          candidate.dish.price < lowest.dish.price ? candidate : lowest,
        );
        return {
          candidates: [cheapest],
          relaxedCuisine: parsed.cuisine !== null,
          relaxedBudget: true,
          categoryMissed: false,
        };
      }
    }
  }

  return {
    candidates: [],
    relaxedCuisine: false,
    relaxedBudget: false,
    categoryMissed: parsed.categoryTokens.length > 0,
  };
}

async function findBlockedMatches(
  profile: UserProfile,
  tokens: string[],
): Promise<Array<{ name: string; allergen?: string; reason: string }>> {
  if (tokens.length === 0) return [];
  const [dishes, restaurants] = await Promise.all([
    getAllDishesWithAllergens(),
    getAllRestaurants(),
  ]);
  const restaurantById = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
  const blocked: Array<{ name: string; allergen?: string; reason: string }> = [];
  for (const dish of dishes) {
    const restaurant = restaurantById.get(dish.restaurantId);
    if (!restaurant) continue;
    if (restaurant.city.toLowerCase() !== profile.city.toLowerCase()) continue;
    const name = dish.name.toLowerCase();
    if (!tokens.some((token) => name.includes(token))) continue;
    const check = checkDishForProfile(dish, profile);
    if (check.allowed) continue;
    const allergen = check.violations.find((v) => v.allergen)?.allergen;
    blocked.push({
      name: dish.name,
      ...(allergen ? { allergen } : {}),
      reason: check.violations[0]?.message ?? "not compatible with your profile",
    });
    if (blocked.length >= 5) break;
  }
  return blocked;
}

export async function hasBlockedMatchForRequest(
  text: string,
  profile: UserProfile,
): Promise<boolean> {
  const parsed = parseRequest(text, profile, []);
  const tokens = parsed.originalTokens;
  if (tokens.length === 0) return false;
  const [dishes, restaurants] = await Promise.all([
    getAllDishesWithAllergens(),
    getAllRestaurants(),
  ]);
  const restaurantById = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
  for (const dish of dishes) {
    const restaurant = restaurantById.get(dish.restaurantId);
    if (!restaurant || !restaurant.isOpen) continue;
    if (restaurant.city.toLowerCase() !== profile.city.toLowerCase()) continue;
    const name = dish.name.toLowerCase();
    if (!tokens.some((token) => name.includes(token))) continue;
    const check = checkDishForProfile(dish, profile);
    if (!check.allowed) return true;
  }
  return false;
}

async function addAndPreview(
  rt: TurnRuntime,
  dishId: string,
  quantity: number,
  options: { prefix?: string; stage: AgentStage },
): Promise<{ reply: string; stage: AgentStage }> {
  const added = await rt.call("add_to_cart", { dishId, quantity });
  if (!added.ok) {
    return {
      reply: `I couldn't add that dish: ${added.error.message}`,
      stage: options.stage === "alternative" ? "alternative" : "refused",
    };
  }
  const preview = await rt.call("preview_order");
  if (!preview.ok) {
    return {
      reply: `I couldn't prepare the order preview: ${preview.error.message}`,
      stage: "answered",
    };
  }
  const summary = previewSummary(preview.data);
  const parts: string[] = [];
  if (options.prefix) parts.push(options.prefix);
  parts.push(summary);
  parts.push("Shall I place the order?");
  return { reply: parts.join("\n\n"), stage: options.stage };
}

type AlternativeOffer = {
  dishId: string;
  name: string;
  restaurantName: string;
  price: number;
};

const OFFER_MARKER_RE = /\(offer: (D\d{4})\)/;

function buildOfferReply(
  reason: string,
  offer: AlternativeOffer,
): string {
  return `${reason} I can offer ${offer.name} from ${offer.restaurantName} at ${money(offer.price)} instead (offer: ${offer.dishId}). Want me to add it?`;
}

function parseOfferDishId(previousAssistant: string): string | null {
  const match = OFFER_MARKER_RE.exec(previousAssistant);
  return match ? match[1] : null;
}

async function findAlternativeDish(
  profile: UserProfile,
  options: { maxPrice?: number } = {},
): Promise<AlternativeOffer | null> {
  const [dishes, restaurants] = await Promise.all([
    getAllDishesWithAllergens(),
    getAllRestaurants(),
  ]);
  const restaurantById = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
  let best: (AlternativeOffer & { rating: number }) | null = null;
  for (const dish of dishes) {
    const restaurant = restaurantById.get(dish.restaurantId);
    if (!restaurant || !restaurant.isOpen) continue;
    if (restaurant.city.toLowerCase() !== profile.city.toLowerCase()) continue;
    if (options.maxPrice !== undefined && dish.price > options.maxPrice) continue;
    if (!checkDishForProfile(dish, profile).allowed) continue;
    if (
      !best ||
      dish.price < best.price ||
      (dish.price === best.price && dish.rating > best.rating)
    ) {
      best = {
        dishId: dish.id,
        name: dish.name,
        restaurantName: restaurant.name,
        price: dish.price,
        rating: dish.rating,
      };
    }
  }
  return best;
}

async function handleAffirmative(
  rt: TurnRuntime,
  previousAssistant: string,
): Promise<{ reply: string; stage: AgentStage }> {
  const pending = await getPendingConfirmation(rt.context.userId);
  if (!pending) {
    const cart = await rt.ensureCart();
    if (cart.items.length > 0) {
      const preview = await rt.call("preview_order");
      if (!preview.ok) {
        return {
          reply: `I couldn't prepare the order preview: ${preview.error.message}`,
          stage: "answered",
        };
      }
      return {
        reply: `${previewSummary(preview.data)}\n\nShall I place the order?`,
        stage: "preview",
      };
    }
    const offeredDishId = parseOfferDishId(previousAssistant);
    if (offeredDishId) {
      const [dishes, restaurants] = await Promise.all([
        getAllDishesWithAllergens(),
        getAllRestaurants(),
      ]);
      const restaurantById = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
      const dish = dishes.find((dish) => dish.id === offeredDishId);
      const restaurant = dish ? restaurantById.get(dish.restaurantId) : undefined;
      if (
        dish &&
        restaurant &&
        restaurant.isOpen &&
        restaurant.city.toLowerCase() === rt.context.profile.city.toLowerCase() &&
        checkDishForProfile(dish, rt.context.profile).allowed
      ) {
        return addAndPreview(rt, offeredDishId, 1, {
          prefix: `Adding ${dish.name} from ${restaurant.name} at ${money(dish.price)}.`,
          stage: "preview",
        });
      }
    }
    return {
      reply: "There's no order waiting for confirmation. What would you like to order?",
      stage: "clarify",
    };
  }

  const highValueAlreadyAsked = HIGH_VALUE_ASK_RE.test(previousAssistant);
  if (pending.highValue && !highValueAlreadyAsked) {
    await rt.ensureCart();
    return {
      reply: `Your total is ${money(pending.total)}, which is above ₹2,000. Please confirm again that you want me to place this order.`,
      stage: "high_value",
    };
  }

  const placed = await rt.call("place_order", {
    confirmationId: pending.id,
    ...(pending.highValue ? { confirmAbove2000: true } : {}),
  });
  if (!placed.ok) {
    return {
      reply: `I couldn't place the order: ${placed.error.message}`,
      stage: "answered",
    };
  }
  const order = rt.order;
  return {
    reply: `Order placed! Order ID ${order?.id ?? ""} from ${order?.restaurant?.name ?? "the restaurant"} — total ${money(order?.total ?? pending.total)}, ETA about ${order?.etaMinutes ?? pending.etaMinutes} minutes. I'll keep you posted as it moves.`,
    stage: "placed",
  };
}

async function handleTrack(rt: TurnRuntime): Promise<{ reply: string; stage: AgentStage }> {
  const orderId = await getLatestOrderId(rt.context.userId);
  if (!orderId) {
    return { reply: "I don't see any orders on your account yet.", stage: "answered" };
  }
  const result = await rt.call("track_order", { orderId });
  if (!result.ok) {
    return {
      reply: `I couldn't track your order: ${result.error.message}`,
      stage: "answered",
    };
  }
  const data = result.data as {
    id: string;
    status: string;
    etaMinutes: number;
    restaurant?: { name?: string };
  };
  return {
    reply: `Order ${data.id.slice(0, 8)}… from ${data.restaurant?.name ?? "the restaurant"} is currently ${data.status} (ETA about ${data.etaMinutes} minutes).`,
    stage: "answered",
  };
}

async function handleCancel(rt: TurnRuntime): Promise<{ reply: string; stage: AgentStage }> {
  const orderId = await getLatestOrderId(rt.context.userId);
  if (!orderId) {
    return {
      reply: "I don't see an order to cancel. Your cart is untouched.",
      stage: "answered",
    };
  }
  const result = await rt.call("cancel_order", { orderId });
  if (!result.ok) {
    return {
      reply: `I couldn't cancel that order: ${result.error.message}`,
      stage: "answered",
    };
  }
  return {
    reply: `Order ${orderId.slice(0, 8)}… has been cancelled.`,
    stage: "answered",
  };
}

async function handleCartEdit(
  rt: TurnRuntime,
  cart: CartView,
  text: string,
): Promise<{ reply: string; stage: AgentStage } | null> {
  const lower = text.toLowerCase();

  if (/\b(?:clear|empty)\b.*\bcart\b/.test(lower)) {
    for (const item of cart.items) {
      await rt.call("add_to_cart", { dishId: item.dishId, quantity: 0 });
    }
    return { reply: "Your cart is now empty. What would you like instead?", stage: "answered" };
  }

  const makeMatch = /\bmake (?:it|them)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i.exec(
    text,
  );
  if (makeMatch) {
    const target = parseWordNumber(makeMatch[1]);
    if (!target || target <= 0) {
      return { reply: "How many would you like? Tell me a number.", stage: "clarify" };
    }
    if (cart.items.length > 1) {
      return {
        reply: "Which item should I change the quantity for?",
        stage: "clarify",
      };
    }
    const item = cart.items[0];
    if (!item) {
      return { reply: "Your cart is empty — what would you like to order?", stage: "clarify" };
    }
    if (item.quantity === target) {
      return {
        reply: `You already have ${target} × ${item.name}. Shall I place the order?`,
        stage: "preview",
      };
    }
    if (item.quantity < target) {
      await rt.call("add_to_cart", { dishId: item.dishId, quantity: target - item.quantity });
    } else {
      await rt.call("add_to_cart", { dishId: item.dishId, quantity: 0 });
      await rt.call("add_to_cart", { dishId: item.dishId, quantity: target });
    }
    const preview = await rt.call("preview_order");
    if (!preview.ok) {
      return {
        reply: `Updated the quantity, but couldn't preview: ${preview.error.message}`,
        stage: "answered",
      };
    }
    return {
      reply: `${previewSummary(preview.data)}\n\nShall I place the order?`,
      stage: "preview",
    };
  }

  if (/\b(?:swap|replace)\b/.test(lower)) {
    const targetItem =
      cart.items.find((item) =>
        item.name
          .toLowerCase()
          .split(/\s+/)
          .some((word) => word.length > 2 && lower.includes(word)),
      ) ?? cart.items[0];
    if (!targetItem) {
      return { reply: "Your cart is empty — nothing to swap yet.", stage: "clarify" };
    }
    if (!cart.restaurant) {
      return { reply: "I couldn't find the restaurant for this cart.", stage: "answered" };
    }
    const menu = await rt.call("get_menu", { restaurantId: cart.restaurant.id });
    if (!menu.ok) {
      return {
        reply: `I couldn't load the menu to swap that item: ${menu.error.message}`,
        stage: "answered",
      };
    }
    const dishes = ((menu.data.dishes as MenuDishData[] | undefined) ?? []).filter(
      (dish) => dish.allowedForUser && dish.id !== targetItem.dishId,
    );
    const oldDish = ((menu.data.dishes as MenuDishData[] | undefined) ?? []).find(
      (dish) => dish.id === targetItem.dishId,
    );
    const wantLess = /\b(?:less\s+spicy|mild|less\s+spice)\b/i.test(lower);
    const wantMore = /\b(?:more\s+spicy|spicier|hotter)\b/i.test(lower);
    let candidates = dishes;
    if (oldDish && (wantLess || wantMore)) {
      const filtered = dishes.filter((dish) =>
        wantLess ? dish.spiceLevel < oldDish.spiceLevel : dish.spiceLevel > oldDish.spiceLevel,
      );
      if (filtered.length > 0) candidates = filtered;
    }
    if (/\bpaneer\b/i.test(lower)) {
      const paneer = candidates.filter((dish) => /\bpaneer\b/i.test(dish.name));
      if (paneer.length > 0) candidates = paneer;
    }
    if (candidates.length === 0) {
      return {
        reply: "I couldn't find a suitable replacement on that menu. Want me to search other restaurants instead?",
        stage: "clarify",
      };
    }
    candidates.sort(
      (a, b) =>
        b.rating - a.rating ||
        Math.abs(a.price - targetItem.unitPrice) - Math.abs(b.price - targetItem.unitPrice) ||
        a.prepMinutes - b.prepMinutes ||
        a.id.localeCompare(b.id),
    );
    const replacement = candidates[0];
    const swapped = await rt.call("add_to_cart", {
      dishId: replacement.id,
      quantity: targetItem.quantity,
      replaceDishId: targetItem.dishId,
    });
    if (!swapped.ok) {
      return {
        reply: `I couldn't swap that item: ${swapped.error.message}`,
        stage: "answered",
      };
    }
    const preview = await rt.call("preview_order");
    if (!preview.ok) {
      return {
        reply: `Swapped in ${replacement.name}, but couldn't preview: ${preview.error.message}`,
        stage: "answered",
      };
    }
    return {
      reply: `Swapped ${targetItem.name} for ${replacement.name}.\n\n${previewSummary(preview.data)}\n\nShall I place the order?`,
      stage: "preview",
    };
  }

  if (/\b(?:remove|delete|drop)\b/.test(lower)) {
    const target =
      cart.items.find((item) =>
        item.name
          .toLowerCase()
          .split(/\s+/)
          .some((word) => word.length > 2 && lower.includes(word)),
      ) ?? (cart.items.length === 1 ? cart.items[0] : null);
    if (!target) {
      return {
        reply: "Which item should I remove from your cart?",
        stage: "clarify",
      };
    }
    await rt.call("add_to_cart", { dishId: target.dishId, quantity: 0 });
    const updated = await rt.ensureCart();
    if (updated.items.length === 0) {
      return { reply: `Removed ${target.name}. Your cart is now empty.`, stage: "answered" };
    }
    const preview = await rt.call("preview_order");
    if (!preview.ok) {
      return { reply: `Removed ${target.name}.`, stage: "answered" };
    }
    return {
      reply: `Removed ${target.name}.\n\n${previewSummary(preview.data)}\n\nShall I place the order?`,
      stage: "preview",
    };
  }

  return null;
}

export async function runRulesTurn(
  context: ToolContext,
  messages: AgentMessage[],
  emit?: (event: AgentEvent) => void,
): Promise<AgentResult> {
  const rt = new TurnRuntime(context, emit);
  const lastUser = [...messages].reverse().find((message) => message.role === "user")?.content ?? "";
  const previousAssistant =
    [...messages]
      .slice(0, -1)
      .reverse()
      .find((message) => message.role === "assistant")?.content ?? "";
  const text = lastUser.trim();
  const lower = text.toLowerCase();

  const finish = (
    outcome: { reply: string; stage: AgentStage },
  ): AgentResult => ({
    reply: outcome.reply,
    stage: outcome.stage,
    toolCalls: rt.traces,
    cart: rt.cart,
    order: rt.order,
    mode: "rules",
    ...(rt.usage ? { usage: rt.usage } : {}),
    latencyMs: 0,
  });

  if (!text) {
    return finish({
      reply: "What would you like to order? Tell me a dish, cuisine, or budget.",
      stage: "clarify",
    });
  }

  if (GREETING_RE.test(lower)) {
    return finish({
      reply: `Hi ${context.profile.city} diner! What are you in the mood for today — a dish, cuisine, or budget?`,
      stage: "clarify",
    });
  }

  if (THANKS_RE.test(lower)) {
    return finish({ reply: "Happy to help!", stage: "answered" });
  }

  if (isAffirmative(text)) {
    return finish(await handleAffirmative(rt, previousAssistant));
  }

  if (/\b(?:track|status)\b/.test(lower) && /\border\b/.test(lower)) {
    return finish(await handleTrack(rt));
  }
  if (/\bwhere is my order\b/.test(lower)) {
    return finish(await handleTrack(rt));
  }

  if (/\bcancel\b/.test(lower) && /\border\b/.test(lower)) {
    return finish(await handleCancel(rt));
  }

  const pending = await getPendingConfirmation(context.userId);
  if (isNegative(text) && pending) {
    return finish({
      reply: "Okay, I won't place it. Your cart is saved if you want to change anything.",
      stage: "answered",
    });
  }
  if (isNegative(text)) {
    return finish({ reply: "Okay. Tell me what you'd like to do next.", stage: "answered" });
  }

  const cart = await rt.ensureCart();

  if (cart.items.length > 0) {
    const editOutcome = await handleCartEdit(rt, cart, text);
    if (editOutcome) return finish(editOutcome);
  }

  if (/^\s*make (?:it|them)\b/i.test(text) && cart.items.length === 0) {
    return finish({
      reply: "Your cart is empty — what would you like me to make two of?",
      stage: "clarify",
    });
  }

  const restaurantMatch = await findRestaurantMatch(text, context.profile);
  if (restaurantMatch) {
    const parsed = parseRequest(text, context.profile, restaurantMatch.tokens);
    if (!parsed.actionable && parsed.originalTokens.length === 0 && parsed.mentionedAllergens.length === 0) {
      return finish({
        reply: `What would you like from ${restaurantMatch.name}? Tell me a dish or budget.`,
        stage: "clarify",
      });
    }
    const menuResult = await rt.call("get_menu", { restaurantId: restaurantMatch.id });
    if (!menuResult.ok) {
      return finish({
        reply: `I couldn't load ${restaurantMatch.name}: ${menuResult.error.message}`,
        stage: "answered",
      });
    }
    const restaurant = menuResult.data.restaurant as {
      id: string;
      name: string;
      cuisine: string;
      isOpen: boolean;
    };
    if (!restaurant.isOpen) {
      return finish({
        reply: `${restaurant.name} is currently closed, so I can't order from there. Want me to find an open alternative?`,
        stage: "clarify",
      });
    }
    const allDishes = (menuResult.data.dishes as MenuDishData[] | undefined) ?? [];
    const allowed = allDishes.filter((dish) => dish.allowedForUser);
    if (allowed.length === 0) {
      return finish({
        reply: `I couldn't find any dishes at ${restaurant.name} that fit your diet and allergens. Want me to suggest another restaurant?`,
        stage: "refused",
      });
    }
    const queryTokens = parsed.tokens.length > 0 ? parsed.tokens : [];
    const scored = allowed.map((dish) => {
      let score = 0;
      for (const token of queryTokens) {
        if (dish.name.toLowerCase().includes(token)) score += 3;
      }
      score += dish.rating;
      if (parsed.spicy === "spicy") score += dish.spiceLevel;
      if (parsed.spicy === "mild" || parsed.light) score -= dish.spiceLevel;
      return { dish, score };
    });
    const hasQueryMatch = queryTokens.length > 0 && scored.some((entry) => entry.score > dishBaseScore(entry.dish, parsed));
    const pool = hasQueryMatch
      ? scored.filter((entry) => entry.score > dishBaseScore(entry.dish, parsed))
      : scored;
    pool.sort(
      (a, b) =>
        b.score - a.score ||
        b.dish.rating - a.dish.rating ||
        a.dish.prepMinutes - b.dish.prepMinutes ||
        a.dish.price - b.dish.price ||
        a.dish.id.localeCompare(b.dish.id),
    );
    const chosen = pool[0]?.dish;
    if (!chosen) {
      return finish({
        reply: `I couldn't find a dish matching that at ${restaurant.name}. Want me to search other restaurants?`,
        stage: "clarify",
      });
    }
    if (parsed.maxTotal !== null && chosen.price * parsed.quantity > parsed.maxTotal) {
      return finish({
        reply: `The matching dish at ${restaurant.name} is ${money(chosen.price)} each, above your ${money(parsed.maxTotal)} budget. Want me to look elsewhere?`,
        stage: "clarify",
      });
    }
    const prefixParts: string[] = [];
    if (parsed.mentionedAllergens.length > 0) {
      prefixParts.push(
        `I've kept ${parsed.mentionedAllergens.join(", ")} out of your order.`,
      );
    }
    prefixParts.push(`From ${restaurant.name}, I picked ${chosen.name}.`);
    const outcome = await addAndPreview(rt, chosen.id, parsed.quantity, {
      prefix: prefixParts.join(" "),
      stage: parsed.mentionedAllergens.length > 0 ? "alternative" : "preview",
    });
    return finish(outcome);
  }

  const parsed = parseRequest(text, context.profile, []);
  if (!parsed.actionable) {
    return finish({
      reply:
        "What are you in the mood for? Tell me a cuisine, dish, budget, or how quickly you need it and I'll find something that fits your profile.",
      stage: "clarify",
    });
  }

  const { candidates, relaxedCuisine, relaxedBudget, categoryMissed } = await searchCandidates(
    rt,
    parsed,
    parsed.tokens,
  );

  const blockedMatches = await findBlockedMatches(context.profile, parsed.originalTokens);
  const hasBlockedForRequested =
    blockedMatches.length > 0 ||
    (parsed.mentionedAllergens.length > 0 && parsed.allergenTriggerTokens.length > 0);

  if (relaxedBudget && candidates.length > 0) {
    const offer = await findAlternativeDish(context.profile);
    if (offer) {
      return finish({
        reply: buildOfferReply(
          `I couldn't find anything in ${context.profile.city} within your ${parsed.maxTotal !== null ? money(parsed.maxTotal) : "budget"} budget that fits your profile.`,
          offer,
        ),
        stage: "clarify",
      });
    }
  }

  if (categoryMissed || candidates.length === 0) {
    if (blockedMatches.length > 0 || parsed.mentionedAllergens.length > 0) {
      const allergenText =
        parsed.mentionedAllergens.length > 0
          ? parsed.mentionedAllergens.join(", ")
          : blockedMatches.find((match) => match.allergen)?.allergen ?? "your profile";
      const offer = await findAlternativeDish(context.profile, {
        ...(parsed.maxTotal !== null ? { maxPrice: parsed.maxTotal } : {}),
      });
      if (offer) {
        return finish({
          reply: buildOfferReply(
            `I can't order that because it conflicts with ${allergenText}.`,
            offer,
          ),
          stage: "clarify",
        });
      }
      return finish({
        reply: `I can't order that because it conflicts with ${allergenText}. Want me to suggest a safe alternative instead?`,
        stage: "refused",
      });
    }
    if (categoryMissed) {
      const category = parsed.categoryTokens[0] ?? "that";
      const budgetPart =
        parsed.maxTotal !== null ? ` within your ${money(parsed.maxTotal)} budget` : "";
      const offer = await findAlternativeDish(context.profile, {});
      if (offer) {
        const overBudget =
          parsed.maxTotal !== null && offer.price > parsed.maxTotal;
        let reason = `I couldn't find any ${category} in ${context.profile.city} that fits your profile${budgetPart}`;
        if (overBudget) {
          reason += `; the cheapest compatible option is ${money(offer.price)}, above your budget`;
        }
        reason += ".";
        return finish({
          reply: buildOfferReply(reason, offer),
          stage: "clarify",
        });
      }
      return finish({
        reply: `I couldn't find any ${category} in ${context.profile.city} that fits your profile${budgetPart}. Want to try a different budget or dish?`,
        stage: "clarify",
      });
    }
    return finish({
      reply:
        "I couldn't find an open restaurant matching that within your profile and filters. Want to try a different cuisine or a higher budget?",
      stage: "clarify",
    });
  }

  let chosen = candidates[0];
  if (parsed.maxTotal !== null) {
    const affordable = candidates.find(
      (candidate) => candidate.dish.price * parsed.quantity <= parsed.maxTotal!,
    );
    if (affordable) chosen = affordable;
  }

  const unavailableNote =
    relaxedCuisine || (parsed.mentionedAllergens.length > 0 && hasBlockedForRequested);
  const prefixParts: string[] = [];
  if (parsed.mentionedAllergens.length > 0) {
    prefixParts.push(`I've kept ${parsed.mentionedAllergens.join(", ")} out of your order.`);
  }
  if (hasBlockedForRequested && blockedMatches.length > 0) {
    const top = blockedMatches[0];
    const reason = top.allergen ?? parsed.mentionedAllergens[0] ?? "your profile";
    prefixParts.push(
      `${top.name} isn't safe for you (${reason}), so I picked a compatible alternative.`,
    );
  } else if (relaxedCuisine) {
    prefixParts.push(
      `I couldn't find an open ${parsed.cuisine} option within your filters, so here's a compatible alternative.`,
    );
  }
  prefixParts.push(`I picked ${chosen.dish.name} from ${chosen.restaurant.name}.`);

  const stage: AgentStage =
    parsed.mentionedAllergens.length > 0 ||
    hasBlockedForRequested ||
    unavailableNote
      ? "alternative"
      : "preview";

  const outcome = await addAndPreview(rt, chosen.dish.id, parsed.quantity, {
    prefix: prefixParts.join(" "),
    stage,
  });
  return finish(outcome);
}

function dishBaseScore(dish: MenuDishData, parsed: ParsedRequest): number {
  let score = dish.rating;
  if (parsed.spicy === "spicy") score += dish.spiceLevel;
  if (parsed.spicy === "mild" || parsed.light) score -= dish.spiceLevel;
  return score;
}
