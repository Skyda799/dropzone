import { getStore, connectLambda } from "@netlify/blobs";
import { createHash } from "node:crypto";
import { getSession } from "./auth.mjs";

const json = (statusCode, data) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, X-Session-Token",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS"
  },
  body: JSON.stringify(data)
});

const sha = v =>
  createHash("sha256").update(String(v)).digest("hex");

const getHeader = (event, name) =>
  event.headers?.[name.toLowerCase()] || event.headers?.[name] || "";

const cleanText = (v, max = 180) =>
  String(v ?? "").trim().slice(0, max);

const safeLink = value => {
  const s = cleanText(value, 1200);
  if (!s) return "";

  try {
    const u = new URL(s);
    return ["http:", "https:"].includes(u.protocol)
      ? u.toString()
      : "";
  } catch {
    return "";
  }
};

const safeId = value =>
  cleanText(value, 100)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 90);

const isExpired = r =>
  !r?.expiresAt ||
  Date.now() >= new Date(r.expiresAt).getTime();

const publicRelease = r => {
  if (!r) return null;

  const { ownerId, ownerHash, ...safe } = r;
  return safe;
};

async function requireUser(event) {
  const token = getHeader(event, "x-session-token");
  return await getSession(token);
}

async function checkCreateRate(event, store) {
  const ip =
    getHeader(event, "x-nf-client-connection-ip") || "unknown";

  if (ip === "unknown") return true;

  const key = `rate-${sha(ip).slice(0, 32)}`;
  const now = Date.now();

  const record = await store.get(key, { type: "json" });

  if (!record || now - record.startedAt > 3600000) {
    await store.setJSON(key, {
      startedAt: now,
      count: 1
    });

    return true;
  }

  if (record.count >= 10) return false;

  await store.setJSON(key, {
    ...record,
    count: record.count + 1
  });

  return true;
}

export const handler = async event => {
  let diagnosticStage = "start";
  try {
    if (event.httpMethod === "OPTIONS") {
      return json(204, {});
    }

    // Inicializa Netlify Blobs para esta función en formato Lambda (Functions v1).
    diagnosticStage = "initialize_releases_store";
    connectLambda(event);
    const store = getStore("dropzone-releases");

    const params = new URLSearchParams(
      Object.entries(event.queryStringParameters || {})
    );

    // ==========================================
    // GET: CONSULTAR LANZAMIENTOS
    // ==========================================

    if (event.httpMethod === "GET") {

      // LANZAMIENTOS PRIVADOS DEL USUARIO
      if (params.get("mine") === "1") {
        diagnosticStage = "read_user_session";
        const user = await requireUser(event);

        if (!user) {
          return json(401, {
            error: "Inicia sesión para ver tus lanzamientos."
          });
        }

        diagnosticStage = "list_user_releases";
        const { blobs } = await store.list();
        const mine = [];

        for (const blob of blobs) {
          if (blob.key.startsWith("rate-")) continue;

          diagnosticStage = "read_release_record";
          const r = await store.get(blob.key, {
            type: "json"
          });

          if (!r) continue;

          if (isExpired(r)) {
            await store.delete(blob.key);
            continue;
          }

          if (r.ownerId === user.userId) {
            mine.push(publicRelease(r));
          }
        }

        mine.sort((a, b) =>
          new Date(b.updatedAt) - new Date(a.updatedAt)
        );

        return json(200, {
          releases: mine
        });
      }

      // CONSULTAR LANZAMIENTO PÚBLICO
      const id = safeId(params.get("id"));

      if (!id) {
        return json(400, {
          error: "Falta el identificador del lanzamiento."
        });
      }

      diagnosticStage = "read_public_release";
      const release = await store.get(id, {
        type: "json"
      });

      if (!release) {
        return json(404, {
          error: "Lanzamiento no encontrado."
        });
      }

      if (isExpired(release)) {
        await store.delete(id);

        return json(410, {
          error: "Esta promoción terminó y el enlace caducó."
        });
      }

      return json(200, {
        release: publicRelease(release)
      });
    }

    // ==========================================
    // POST: CREAR O EDITAR LANZAMIENTOS
    // ==========================================

    if (event.httpMethod === "POST") {
      diagnosticStage = "read_user_session_for_save";
      const user = await requireUser(event);

      if (!user) {
        return json(401, {
          error: "Tu sesión venció. Inicia sesión nuevamente."
        });
      }

      let body;

      try {
        body = JSON.parse(event.body || "{}");
      } catch {
        return json(400, {
          error: "El contenido enviado no es válido."
        });
      }

      if (body.action !== "save" || !body.release) {
        return json(400, {
          error: "Solicitud no válida."
        });
      }

      const input = body.release;
      const id = safeId(input.id || input.slug);
      const title = cleanText(input.title, 160);
      const artist = cleanText(input.artist, 120);
      const promoDays = Number(input.promoDays ?? 5);

      if (!id || !title || !artist) {
        return json(400, {
          error: "Completa el título y el nombre del artista."
        });
      }

      if (
        !Number.isInteger(promoDays) ||
        promoDays < 3 ||
        promoDays > 10
      ) {
        return json(400, {
          error: "La promoción debe durar entre 3 y 10 días."
        });
      }

      if (
        typeof input.cover === "string" &&
        input.cover.length > 4500000
      ) {
        return json(413, {
          error: "La portada pesa demasiado. Usa una imagen de menos de 3 MB."
        });
      }

      if (
        input.cover &&
        !/^data:image\/(png|jpeg|webp|gif);base64,/i.test(input.cover)
      ) {
        return json(400, {
          error: "Formato de portada no compatible. Usa JPG, PNG o WEBP."
        });
      }

      diagnosticStage = "check_existing_release";
      const old = await store.get(id, {
        type: "json"
      });

      if (old && old.ownerId !== user.userId) {
        return json(409, {
          error: "Ese identificador ya está ocupado. Cambia el identificador del enlace."
        });
      }

      if (
        !old &&
        !(await checkCreateRate(event, store))
      ) {
        return json(429, {
          error: "Has creado varias promociones recientemente. Espera una hora para publicar otra."
        });
      }

      if (old && isExpired(old)) {
        await store.delete(id);

        return json(410, {
          error: "Esta promoción ya terminó. Crea una nueva para volver a promocionarla."
        });
      }

      const now = new Date();

      let publishedAt = old?.publishedAt || now.toISOString();

      let expiresAt = old?.expiresAt ||
        new Date(
          now.getTime() + promoDays * 86400000
        ).toISOString();

      if (old && Number(old.promoDays) !== promoDays) {
        publishedAt = now.toISOString();

        expiresAt = new Date(
          now.getTime() + promoDays * 86400000
        ).toISOString();
      }

      const allowedTypes = [
        "single",
        "ep",
        "album",
        "mixtape",
        "compilation",
        "reissue"
      ];

      const themes = [
        "light",
        "dark",
        "red",
        "purple",
        "green",
        "blue"
      ];

      const linksIn =
        input.links && typeof input.links === "object"
          ? input.links
          : {};

      const socialsIn =
        input.socials && typeof input.socials === "object"
          ? input.socials
          : {};

      const linkKeys = [
        "spotify",
        "apple",
        "youtube",
        "youtubeMusic",
        "deezer",
        "tidal",
        "amazon",
        "soundcloud",
        "bandcamp"
      ];

      const socialKeys = [
        "instagram",
        "tiktok",
        "youtube",
        "facebook",
        "x",
        "spotify"
      ];

      const links = Object.fromEntries(
        linkKeys
          .map(k => [k, safeLink(linksIn[k])])
          .filter(([, v]) => v)
      );

      const socials = Object.fromEntries(
        socialKeys
          .map(k => [k, safeLink(socialsIn[k])])
          .filter(([, v]) => v)
      );

      // ==========================================
      // DATOS DEL LANZAMIENTO
      // ==========================================

      const release = {
        id,
        slug: id,
        title,
        artist,

        releaseType: allowedTypes.includes(input.releaseType)
          ? input.releaseType
          : "single",

        date: cleanText(input.date, 20),

        description: cleanText(input.description, 1200),

        theme: themes.includes(input.theme)
          ? input.theme
          : "dark",

        cover: input.cover || "",

        flyerFormat: [
          "portrait",
          "story",
          "square"
        ].includes(input.flyerFormat)
          ? input.flyerFormat
          : "portrait",

        flyerSettings: {
          height: Math.max(
            30,
            Math.min(
              52,
              Number(input.flyerSettings?.height) || 42
            )
          ),

          zoom: Math.max(
            100,
            Math.min(
              180,
              Number(input.flyerSettings?.zoom) || 100
            )
          ),

          x: Math.max(
            -50,
            Math.min(
              50,
              Number(input.flyerSettings?.x) || 0
            )
          ),

          y: Math.max(
            -50,
            Math.min(
              50,
              Number(input.flyerSettings?.y) || 0
            )
          )
        },

        links,
        socials,
        promoDays,
        publishedAt,
        expiresAt,

        createdAt: old?.createdAt || now.toISOString(),
        updatedAt: now.toISOString(),

        ownerId: user.userId
      };

      diagnosticStage = "save_release_record";
      await store.setJSON(id, release);

      return json(200, {
        release: publicRelease(release)
      });
    }

    // ==========================================
    // DELETE: ELIMINAR LANZAMIENTOS
    // ==========================================

    if (event.httpMethod === "DELETE") {
      diagnosticStage = "read_user_session_for_delete";
      const user = await requireUser(event);

      if (!user) {
        return json(401, {
          error: "Inicia sesión para eliminar lanzamientos."
        });
      }

      const id = safeId(params.get("id"));

      if (!id) {
        return json(400, {
          error: "Falta el identificador."
        });
      }

      const release = await store.get(id, {
        type: "json"
      });

      if (!release) {
        return json(404, {
          error: "El lanzamiento ya no existe."
        });
      }

      if (release.ownerId !== user.userId) {
        return json(403, {
          error: "No tienes permiso para eliminar este lanzamiento."
        });
      }

      await store.delete(id);

      return json(200, {
        ok: true
      });
    }

    return json(405, {
      error: "Método no permitido."
    });

  } catch (error) {
    // Diagnóstico temporal: no registra tokens, contraseñas ni datos del usuario.
    console.error("DROPZONE releases diagnostic:", {
      stage: diagnosticStage,
      name: error?.name || "Error",
      message: error?.message || String(error),
      stack: error?.stack || ""
    });

    return json(500, {
      error: `Diagnóstico temporal: ${diagnosticStage} — ${error?.message || error?.name || "Error desconocido"}`,
      diagnostic: {
        stage: diagnosticStage,
        name: error?.name || "Error",
        message: error?.message || String(error)
      }
    });
  }
};
      
