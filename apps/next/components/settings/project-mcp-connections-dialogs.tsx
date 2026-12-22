"use client";

import { Link } from "@mui/material";

/** Where to remove Scarn's access on service `label`'s side. */
export function ProviderRemovalLink({
  href,
  label,
}: {
  href: string;
  label: string;
}) {
  return (
    <>
      To make sure Scarn no longer has access, remove it in{" "}
      <Link href={href} target="_blank" rel="noreferrer">
        {label}&apos;s connections settings
      </Link>
      .
    </>
  );
}
