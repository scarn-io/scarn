import { Divider, Typography } from "@mui/material";

export function SectionHeader({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Divider />
      <Typography
        variant="subtitle2"
        color="text.secondary"
        sx={{ textTransform: "uppercase", letterSpacing: 0.5 }}
      >
        {children}
      </Typography>
    </>
  );
}
