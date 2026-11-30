import { getStore } from "@netlify/blobs";
import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual
} from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);

const sha = v =>
  createHash("sha256").update(String(v)).digest("hex");

const json = (status, data) =>
  new Response(status === 204 ? null : JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, X-Session-Token",
      "Access-Control-Allow-Methods": "POST, OPTIONS"
    }
  });

const norm = v => String(v || "").trim().toLowerCase();
const validUser = v => /^[a-z0-9._-]{3,20}$/.test(v);

async function createSession(user) {
  const store = getStore("dropzone-auth");
  const token = randomBytes(32).toString("hex");
  const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;

  await store.setJSON(`session-${sha(token)}`, {
    userId: user.id,
    username: user.username,
    expiresAt
  });

  return { token, expiresAt };
}

export async function getSession(token) {
  if (!token || String(token).length < 40) return null;

  const store = getStore("dropzone-auth");
  const key = `session-${sha(token)}`;
  const session = await store.get(key, { type: "json" });

  if (!session || Date.now() >= session.expiresAt) {
    if (session) await store.delete(key);
    return null;
  }

  return session;
}

export default async function handler(request) {
  try {
    if (request.method === "OPTIONS") return json(204, {});
    if (request.method !== "POST") {
      return json(405, { error: "Método no permitido." });
    }

    const store = getStore("dropzone-auth");
    const body = await request.json();

    const action = body.action;
    const username = norm(body.username);
    const password = String(body.password || "");

    if (!validUser(username)) {
      return json(400, {
        error: "El usuario debe tener entre 3 y 20 caracteres: letras, números, punto, guion o guion bajo."
      });
    }

    if (password.length < 6 || password.length > 72) {
      return json(400, {
        error: "La contraseña debe tener entre 6 y 72 caracteres."
      });
    }

    const userKey = `user-${username}`;

    if (action === "register") {
      const existing = await store.get(userKey, { type: "json" });

      if (existing) {
        return json(409, {
          error: "Ese nombre de usuario ya existe. Inicia sesión o elige otro."
        });
      }

      const salt = randomBytes(16).toString("hex");
      const passwordHash = (
        await scrypt(password, salt, 64)
      ).toString("hex");

      const user = {
        id: randomBytes(16).toString("hex"),
        username,
        salt,
        passwordHash,
        createdAt: new Date().toISOString()
      };

      await store.setJSON(userKey, user);

      const session = await createSession(user);

      return json(201, {
        ok: true,
        username,
        sessionToken: session.token,
        expiresAt: session.expiresAt
      });
    }

    if (action === "login") {
      const user = await store.get(userKey, { type: "json" });

      if (!user) {
        return json(401, {
          error: "Usuario o contraseña incorrectos."
        });
      }

      const candidate = Buffer.from(
        await scrypt(password, user.salt, 64)
      );

      const expected = Buffer.from(user.passwordHash, "hex");

      if (
        candidate.length !== expected.length ||
        !timingSafeEqual(candidate, expected)
      ) {
        return json(401, {
          error: "Usuario o contraseña incorrectos."
        });
      }

      const session = await createSession(user);

      return json(200, {
        ok: true,
        username: user.username,
        sessionToken: session.token,
        expiresAt: session.expiresAt
      });
    }

    return json(400, { error: "Acción no válida." });

  } catch (error) {
    console.error("DROPZONE auth error:", error);

    return json(500, {
      error: "No se pudo completar la operación. Inténtalo de nuevo."
    });
  }
}
