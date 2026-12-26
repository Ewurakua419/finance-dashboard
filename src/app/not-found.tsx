import Link from "next/link";

export default function NotFound() {
  return (
    <>
      <h1>Page not found</h1>
      <p className="purpose-note">This page does not exist in the app.</p>
      <p>
        <Link href="/">Go to the overview</Link>
      </p>
    </>
  );
}
