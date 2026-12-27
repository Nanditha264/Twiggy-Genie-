import { useEffect, useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";
import { DIET_TYPES, SUPPORTED_CITIES, type DietType } from "@twiggy/shared-types";
import { useAuth } from "../contexts/AuthContext";
import { useCart } from "../contexts/CartContext";
import { parseErrorMessage } from "../lib/api-client";
import { DIET_LABELS, KNOWN_ALLERGENS, profileApi } from "../services/api";
import { Alert } from "../components/ui/Alert";
import { Button } from "../components/ui/Button";

export function ProfilePage() {
  const { user, setUser } = useAuth();
  const { refreshCart } = useCart();

  const [name, setName] = useState(user?.name ?? "");
  const [city, setCity] = useState(user?.city ?? "Bengaluru");
  const [diet, setDiet] = useState<DietType>(user?.diet ?? "veg");
  const [allergens, setAllergens] = useState<string[]>(user?.allergens ?? []);
  const [defaultBudget, setDefaultBudget] = useState(
    user?.defaultBudget !== null && user?.defaultBudget !== undefined
      ? String(user.defaultBudget)
      : "",
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(
    null,
  );

  useEffect(() => {
    if (user) {
      setName(user.name);
      setCity(user.city);
      setDiet(user.diet);
      setAllergens(user.allergens);
      setDefaultBudget(user.defaultBudget !== null ? String(user.defaultBudget) : "");
    }
  }, [user]);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!name.trim()) {
      setFeedback({ tone: "error", text: "Name cannot be empty." });
      return;
    }

    let budgetVal: number | null = null;
    if (defaultBudget.trim()) {
      const parsed = Number(defaultBudget);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setFeedback({ tone: "error", text: "Default budget must be a positive number." });
        return;
      }
      budgetVal = parsed;
    }

    setSaving(true);
    try {
      const updated = await profileApi.update({
        name: name.trim(),
        city,
        diet,
        allergens,
        defaultBudget: budgetVal,
      });
      setUser(updated);
      await refreshCart();
      setFeedback({
        tone: "success",
        text: "Profile & food preferences saved. Cart validation has been refreshed.",
      });
    } catch (err) {
      setFeedback({ tone: "error", text: parseErrorMessage(err, "Failed to save preferences.") });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
      <div className="mb-6">
        <h1 className="font-display text-3xl font-bold text-ink-900">Profile &amp; Preferences</h1>
        <p className="mt-1 text-sm text-ink-500">
          Updates are saved in PostgreSQL and enforced across discovery, cart, MCP tools, and Genie
          Chat.
        </p>
      </div>

      <div className="rounded-3xl border border-stone-200 bg-white p-6 shadow-xs sm:p-7">
        <Alert tone="info" className="mb-5">
          <p className="flex items-center gap-1.5 text-xs">
            <ShieldCheck className="h-4 w-4 shrink-0 text-brand-600" />
            The current backend stores your delivery <strong>city</strong> (no separate street
            address field yet). Diet and allergen safety are always enforced server-side.
          </p>
        </Alert>

        {feedback && (
          <Alert tone={feedback.tone} className="mb-5">
            {feedback.text}
          </Alert>
        )}

        <form onSubmit={handleSave} className="space-y-5" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="prof-name" className="mb-1 block text-sm font-medium text-ink-900">
                Full name
              </label>
              <input
                id="prof-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="prof-email" className="mb-1 block text-sm font-medium text-ink-900">
                Email (read-only)
              </label>
              <input
                id="prof-email"
                type="email"
                readOnly
                value={user?.email ?? ""}
                className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-sm text-ink-500"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="prof-city" className="mb-1 block text-sm font-medium text-ink-900">
                City
              </label>
              <select
                id="prof-city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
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
              <label htmlFor="prof-diet" className="mb-1 block text-sm font-medium text-ink-900">
                Diet
              </label>
              <select
                id="prof-diet"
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
            <div>
              <label htmlFor="prof-budget" className="mb-1 block text-sm font-medium text-ink-900">
                Default budget (₹)
              </label>
              <input
                id="prof-budget"
                type="number"
                min={1}
                step="1"
                value={defaultBudget}
                onChange={(e) => setDefaultBudget(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
              />
            </div>
          </div>

          <fieldset>
            <legend className="mb-2 text-sm font-medium text-ink-900">Allergens to exclude</legend>
            <div className="flex flex-wrap gap-2">
              {KNOWN_ALLERGENS.map((allergen) => {
                const selected = allergens.includes(allergen);
                return (
                  <button
                    key={allergen}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleAllergen(allergen)}
                    className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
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

          <div className="flex justify-end pt-2">
            <Button type="submit" loading={saving} size="lg">
              Save preferences
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
