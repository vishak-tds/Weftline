import Link from "next/link";

export default function NotFound() {
  return (
    <div className="sky grid min-h-dvh place-items-center px-6 text-center">
      <title>Page not found</title>
      <div>
        <h1 className="text-4xl font-light">This page does not exist</h1>
        <p className="mt-3">The address may have changed, or the module is not built yet.</p>
        <Link href="/" className="btn btn-line mt-6">
          Go to your home screen
        </Link>
      </div>
    </div>
  );
}
