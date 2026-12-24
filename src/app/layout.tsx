import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food from any AI assistant, over MCP",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
