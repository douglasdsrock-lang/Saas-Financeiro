import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { AuthProvider } from "@/hooks/use-auth";
import ErrorBoundary from "@/components/error-boundary";
import { ThemeProvider, themeInitScript } from "@/components/theme-provider";
import { Toaster } from "@/components/toast";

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
  applicationName: "Financeiro",
  // iPhone: "Adicionar à Tela de Início" abre como app, sem a barra do Safari
  appleWebApp: { capable: true, title: "Financeiro", statusBarStyle: "black" },
  icons: {
    icon: [{ url: "/app-icon/192", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/app-icon/180", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#0B0B0F",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" suppressHydrationWarning className={`${geist.variable} ${bricolage.variable} ${geistMono.variable}`}>
      <body className="font-sans bg-background text-foreground min-h-screen relative overflow-x-hidden antialiased">
        {/* Aplica o tema salvo antes da página pintar (sem piscar) */}
        <Script id="theme-init" strategy="beforeInteractive">{themeInitScript}</Script>
        <div className="relative z-10">
          <ErrorBoundary>
            <ThemeProvider>
              <AuthProvider>
                {children}
              </AuthProvider>
              <Toaster />
            </ThemeProvider>
          </ErrorBoundary>
        </div>
      </body>
    </html>
  );
}
