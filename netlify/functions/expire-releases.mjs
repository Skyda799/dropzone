
import { getStore } from "@netlify/blobs";

export const config = {
  schedule: "0 * * * *"
};

export default async () => {
  try {
    // Inicializar Netlify Blobs durante la ejecución programada.
    const store = getStore("dropzone-releases");

    const now = Date.now();
    const { blobs } = await store.list();

    let deleted = 0;

    for (const blob of blobs) {
      if (blob.key.startsWith("rate-")) {
        const rate = await store.get(blob.key, {
          type: "json"
        });

        if (
          !rate ||
          now - rate.startedAt > 48 * 60 * 60 * 1000
        ) {
          await store.delete(blob.key);
        }

        continue;
      }

      const release = await store.get(blob.key, {
        type: "json"
      });

      if (
        !release ||
        !release.expiresAt ||
        now >= new Date(release.expiresAt).getTime()
      ) {
        await store.delete(blob.key);
        deleted++;
      }
    }

    console.log(
      `DROPZONE expiry cleanup: ${deleted} promociones eliminadas.`
    );

  } catch (error) {
    console.error("DROPZONE expiry cleanup error:", error);
    throw error;
  }
};
