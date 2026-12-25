export const TOKEN_KEY = "twiggy_genie_token";

export type AccountView = {
  id: string;
  email: string | null;
  name: string | null;
  city: string;
  addressText: string | null;
  lat: number | null;
  lng: number | null;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  defaultBudget: number;
  allergens: string[];
};

export type CartItemView = {
  dishId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  prepMinutes: number;
  etaMinutes: number;
  allowedForUser: boolean;
  violations: Array<{ code: string; message: string; allergen?: string }>;
};

export type CartView = {
  cartId: string | null;
  userId: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpen: boolean;
    rating: number;
  } | null;
  restaurantOpen: boolean | null;
  items: CartItemView[];
  itemCount: number;
  subtotal: number;
  total: number;
  requiresAbove2000Confirmation: boolean;
  guardrailsOk: boolean;
  version: number;
};

export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
}

export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getToken();
  return {
    ...(extra ?? {}),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

export async function apiError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: { code?: string; message?: string };
    };
    return body.error?.message ?? body.error?.code ?? `Request failed (${response.status})`;
  } catch {
    return `Request failed (${response.status})`;
  }
}

export async function apiFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(input, {
    ...init,
    headers: authHeaders({
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.headers as Record<string, string> | undefined),
    }),
  });
}
