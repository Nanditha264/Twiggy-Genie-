import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  DIET_TYPES,
  SUPPORTED_CITIES,
  type DietType,
  type SupportedCity,
} from "@twiggy/shared-types";
import { useAuth } from "../contexts/AuthContext";
import { parseErrorMessage } from "../lib/api-client";
import { DIET_LABELS, KNOWN_ALLERGENS } from "../services/api";
import { Alert } from "../components/ui/Alert";
import { Button } from "../components/ui/Button";

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState<SupportedCity>("Bengaluru");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [defaultBudget, setDefaultBudget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const toggleAllergen = (nameToToggle: string) => {
    setAllergens((prev) =>
      prev.includes(nameToToggle)
        ? prev.filter((item) => item !== nameToToggle)
        : [...prev, nameToToggle],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError("Please enter your name.");
      return;
    }
    if (!email.trim()) {
      setError("Please enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }

    let parsedBudget: number | undefined;
    if (defaultBudget.trim()) {
      const n = Number(defaultBudget);
      if (!Number.isFinite(n) || n <= 0) {
        setError("Default budget must be a positive number.");
        return;
      }
      parsedBudget = n;
    }

    setSubmitting(true);
    try {
      await register({
        name: name.trim(),
        email: email.trim(),
        password,
        city,
        diet,
        allergens,
        ...(parsedBudget !== undefined ? { defaultBudget: parsedBudget } : {}),
      });
      navigate("/chat", { replace: true });
    } catch (err) {
      setError(parseErrorMessage(err, "Unable to create your account."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <div className="rounded-3xl border border-stone-200 bg-white p-7 shadow-sm">
        <div className="mb-6">
          <h1 className="font-display text-2xl font-bold text-ink-900">Create your account</h1>
          <p className="mt-1 text-sm text-ink-500">
            Your dietary preferences and allergen exclusions are enforced on every order by our
            backend.
          </p>
        </div>

        {error && (
          <Alert tone="error" className="mb-4">
            {error}
          </Alert>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="reg-name" className="mb-1 block text-sm font-medium text-ink-900">
                Full name
              </label>
              <input
                id="reg-name"
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Aarav Mehta"
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="reg-email" className="mb-1 block text-sm font-medium text-ink-900">
                Email address
              </label>
              <input
                id="reg-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="reg-password" className="mb-1 block text-sm font-medium text-ink-900">
                Password
              </label>
              <input
                id="reg-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="reg-budget" className="mb-1 block text-sm font-medium text-ink-900">
                Default budget (₹, optional)
              </label>
              <input
                id="reg-budget"
                type="number"
                min={1}
                step="1"
                value={defaultBudget}
                onChange={(e) => setDefaultBudget(e.target.value)}
                placeholder="e.g. 500"
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="reg-city" className="mb-1 block text-sm font-medium text-ink-900">
                City
              </label>
              <select
                id="reg-city"
                value={city}
                onChange={(e) => setCity(e.target.value as SupportedCity)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
              >
                {SUPPORTED_CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="reg-diet" className="mb-1 block text-sm font-medium text-ink-900">
                Dietary preference
              </label>
              <select
                id="reg-diet"
                value={diet}
                onChange={(e) => setDiet(e.target.value as DietType)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
              >
                {DIET_TYPES.map((d) => (
                  <option key={d} value={d}>
                    {DIET_LABELS[d]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <fieldset>
            <legend className="mb-2 text-sm font-medium text-ink-900">
              Allergens to exclude (optional)
            </legend>
            <div className="flex flex-wrap gap-2">
              {KNOWN_ALLERGENS.map((allergen) => {
                const selected = allergens.includes(allergen);
                return (
                  <button
                    key={allergen}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleAllergen(allergen)}
                    className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                      selected
                        ? "border-brand-600 bg-brand-600 text-white"
                        : "border-stone-300 bg-white text-ink-700 hover:border-brand-400"
                    }`}
                  >
                    {allergen.replace("_", " ")}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <Button type="submit" loading={submitting} size="lg" className="w-full">
            Create account
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-ink-500">
          Already have an account?{" "}
          <Link to="/login" className="font-semibold text-brand-600 hover:text-brand-700">
            Log in
          </Link>
        </p>
      </div>
    </div>
  );
}
