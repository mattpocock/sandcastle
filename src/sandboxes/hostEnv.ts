/**
 * The host environment variables each sandbox provider reads, keyed by
 * provider: directly (Cloudflare, Sprites, Vercel) or through its SDK (Daytona, E2B,
 * Modal, and Vercel's OIDC token). The single list of them, so the docs can
 * be checked to cover every one.
 */
export const SANDBOX_PROVIDER_HOST_ENV = {
  cloudflare: ["CLOUDFLARE_SANDBOX_URL", "CLOUDFLARE_SANDBOX_TOKEN"],
  daytona: ["DAYTONA_API_KEY", "DAYTONA_API_URL", "DAYTONA_TARGET"],
  e2b: ["E2B_API_KEY", "E2B_DOMAIN"],
  modal: ["MODAL_TOKEN_ID", "MODAL_TOKEN_SECRET", "MODAL_ENVIRONMENT"],
  sprites: ["SPRITES_TOKEN", "SPRITE_TOKEN"],
  vercel: [
    "VERCEL_TOKEN",
    "VERCEL_TEAM_ID",
    "VERCEL_PROJECT_ID",
    "VERCEL_OIDC_TOKEN",
  ],
} as const;
