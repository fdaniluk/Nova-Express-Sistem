# Tarifa DHL 2027 y el 7 % a los clientes (17/12/2026)

Felipe, 17/12/2026: se le avisó a todos los clientes un aumento general del **7 %** en DHL y
UPS, expo e impo. Para DHL aprobó: ajuste **zona por zona** hasta llegar al 7 %; donde DHL sube
más de 7 % (EE. UU., Australia/África) la ganancia queda como está. UPS está en
`TARIFA-UPS-2027-15-12.md`; el análisis previo de DHL en `TARIFA-DHL-2027-ANALISIS-11-12.md`.

## 1. Tablas (la compra)

- Los cuatro PDF (`tarifas-2027/`: EXPO, IMPO, EXPO +50, IMPO +50) están en
  `shared/cotizador/cotizador-core.js` como `DHL_*_27`, con corte `DHL_2027_DESDE = '2027-01-01'`
  (`tablasDHL(fecha)`). Hasta el 31/12/2026 el motor sigue con las tablas 2026.
- Control: con fecha 01/01/2027 el motor da lo mismo que los PDF en 8.016 celdas (paquetes y
  documentos expo e impo hasta 50 kg, impo +50, y expo de más de 50 kg eligiendo la cuenta más
  barata). Con fecha anterior, 67.968 casos comparados contra el motor de antes: 0 diferencias.
  UPS: 33.984 casos, 0 diferencias.
- Las +50 siguen siendo kilos × valor por kilo. Las zonas no cambian.

## 2. Cuánto sube DHL (medido en el motor, 31/12 contra 01/01)

| | z1 | z2 | z3 | z4 | z5 | z6 |
|---|---|---|---|---|---|---|
| Expo hasta 50 kg | 6,67 | 6,93 | 7,53 | 5,62 | 6,58 | 7,21 |
| Expo más de 50 kg | 6,31 | 6,72 | 7,00 | 6,97 | 7,07 | 7,02 |
| Impo hasta 50 kg | 6,58 | 6,61 | 6,59 | 6,87 | 6,94 | 6,84 |
| Impo más de 50 kg | 7,02 | 7,04 | 6,96 | 7,04 | 7,03 | 6,97 |

(z1 Brasil/Chile/Uruguay · z2 Colombia/Perú/Caribe · z3 EE. UU./México/Canadá · z4 Europa ·
z5 China/Japón/India · z6 Australia/África/Medio Oriente.) Documentos expo: 8,10 % promedio
(7,0 a 9,2); documentos impo 6,90 %.

## 3. El 7 % a los clientes (la venta)

`backend/src/services/aumento-dhl-2027.service.js` y `backend/scripts/aumento-dhl-2027.js`.

- Factor de cada zona y rango (hasta 50 kg / más de 50 kg) = 1,07 ÷ (1 + suba de la tabla de
  arriba). Si la suba es 6,95 % o más, el factor es 1: **la ganancia no se baja nunca**.
- Ejemplo con 50 % de ganancia, expo hasta 50 kg: z1 50,46 · z2 50,10 · z3 50 · z4 51,96 ·
  z5 50,59 · z6 50. Expo más de 50 kg: z1 50,97 · z2 50,39 · resto 50. Impo hasta 50 kg:
  50,59 · 50,55 · 50,58 · 50,18 · 50,08 · 50,22. Impo más de 50 kg: 50.
- Lo que ve el cliente por peso (no es 7,00 clavado, DHL sube distinto en cada peso): en las
  zonas ajustadas 7,00 % de promedio; por peso entre 6,3 y 7,9 %. EE. UU. hasta 50 kg: 7,2 a 7,8.
- Dónde se escribe: se respeta "manda lo último que se cargó". La celda, fila de zona, fila de
  tramo, tabla o % general que hoy le pone precio a cada zona y tramo pasa a valer su valor ×
  factor. El % general del cliente no se toca (rige para UPS): se crea la fila de la zona con
  la fecha del valor que reemplaza. La fila de la zona lleva el valor del grupo de tramos más
  numeroso (hasta 50 kg o más de 50 kg) y el otro grupo va en celdas, para crear las menos
  filas posibles (la primera vista previa real daba 229.358 filas nuevas; con esto, unas 45.000). Antes de devolver el plan se comprueba en memoria que cada
  zona y tramo queda con el % buscado; si no, ese cliente falla y no se le aplica nada.
- Precio por kilo de DHL: × 1,07. Ganancia 0 (a costo): no se toca y se informa.
- Vista previa por defecto (no escribe). `--aplicar` hace copia de la base, se niega antes del
  01/01/2027 (`--igual` lo fuerza), no repite a quien ya lo tiene, y deja el registro en
  `tarifa_aumentos` (usuario `aumento-dhl-2027`): se deshace desde la ficha del cliente.
  "Deshacer" solo deja deshacer el último aumento del cliente: si ya tiene el de UPS y el de
  DHL, primero el de DHL.

## 4. Lo que queda afuera o pendiente

- **Documentos de expo.** Felipe aprobó bajarles la ganancia para que queden en 7 %. No se pudo
  hacer con la ganancia del cliente: la matriz no tiene lugar propio para documentos (comparten
  la celda de 0 a 5 kg con los paquetes). Hoy siguen a su zona: el cliente ve entre 7,0 y 9,5 %
  en un sobre. Hacerlo exige un ajuste propio de documentos en el cálculo de la venta.
  Pendiente de que Felipe decida si vale la pena (la vista previa cuenta cuántos documentos DHL
  de expo hubo en 2026).
- **Cotizador web y puntos de venta:** siguen la tabla, sin 7 % propio (igual que UPS).
- **Fuel sobre recargos:** no se cobra (Felipe, 15/12).
- **Pruebas después de las fechas de corte:** varias pruebas cotizan "hoy" y comparan contra
  valores 2026. Desde el 20/12 (UPS) y el 01/01 (DHL) van a fallar hasta que se les fije la
  fecha. No afecta al sistema, solo a las pruebas.

## 5. GoGreen

Sube junto con esto (`GOGREEN-DHL-SOLO-VENTA-15-12.md`): fuera de la compra desde el
27/10/2026, sigue en la venta hasta 50 kg a 0,98 por kilo. Rige desde el deploy, no desde el
01/01. No se le aplica el 7 %.

## Pruebas

`test-dhl-2027.js` (53), `test-aumento-dhl-2027.js` (49), `test-gogreen-venta.js` (24), más
las de siempre de DHL (`test-tarifas-dhl`, `test-tarifa-50`, `test-motor-unico`).
