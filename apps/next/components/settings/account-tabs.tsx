"use client";

import NextLink from "next/link";
import { usePathname } from "next/navigation";
import { Tab, Tabs } from "@mui/material";
import { PageHeader } from "@/components/page-header";

export const ACCOUNT_TABS = [
  { href: "/account/settings", label: "Profile" },
  { href: "/account/secrets", label: "Secrets" },
] as const;

/**
 * The Account page header and its URL tabs: Profile (username) and Secrets
 * (saved API keys and user secrets). Every tab changes the URL.
 */
export function AccountTabs() {
  const pathname = usePathname();
  const current =
    ACCOUNT_TABS.find((tab) => pathname.startsWith(tab.href))?.href ??
    ACCOUNT_TABS[0].href;

  return (
    <>
      <PageHeader
        title="Account"
        description="Manage your public handle, API keys and secrets."
      />
      <Tabs
        value={current}
        aria-label="Account sections"
        sx={{ borderBottom: 1, borderColor: "divider", mb: 3 }}
      >
        {ACCOUNT_TABS.map((tab) => (
          <Tab
            key={tab.href}
            value={tab.href}
            label={tab.label}
            component={NextLink}
            href={tab.href}
          />
        ))}
      </Tabs>
    </>
  );
}
