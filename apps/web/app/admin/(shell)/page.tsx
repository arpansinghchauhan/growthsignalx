import hi from '../../../i18n/hi.json';

export default function AdminHomePage() {
  return (
    <>
      <h1 className="font-head text-[28px] text-ink">{hi.admin.shell.welcome}</h1>
      <p className="mt-2 text-ink-2">{hi.admin.shell.soon}</p>
    </>
  );
}
