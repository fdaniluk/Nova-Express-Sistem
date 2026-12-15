# Tarifa UPS 2027 y el 7 % a los clientes (15/12/2026)

Archivos de Felipe (15/12), guardados en el proyecto en `tarifas-2027/`: "UPS - AR Tarifario 2027 -
Exportación e Importación.xlsx" y "UPS - Expo España e Italia - SAVER 10-12-26.xlsx". Rige desde
el **20/12/2026**.

## Cuánto sube (medido celda por celda contra el motor)

| | Celdas | Aumento |
|---|---|---|
| Expedited y Saver, exportación | 756 | **6,00 %** (5,98 a 6,03), parejo en las 6 zonas |
| Saver a España e Italia | 126 | **6,00 %** |
| Expedited y Saver, importación | 756 | **5,00 %** (4,98 a 5,02) |
| Valor por kilo de más de 31,5 kg | | expo 6,0 a 6,3 % · impo 5,0 a 5,1 % |

Descuentos de la cuenta: los mismos de 2026 (Expedited expo 89 %; Saver expo 85/89 %; impo 75 a
84 %). Zonas: ningún país cambia (173 de expo y 149 de impo comparados; una docena de países
chicos del sistema no figuran en el archivo).

## Cómo quedó cargado

`shared/cotizador/cotizador-core.js`: tablas `UPS_*_27`, `UPS_2027_DESDE = '2026-12-20'` y
`tablasUPS(servicio, tipo, fecha)`. Un envío con fecha anterior sigue con las tablas 2026.
Test: `node scripts/test-ups-2027.js` (38 controles).

## El 7 % a los clientes

Decisiones de Felipe: 7 % final al cliente en expo e impo (10/12); el extra sale de la ganancia
del cliente, no de un % por fuera (oficina, 10/12); va a **todos**, incluidos los de precio por
kilo (15/12).

- % de ganancia de UPS: `(1 + p) × 1,07 ÷ 1,06` en expo y `× 1,07 ÷ 1,05` en impo.
  50 % → 51,42 % (expo) y 52,86 % (impo).
- Precio por kilo de UPS: × 1,07.
- El % general del cliente no se toca (rige para DHL): donde UPS salía del general se crea la
  fila "toda la tabla" de UPS con el general aumentado, con la misma fecha, para respetar
  "manda lo último que se cargó".
- Ganancia 0 (a costo): no se toca, se informa.
- El 7 % es sobre el flete (y su fuel). Surge, seguro y demás recargos no suben.

Herramienta: `backend/scripts/aumento-ups-2027.js` (lógica en
`src/services/aumento-ups-2027.service.js`).

    node scripts/aumento-ups-2027.js                  # vista previa, no escribe
    node scripts/aumento-ups-2027.js --csv lista.csv  # + detalle en CSV
    node scripts/aumento-ups-2027.js --aplicar        # aplica (copia la base antes)

`--aplicar` se niega antes del 20/12 (`--igual` lo fuerza), no repite a quien ya lo tiene, y deja
un registro por cliente en `tarifa_aumentos` (usuario `aumento-ups-2027`): se ve en el historial
de la ficha y se deshace desde ahí. Test: `node scripts/test-aumento-ups-2027.js` (33 controles:
el flete de venta del 20/12 con el aumento es 7,00 % ± 0,03 más que el del 19/12 sin él).

## Pendiente

- Correr la vista previa contra la base real y que Felipe vea la lista antes de aplicar.
- Aplicar el 20/12 o después, antes de cargar envíos con esa fecha.
- Cotizador web público: NO lleva el 7 % (Felipe, 15/12 noche). Todavía no tiene tarifa propia:
  parte de la tabla del motor y la ganancia que se le defina más adelante ya absorbe el aumento,
  igual que un cliente nuevo. Puntos de venta: siguen la tabla (6 %), sin decidir.
- GoGreen de DHL (fuera de la compra, sigue en la venta hasta 50 kg): hecho y probado el 15/12
  pero NO subido; espera la definición de DHL. Está en el commit 8ddd97d de la rama
  `claude/project-thread-c4yzbq` (revertido antes de subir UPS).
- DHL 2027 (rige 01/01/2027): tablas sin cargar; ver `TARIFA-DHL-2027-ANALISIS-11-12.md`.
