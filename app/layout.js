import "./globals.css";

export const metadata = {
  title: "TestX — Proctored Assessment",
  description: "Timed technical assessment workspace and reviewer audit portal",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
