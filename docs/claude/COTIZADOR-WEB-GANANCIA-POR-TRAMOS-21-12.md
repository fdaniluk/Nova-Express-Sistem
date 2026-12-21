# Cotizador de la web: ganancia por tramos de peso (21/12/2026)

Felipe pidió que la web cotice con una ganancia distinta según el peso, y cargar
**90 % hasta 20 kg, 85 % de 20 a 50 kg y 80 % de 50 kg para arriba**.

## Cómo quedó

- El tramo se elige por el **peso facturable total del envío** (el mismo que usa el motor).
- Cortes fijos en el código (`CORTES_GANANCIA` en `cotizador-web.service.js`): 20 y 50 kg.
  Son "hasta e inclusive": 20 kg justos van con el primer tramo, 50 kg justos con el segundo.
- En la base (`configuracion_nova`):
  - `web_ganancia_pct` → hasta 20 kg. Es además la que **enciende** el cotizador: vacía = apagado.
  - `web_ganancia_20_50_pct` → más de 20 y hasta 50 kg. Vacía = usa la de hasta 20 kg.
  - `web_ganancia_mas_50_pct` → más de 50 kg. Vacía = usa la de hasta 20 kg.
- Se carga en Configuración → Sistema → "Ganancia cotizador web %" (tres campos), o por
  consola: `cd backend && node scripts/ganancia-web.js 90 85 80` (sin números, solo muestra).
- La web sigue cotizando hasta 100 kg en total y 50 kg por bulto; arriba de eso responde
  "consultanos por WhatsApp". O sea que el tramo de más de 50 kg hoy cubre de 50 a 100 kg.
- `web_cotizaciones.ganancia_pct` guarda la ganancia del tramo que se usó en cada consulta.

## A saber

Justo al pasar un corte el precio puede bajar unos pocos dólares (medido con Fuel Nova
36,75 %: EE. UU. expo 20 kg USD 275 y 20,5 kg USD 272), porque medio kilo más de flete pesa
menos que los 5 puntos menos de ganancia. Es propio de cualquier tarifa por tramos.

## Tests

`npm run test-cotizador-web` (sección "4 bis" del test de API y los tres campos en el de pantalla).
