import Link from "next/link";
import { Box, Container, Typography } from "@mui/material";
import { completionView } from "./completion-view";

export default async function ConnectedPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { message, backTo } = completionView(await searchParams);

  return (
    <Container component="main" maxWidth="sm">
      <Box sx={{ py: { xs: 8, sm: 14 } }}>
        <Typography variant="overline" color="text.secondary">
          Scarn · Connections
        </Typography>
        <Typography component="h1" variant="h4" sx={{ mt: 2, mb: 3 }}>
          You can close this tab
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 4 }}>
          {message}
        </Typography>
        <Link href={backTo} prefetch={false}>
          Back to Scarn
        </Link>
      </Box>
    </Container>
  );
}
