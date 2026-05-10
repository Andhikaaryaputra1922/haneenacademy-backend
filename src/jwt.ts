import { SignJWT, jwtVerify } from "jose";

export const COOKIE_NAME = "lms_token";

export type AuthPayload = {
  uid: string;
  role: string;
};

const encoder = new TextEncoder();

function getSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("Missing JWT_SECRET");
  return secret;
}

export async function signJwt(payload: AuthPayload) {
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(encoder.encode(getSecret()));
}

export async function verifyJwt(token: string): Promise<AuthPayload> {
  const { payload } = await jwtVerify<AuthPayload>(token, encoder.encode(getSecret()), {
    algorithms: ["HS256"],
  });
  if (!payload?.uid || !payload?.role) throw new Error("Invalid token");
  return { uid: payload.uid, role: payload.role };
}
