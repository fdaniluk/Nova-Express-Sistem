# GoGreen de DHL: fuera de la compra, sigue en la venta (15/12/2026)

Felipe, 15/12/2026: *"el GoGreen no se nos cobra más en ninguna tarifa, pero nosotros lo vamos a
estar cobrando para los envíos de menos de 50 kg"*. Las facturas lo confirman: la última guía de
la cuenta de siempre con GoGreen es del 22/10/2026 y la primera sin él del 27/10/2026
(`TARIFA-DHL-2027-ANALISIS-11-12.md`).

## Regla

| | Hasta el 26/10/2026 | Desde el 27/10/2026 |
|---|---|---|
| Compra (costo), hasta 50 kg | flete + fuel + GoGreen 0,98/kg | flete + fuel, **sin GoGreen** |
| Venta, hasta 50 kg (expo e impo) | GoGreen 0,98/kg | GoGreen 0,98/kg, **igual** |
| Venta y compra, más de 50 kg | sin GoGreen | sin GoGreen |
| Expo de más de 50 kg: qué cuenta | la +50 siempre | la más barata **sin contar GoGreen** |

Con las tablas 2026 y sin GoGreen, de 51 a 300 kg: zonas 1 y 3 siempre la cuenta de siempre;
zona 2 la +50 hasta 84 kg y la de siempre desde 85; zonas 4, 5 y 6 siempre la +50. La elección
es la misma para la compra y para la venta (es una sola guía).

## Cómo quedó hecho

- `shared/cotizador/cotizador-core.js`: `DHL_GOGREEN_COSTO_HASTA = '2026-10-26'` y parámetro
  `paraCosto` de `cotizarServicio`. Con `paraCosto` y fecha posterior, `goGreen` es 0; el
  resultado trae además `goGreenVenta` (lo que paga el cliente).
- `calculos.service.js → desglosarCosto` manda `paraCosto: true` y devuelve `gogreen_venta`:
  el GoGreen que se cobra y NO está en el costo (0 si no hay, o si ya está en el costo).
- Columna nueva `envios.gogreen_venta` (NULL en todo lo cargado antes). Se congela con la foto
  del costo en el alta, la edición y el Recalcular de Salidas, igual que `tarifa_50`.
- `utils/desgloseVenta.js` lo suma al Adicional de la venta con su renglón "GoGreen": el flete
  de venta sigue siendo kg × precio o flete × (1 + ganancia). Lo usan Salidas y Liquidaciones.
- La utilidad sube sola: el costo ya no tiene el GoGreen y la venta sí.

## Lo que NO cambia

- La venta de cualquier envío de hasta 50 kg (1.200 casos comparados, 0 diferencias).
- Cualquier cálculo con fecha hasta el 26/10/2026 (7.920 casos, 0 diferencias).
- UPS (3.840 casos, 0 diferencias).
- Los envíos ya cargados: su foto no se toca. Los del 27/10 al día del deploy quedaron con el
  GoGreen dentro del costo; se corrigen con Recalcular o con un script aparte (pendiente).

## Lo que sí cambia en la venta

Expo de más de 50 kg a zonas 1 y 3 (y zona 2 desde 85 kg): el flete base pasa a ser el de la
cuenta de siempre, que es más barato, así que un cliente con % de ganancia paga menos
(EE. UU. 60 kg con 30 %: 700,97 → 664,48). Los clientes con precio por kilo no cambian.

Caso canónico DHL (EE. UU., 38 kg, 75×48×84, fuel 39,5, fecha 14/12): 588,89 → **559,86**.

## Test

`node scripts/test-gogreen-venta.js` (24 controles, en `npm test`), `test-tarifa-50.js`
(sección 9) y `test-motor-unico.js` (canónico y los caminos de compra).
