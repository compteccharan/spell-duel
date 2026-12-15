import type { AuthConfig } from "convex/server";

/**
 * WorkOS AuthKit custom JWT providers.
 * WORKOS_CLIENT_ID is set on the Convex deployment (dev + prod).
 * @see https://docs.convex.dev/auth/authkit
 */
const clientId = process.env.WORKOS_CLIENT_ID;

if (!clientId) {
  throw new Error("WORKOS_CLIENT_ID is not set on this Convex deployment");
}

export default {
  providers: [
    {
      type: "customJwt",
      issuer: "https://api.workos.com/",
      algorithm: "RS256",
      jwks: `https://api.workos.com/sso/jwks/${clientId}`,
      applicationID: clientId,
    },
    {
      type: "customJwt",
      issuer: `https://api.workos.com/user_management/${clientId}`,
      algorithm: "RS256",
      jwks: `https://api.workos.com/sso/jwks/${clientId}`,
    },
  ],
} satisfies AuthConfig;
