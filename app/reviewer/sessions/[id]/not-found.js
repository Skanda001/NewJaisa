import Link from "next/link";

export default function SessionNotFound() {
  return (
    <main className="container">
      <h1>Session Not Found</h1>
      <p>The requested assessment session ID does not exist or is invalid.</p>
      <p style={{ marginTop: "1rem" }}>
        <Link href="/reviewer">Return to TestX Roster</Link>
      </p>
    </main>
  );
}
