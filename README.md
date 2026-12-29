# Casa a la Vista — web

Sitio web y panel de propiedades de **Casa a la Vista**.

- Web: <https://lauracasavista.github.io/>
- Panel: <https://lauracasavista.github.io/panel/>

## Cambiar el catálogo

Lo normal es entrar al panel con la cuenta de administración y guardar los
cambios desde ahí. Al guardar, la Function `panel-github` de Appwrite hace el
commit en este repositorio, actualiza el catálogo y las fotos del bucket
`inmobiliaria-publica`, y GitHub Actions regenera y publica las páginas.

Si se edita a mano `datos/inmuebles.json`, después hay que ejecutar:

```bash
node herramientas/generar.mjs
```

y subir el cambio a `main`. El flujo `.github/workflows/publicar.yml` prueba,
genera y publica el sitio solo.

## Datos y configuración

- `datos/config.json`: marca, contacto, sitio y datos públicos de Appwrite.
- `datos/inmuebles.json`: catálogo versionado.
- `datos/fotos/`: fotos originales y versiones de 640 px.
- `web/`: plantillas, estilos y scripts del sitio y del panel.
- `herramientas/`: generador, validador y pruebas.

## Appwrite

Proyecto: `Casa a la Vista` (`6b3324a9001f426188ec`, región `nyc`).
Functions: `panel-github` y `borrar-cuenta`.
Bucket público: `inmobiliaria-publica` (lectura abierta).

El contenido actual es de demostración hasta que se carguen los inmuebles,
fotos y textos reales.
