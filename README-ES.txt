DROPZONE — PLATAFORMA PÚBLICA DE PROMOCIONES MUSICALES
Versión 3.0 · Netlify Functions + Netlify Blobs

CUENTAS SIN CORREO
- Registro con nombre de usuario y contraseña; no solicita email.
- Usuario: 3–20 caracteres (letras, números, punto, guion y guion bajo).
- Contraseña: mínimo 6 caracteres. El ejemplo David00 es válido.
- Las contraseñas se guardan como hash scrypt con sal aleatoria; nunca se almacenan en texto plano.
- Sesiones de 30 días. Cerrar sesión no elimina los lanzamientos.
- Cada cuenta solo puede listar, editar y borrar sus propios lanzamientos. Los enlaces públicos solo muestran el lanzamiento publicado.
- Las promociones duran entre 3 y 10 días y caducan automáticamente.

IMPORTANTE SOBRE RECUPERACIÓN
No se pide correo ni teléfono, por lo que no existe recuperación automática de contraseña. Si el usuario olvida su contraseña, puede crear otra cuenta con un nombre de usuario diferente. El nombre anterior seguirá reservado y los lanzamientos de la cuenta antigua no se transfieren automáticamente. Si quiere volver a usar el mismo nombre, necesitará recordar la contraseña o solicitar una recuperación administrativa que esta versión no incluye. Recomienda guardar usuario y contraseña en un lugar seguro.

PRIVACIDAD Y SEGURIDAD
- Los endpoints de listado, creación, edición y eliminación requieren una sesión válida.
- La función del servidor comprueba el identificador de cuenta propietario antes de modificar o borrar.
- Los enlaces públicos no exponen el identificador de cuenta ni los datos de autenticación.
- El nombre de usuario no es secreto; la contraseña sí. No reutilices una contraseña importante.
- No existe correo de verificación ni recuperación. Cualquiera puede registrar un nombre disponible; por ello no se debe usar el nombre de otra persona como prueba de identidad.

CÓMO PUBLICAR EN NETLIFY
1. Descomprime el ZIP.
2. Sube TODOS los archivos y carpetas a GitHub.
3. En Netlify: Add new site → Import an existing project y conecta el repositorio.
4. Build command vacío; Publish directory: .
5. Netlify instalará @netlify/blobs según package.json y detectará las funciones.
6. Despliega. Netlify Functions y Blobs deben estar habilitados.

NOTAS
- No basta con arrastrar el ZIP a Netlify Drop: se necesitan Netlify Functions y Netlify Blobs.
- Las promociones son públicas durante su vigencia; solo su propietario puede administrarlas.
- La portada debe ser ligera (máximo aproximado 3 MB).
- La limpieza programada elimina promociones vencidas cada hora; el enlace público deja de entregar datos inmediatamente al vencer.
