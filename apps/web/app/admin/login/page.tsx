import { LoginForm } from '../../../components/admin/login-form';

export default function AdminLoginPage() {
  return (
    <main className="mx-auto max-w-md px-4 py-14">
      <section className="rounded-card border border-line bg-surface p-6 shadow-card">
        <LoginForm />
      </section>
    </main>
  );
}
