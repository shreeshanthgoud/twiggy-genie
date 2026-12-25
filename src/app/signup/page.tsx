"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ALLERGENS, CITIES, DIETS, apiError, setToken } from "@/lib/clientApi";

export default function SignupPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState<(typeof DIETS)[number]>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [addressText, setAddressText] = useState("");
  const [defaultBudget, setDefaultBudget] = useState("500");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function toggleAllergen(value: string) {
    setAllergens((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value],
    );
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const budget = Number.parseInt(defaultBudget, 10);
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          ...(name.trim() ? { name: name.trim() } : {}),
          city,
          diet,
          allergens,
          ...(addressText.trim() ? { addressText: addressText.trim() } : {}),
          defaultBudget: Number.isFinite(budget) && budget >= 0 ? budget : 500,
        }),
      });
      if (!response.ok) {
        setError(await apiError(response));
        return;
      }
      const body = (await response.json()) as { token: string };
      setToken(body.token);
      router.push("/");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="page-shell">
      <section className="card auth-card">
        <h1>Create your account</h1>
        <p className="sub">
          Tell us your diet and allergens so the Genie never suggests anything unsafe.
        </p>
        {error ? <div className="notice error">{error}</div> : null}
        <form onSubmit={onSubmit}>
          <div className="field-row">
            <div className="field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="password">Password (min 8 chars)</label>
              <input
                id="password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="name">Name</label>
              <input
                id="name"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="city">City</label>
              <select
                id="city"
                value={city}
                onChange={(event) => setCity(event.target.value)}
              >
                {CITIES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="diet">Diet</label>
              <select
                id="diet"
                value={diet}
                onChange={(event) =>
                  setDiet(event.target.value as (typeof DIETS)[number])
                }
              >
                {DIETS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="budget">Default budget (₹)</label>
              <input
                id="budget"
                type="number"
                min={0}
                value={defaultBudget}
                onChange={(event) => setDefaultBudget(event.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="address">Delivery address (optional)</label>
            <input
              id="address"
              type="text"
              value={addressText}
              onChange={(event) => setAddressText(event.target.value)}
            />
          </div>
          <div className="field">
            <label>Allergens to avoid</label>
            <div className="checks">
              {ALLERGENS.map((allergen) => (
                <label key={allergen}>
                  <input
                    type="checkbox"
                    checked={allergens.includes(allergen)}
                    onChange={() => toggleAllergen(allergen)}
                  />
                  {allergen}
                </label>
              ))}
            </div>
          </div>
          <div className="form-actions">
            <button className="button" type="submit" disabled={submitting}>
              {submitting ? "Creating account…" : "Sign up"}
            </button>
            <span className="muted">
              Already registered? <Link href="/login">Log in</Link>
            </span>
          </div>
        </form>
      </section>
    </main>
  );
}
