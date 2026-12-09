import type { Metadata } from "next";
import { Bricolage_Grotesque, Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/hooks/use-auth";
import ErrorBoundary from "@/components/error-boundary";

// Identidade Arteli: Geist no texto, Bricolage Grotesque nos títulos, Geist Mono em etiquetas
const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
});

const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  weight: ["600", "800"],
  variable: "--font-bricolage",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

export const metadata: Metadata = {
  title: "SaaS Financeiro",
  description: "Gestão financeira inteligente",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" suppressHydrationWarning className={`${geist.variable} ${bricolage.variable} ${geistMono.variable}`}>
      <body className="font-sans bg-background text-foreground min-h-screen relative overflow-x-hidden antialiased">
        <div className="relative z-10">
          <ErrorBoundary>
            <AuthProvider>
              {children}
            </AuthProvider>
          </ErrorBoundary>
        </div>
      </body>
    </html>
  );
}
