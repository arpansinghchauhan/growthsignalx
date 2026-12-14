import hi from '../../i18n/hi.json';

// Placeholder until the public site (Feature006). The text names no brand or city.
export default function HomePage() {
  return (
    <main>
      <h1>{hi.home.title}</h1>
      <p>{hi.home.status}</p>
    </main>
  );
}
