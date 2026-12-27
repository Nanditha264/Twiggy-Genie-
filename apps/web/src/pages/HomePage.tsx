import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  ShieldCheck,
  Sparkles,
  UtensilsCrossed,
} from "lucide-react";
import type { HealthCheckData } from "@twiggy/shared-types";
import { fetchApiHealth } from "../services/api";
import { useAuth } from "../contexts/AuthContext";
import { Badge } from "../components/ui/Badge";

export function HomePage() {
  const { isAuthenticated } = useAuth();
  const [health, setHealth] = useState<HealthCheckData | null>(null);
  const [apiOffline, setApiOffline] = useState(false);

  useEffect(() => {
    let active = true;
    fetchApiHealth()
      .then((data) => {
        if (active) {
          setHealth(data);
          setApiOffline(false);
        }
      })
      .catch(() => {
        if (active) setApiOffline(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const features = [
    {
      icon: Sparkles,
      title: "Natural-language ordering",
      description:
        "Ask for spicy vegetarian food under ₹300, Jain-friendly dinners, or quick deliveries in plain English.",
    },
    {
      icon: ShieldCheck,
      title: "Backend-enforced safety",
      description:
        "Your dietary profile and allergen exclusions are validated deterministically by PostgreSQL and our Commerce API.",
    },
    {
      icon: CheckCircle2,
      title: "Explicit confirmation flow",
      description:
        "Every order starts with a live preview and single-use server confirmation ID — including extra checks above ₹2,000.",
    },
    {
      icon: Clock,
      title: "Live order lifecycle",
      description:
        "Track orders cleanly from PLACED through ACCEPTED, PREPARING, OUT_FOR_DELIVERY, and DELIVERED.",
    },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-20">
      <section className="grid items-center gap-12 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Badge tone="brand">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Powered by Twiggy MCP &amp; Commerce API
            </Badge>
            {health && <Badge tone="success">API online</Badge>}
            {apiOffline && <Badge tone="warn">API unreachable</Badge>}
          </div>

          <h1 className="font-display text-4xl font-bold tracking-tight text-ink-900 sm:text-5xl lg:text-6xl">
            Tell us what you’re craving.{" "}
            <span className="text-brand-600">We’ll handle it safely.</span>
          </h1>
          <p className="mt-5 max-w-2xl text-base leading-relaxed text-ink-700 sm:text-lg">
            Twiggy Genie pairs conversational food discovery with strict backend dietary, allergen,
            budget, and single-use order confirmation guarantees across six cities.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              to={isAuthenticated ? "/chat" : "/register"}
              className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              {isAuthenticated ? "Open Genie Chat" : "Create your profile"}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            {!isAuthenticated && (
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-xl border border-stone-300 bg-white px-6 py-3 text-sm font-semibold text-ink-900 transition-colors hover:bg-stone-50"
              >
                Log in
              </Link>
            )}
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-3xl border border-stone-200 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2.5 border-b border-stone-100 pb-4">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <UtensilsCrossed className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-semibold text-ink-900">Sample Genie conversation</p>
                <p className="text-xs text-ink-500">
                  Illustrative flow — live results require login
                </p>
              </div>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-brand-600 px-4 py-2.5 text-white">
                Find spicy vegetarian food under ₹300 without peanuts.
              </div>
              <div className="max-w-[90%] rounded-2xl rounded-tl-sm bg-stone-100 px-4 py-2.5 text-ink-900">
                I’ll check open restaurants in your city using your saved diet and allergen
                restrictions, then ask before placing any order.
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Badge tone="veg">Veg verified</Badge>
                <Badge tone="warn">Peanut excluded</Badge>
                <Badge tone="neutral">Preview required</Badge>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="mt-16 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {features.map((feat) => {
          const Icon = feat.icon;
          return (
            <div
              key={feat.title}
              className="rounded-2xl border border-stone-200/80 bg-white p-5 shadow-xs"
            >
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-base font-semibold text-ink-900">{feat.title}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-500">{feat.description}</p>
            </div>
          );
        })}
      </section>
    </div>
  );
}
