# Panel de ventas Vaiyo

La ruta `/admin/ventas` abre el panel de ventas manuales, principalmente de WhatsApp. Usa Supabase Auth y PostgreSQL. Los pedidos de la tienda, D1 y el pago existente siguen su circuito habitual.

El identificador de acceso puede ser el correo autorizado o el usuario `aguavaiyo.111`. El Worker resuelve este alias con el secreto `VAIYO_ALIAS_EMAIL`. El correo sigue disponible para recibir un enlace de acceso.

El panel se compila por separado. Desde `sales-panel`, ejecuta `npm ci`, `npm test` y `npm run build`. La compilación actualiza `public/admin/ventas/assets/app.js`. Los estilos, HTML, iconos y archivos de instalación están en `public/admin/ventas`.

Aplica las migraciones de `supabase/migrations` en un proyecto dedicado. Desactiva las inscripciones públicas y asigna el primer administrador desde el panel de Supabase después de crear su cuenta de Auth. Configura como destino autorizado del enlace de correo la URL HTTPS canónica del panel, con `/admin/ventas/` en Cloudflare. Los permisos sobre los datos se verifican en PostgreSQL.

El catálogo inicial usa los precios públicos de esta tienda. Confirma en Configuración los precios de WhatsApp antes de la primera jornada si son distintos.
