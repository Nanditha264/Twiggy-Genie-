import { Link } from "react-router-dom";

export function NotFoundPage() {
  return (
    <section className="mx-auto my-12 max-w-md rounded-2xl border border-stone-200 bg-white p-8 text-center shadow-xs">
      <p className="text-xs font-semibold uppercase tracking-wider text-brand-600">404</p>
      <h1 className="mt-2 font-display text-2xl font-bold text-ink-900">Page not found</h1>
      <p className="mt-2 text-sm text-ink-500">
        The page you are looking for does not exist or may have moved.
      </p>
      <Link
        to="/"
        className="mt-6 inline-block rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white no-underline transition hover:bg-brand-700"
      >
        Back to home
      </Link>
    </section>
  );
}
