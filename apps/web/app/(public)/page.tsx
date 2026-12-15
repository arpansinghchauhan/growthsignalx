import hi from '../../i18n/hi.json';

// Placeholder until the public site (Feature006). The text names no brand or city.
export default function HomePage() {
  return (
    <main className="mx-auto max-w-reading px-4 py-14">
      <section className="rounded-card border border-line bg-surface p-6 shadow-card">
        <h1 className="font-head text-[28px] leading-tight text-ink md:text-[44px]">
          {hi.home.title}
        </h1>
        <p className="mt-3 text-ink-2">{hi.home.status}</p>
      </section>
    </main>
  );
}
