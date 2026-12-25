"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ALLERGENS,
  CITIES,
  DIETS,
  type AccountView,
  apiError,
  apiFetch,
  getToken,
  setToken,
} from "@/lib/clientApi";

export default function ProfilePage() {
  const router = useRouter();
  const [account, setAccount] = useState<AccountView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState<(typeof DIETS)[number]>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [addressText, setAddressText] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [defaultBudget, setDefaultBudget] = useState("500");

  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      setError("Please log in to view your profile.");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const response = await apiFetch("/api/profile");
        if (!response.ok) {
          if (response.status === 401) setToken(null);
          if (!cancelled) setError(await apiError(response));
          return;
        }
        const body = (await response.json()) as { user: AccountView };
        if (cancelled) return;
        setAccount(body.user);
        setName(body.user.name ?? "");
        setCity(body.user.city);
        setDiet(body.user.diet);
        setAllergens(body.user.allergens);
        setAddressText(body.user.addressText ?? "");
        setLat(body.user.lat === null ? "" : String(body.user.lat));
        setLng(body.user.lng === null ? "" : String(body.user.lng));
        setDefaultBudget(String(body.user.defaultBudget));
      } catch {
        if (!cancelled) setError("Network error while loading profile.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function toggleAllergen(value: string) {
    setAllergens((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value],
    );
  }

  async function onSave(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    const parsedBud = Number.parseInt(defaultBudget, 10);
    const parsedLat = lat.trim() === "" ? null : Number.parseFloat(lat);
    const parsedLng = lng.trim() === "" ? null : Number.parseFloat(lng);
    if (parsedLat !== null && !Number.isFinite(parsedLat)) {
      setError("Latitude must be a number between -90 and 90.");
      return;
    }
    if (parsedLng !== null && !Number.isFinite(parsedLng)) {
      setError("Longitude must be a number between -180 and 180.");
      return;
    }
    setSaving(true);
    try {
      const response = await apiFetch("/api/profile", {
        method: "PATCH",
        body: JSON.stringify({
          ...(name.trim() ? { name: name.trim() } : {}),
          city,
          diet,
          allergens,
          addressText: addressText.trim() ? addressText.trim() : null,
          lat: parsedLat,
          lng: parsedLng,
          defaultBudget:
            Number.isFinite(parsedBud) && parsedBud >= 0 ? parsedBud : 500,
        }),
      });
      if (!response.ok) {
        setError(await apiError(response));
        return;
      }
      const body = (await response.json()) as { user: AccountView };
      setAccount(body.user);
      setSuccess("Profile saved.");
    } catch {
      setError("Network error while saving profile.");
    } finally {
      setSaving(false);
    }
  }

  async function onLogout() {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Ignore network errors when logging out locally.
    }
    setToken(null);
    router.push("/login");
  }

  if (loading) {
    return (
      <main className="page-shell">
        <section className="card auth-card">
          <p className="muted">Loading profile…</p>
        </section>
      </main>
    );
  }

  if (!account) {
    return (
      <main className="page-shell">
        <section className="card auth-card">
          <h1>Profile</h1>
          <div className="notice error">{error ?? "Please log in to view your profile."}</div>
          <Link className="button" href="/login">
            Log in
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className="page-shell">
      <section className="card auth-card" style={{ maxWidth: 620 }}>
        <h1>Your profile</h1>
        <p className="sub">
          Signed in as {account.email ?? "eval user"}. Diet and allergen settings are enforced on
          every order.
        </p>
        {error ? <div className="notice error">{error}</div> : null}
        {success ? <div className="notice success">{success}</div> : null}
        <form onSubmit={onSave}>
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
            <label htmlFor="address">Delivery address</label>
            <input
              id="address"
              type="text"
              value={addressText}
              onChange={(event) => setAddressText(event.target.value)}
            />
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="lat">Latitude (optional)</label>
              <input
                id="lat"
                type="number"
                step="any"
                value={lat}
                onChange={(event) => setLat(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="lng">Longitude (optional)</label>
              <input
                id="lng"
                type="number"
                step="any"
                value={lng}
                onChange={(event) => setLng(event.target.value)}
              />
            </div>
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
            <button className="button" type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save profile"}
            </button>
            <button className="button secondary" type="button" onClick={onLogout}>
              Log out
            </button>
            <Link href="/">Back to Genie</Link>
          </div>
        </form>
      </section>
    </main>
  );
}
