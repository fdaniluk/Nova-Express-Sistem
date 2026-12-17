// cotizador-core.js — Fuente única de verdad para cálculo de fletes DHL / UPS
// Extraído de cotizador_courier_v8.html. Sin DOM: funciona en Node y en browser.
// En browser: todas las constantes y funciones quedan como globals (script normal).
// En Node:    usar require('./cotizador-core') → objeto con todo exportado.

// ── Mapas de zonas ────────────────────────────────────────────────────────────

const ZONAS_DHL={"Afganistán":6,"Albania":4,"Alemania":4,"Andorra":4,"Angola":6,"Anguila":2,"Antigua":2,"Arabia Saudita":6,"Argelia":6,"Armenia":6,"Aruba":2,"Australia":6,"Austria":4,"Azerbaiyán":6,"Bahamas":2,"Bahréin":6,"Bangladesh":5,"Barbados":2,"Belarús":4,"Belice":2,"Benín":6,"Bermuda":2,"Bolivia":1,"Bonaire":2,"Bosnia-Herzegovina":4,"Botswana":6,"Brasil":1,"Brunei":5,"Bulgaria":4,"Burkina Faso":6,"Burundi":6,"Bután":6,"Cabo Verde":6,"Camboya":5,"Camerún":6,"Canadá":3,"Chad":6,"Chile":1,"China":5,"Chipre":4,"Ciudad del Vaticano":4,"Colombia":2,"Comoros":6,"Congo":6,"Corea del Sur":5,"Costa Rica":2,"Costa de Marfil":6,"Croacia":4,"Cuba":2,"Curasao":2,"Dinamarca":4,"Dominica":2,"Ecuador":2,"Egipto":6,"El Salvador":2,"Emiratos Árabes Unidos":6,"Eritrea":6,"Eslovaquia":4,"Eslovenia":4,"España":4,"Estados Unidos":3,"Estonia":4,"Etiopía":6,"Fiji":6,"Filipinas":5,"Finlandia":4,"Francia":4,"Gabón":6,"Gambia":6,"Georgia":6,"Ghana":6,"Gibraltar":4,"Granada":2,"Grecia":4,"Groenlandia":4,"Guadalupe":2,"Guam":6,"Guatemala":2,"Guayana Francesa":2,"Guinea":6,"Guinea-Bissau":6,"Guinea Ecuatorial":6,"Guyana":2,"Haití":2,"Honduras":2,"Hong Kong":5,"Hungría":4,"India":5,"Indonesia":5,"Irak":6,"Irán":6,"Irlanda":4,"Isla de Reunión":6,"Isla Malvinas":2,"Islandia":4,"Islas Caimán":2,"Islas Canarias":6,"Islas Cook":6,"Islas Feroe":4,"Islas Marshall":6,"Islas Salomón":6,"Islas Turcas y Caicos":2,"Islas Vírgenes Británicas":2,"Islas Vírgenes (EE.UU.)":2,"Israel":6,"Italia":4,"Jamaica":2,"Japón":5,"Jersey":4,"Jordania":6,"Kazajistán":6,"Kenia":6,"Kirguistán":6,"Kiribati":6,"Kosovo":4,"Kuwait":6,"Laos":5,"Lesotho":6,"Letonia":4,"Líbano":6,"Liberia":6,"Liechtenstein":4,"Lituania":4,"Luxemburgo":4,"Macao":6,"Macedonia del Norte":4,"Madagascar":6,"Malasia":5,"Malaui":6,"Maldivas":6,"Mali":6,"Malta":4,"Marruecos":6,"Martinica":2,"Mauricio":6,"Mauritania":6,"Mayotte":6,"México":3,"Micronesia":6,"Moldova":4,"Mónaco":4,"Mongolia":6,"Montenegro":4,"Montserrat":2,"Mozambique":6,"Myanmar":5,"Namibia":6,"Nepal":5,"Nicaragua":2,"Níger":6,"Nigeria":6,"Niue":6,"Noruega":4,"Nueva Caledonia":6,"Nueva Zelanda":6,"Omán":6,"Pakistán":6,"Palau":6,"Panamá":2,"Papúa Nueva Guinea":6,"Paraguay":1,"Países Bajos":4,"Perú":2,"Polonia":4,"Portugal":4,"Puerto Rico":2,"Qatar":6,"Reino Unido":4,"República Centroafricana":6,"República Checa":4,"República Dominicana":2,"Ruanda":6,"Rumania":4,"Rusia":6,"Samoa":6,"Samoa Americana":6,"San Bartolomé":2,"San Eustaquio":2,"San Marino":4,"San Vicente":2,"Santa Lucía":2,"Senegal":6,"Serbia":4,"Seychelles":6,"Sierra Leona":6,"Singapur":5,"Somalia":6,"Sri Lanka":5,"St. Kitts":2,"St. Maarten":2,"Sudáfrica":6,"Sudán":6,"Sudán del Sur":6,"Suecia":4,"Suiza":4,"Suriname":2,"Tahití":6,"Tailandia":5,"Taiwán":5,"Tanzania":6,"Tayikistán":6,"Timor Oriental":6,"Togo":6,"Tonga":6,"Trinidad y Tobago":2,"Túnez":6,"Turquía":4,"Tuvalu":6,"Ucrania":4,"Uganda":6,"Uruguay":1,"Uzbekistán":6,"Vanuatu":6,"Venezuela":2,"Vietnam":5,"Yemen":6,"Zambia":6,"Zimbabue":6};

// UPS exportación
const ZONAS_UPS={"Afganistán":6,"Albania":6,"Alemania":4,"Andorra":4,"Angola":6,"Anguila":3,"Antigua y Barbuda":3,"Arabia Saudita":6,"Argelia":6,"Armenia":6,"Aruba":3,"Australia":5,"Austria":4,"Azerbaiyán":6,"Bahamas":3,"Bahréin":6,"Bangladesh":6,"Barbados":3,"Belarús":6,"Belice":3,"Benín":6,"Bermuda":3,"Bolivia":1,"Bonaire":3,"Bosnia-Herzegovina":6,"Botswana":6,"Brasil":1,"Brunei":6,"Bulgaria":6,"Burkina Faso":6,"Burundi":6,"Bután":6,"Canadá":2,"Chile":1,"China":5,"Chipre":6,"Colombia":3,"Comoros":6,"Congo":6,"Corea del Sur":5,"Costa Rica":3,"Costa de Marfil":6,"Croacia":6,"Curasao":3,"Dinamarca":4,"Dominica":3,"Ecuador":3,"Egipto":6,"El Salvador":3,"Emiratos Árabes Unidos":6,"Eritrea":6,"Eslovaquia":6,"Eslovenia":6,"España":4,"Estados Unidos":2,"Estonia":6,"Etiopía":6,"Fiji":6,"Filipinas":5,"Finlandia":4,"Francia":4,"Gabón":6,"Gambia":6,"Georgia":6,"Ghana":6,"Gibraltar":6,"Granada":3,"Grecia":4,"Guadalupe":3,"Guam":6,"Guatemala":3,"Guayana Francesa":3,"Guinea":6,"Guinea-Bissau":6,"Guyana":3,"Haití":3,"Honduras":3,"Hong Kong":5,"Hungría":6,"India":6,"Indonesia":5,"Irak":6,"Irlanda":4,"Islandia":6,"Islas Caimán":3,"Islas Canarias":4,"Islas Feroe":4,"Islas Turcas y Caicos":3,"Islas Vírgenes Británicas":3,"Islas Vírgenes (EE.UU.)":2,"Israel":6,"Italia":4,"Jamaica":3,"Japón":5,"Jordania":6,"Kazajistán":6,"Kenia":6,"Kirguistán":6,"Kuwait":6,"Laos":6,"Lesotho":6,"Letonia":6,"Líbano":6,"Liberia":6,"Liechtenstein":4,"Lituania":6,"Luxemburgo":4,"Macao":6,"Macedonia":6,"Madagascar":6,"Malasia":5,"Malaui":6,"Maldivas":6,"Mali":6,"Malta":6,"Marruecos":6,"Martinica":3,"Mauricio":6,"Mauritania":6,"Mayotte":6,"México":2,"Micronesia":6,"Moldova":6,"Mónaco":4,"Mongolia":6,"Montenegro":6,"Montserrat":3,"Mozambique":6,"Namibia":6,"Nepal":6,"Nicaragua":3,"Níger":6,"Nigeria":6,"Noruega":4,"Nueva Caledonia":6,"Nueva Zelanda":6,"Omán":6,"Pakistán":6,"Panamá":3,"Papúa Nueva Guinea":6,"Paraguay":1,"Países Bajos":4,"Perú":3,"Polonia":6,"Portugal":4,"Puerto Rico":2,"Qatar":6,"Reino Unido":4,"República Centroafricana":6,"República Checa":6,"República Dominicana":3,"Ruanda":6,"Rumania":6,"Rusia":6,"Samoa Americana":6,"San Bartolomé":3,"San Marino":4,"San Vicente y Las Granadinas":3,"Santa Lucía":3,"Senegal":6,"Serbia":6,"Seychelles":6,"Sierra Leona":6,"Singapur":5,"Sri Lanka":6,"St. Kitts y Nevis":3,"St. Maarten":3,"Sudáfrica":6,"Sudán":6,"Suecia":4,"Suiza":4,"Suriname":3,"Tahití":6,"Tailandia":5,"Taiwán":5,"Tanzania":6,"Tayikistán":6,"Timor Oriental":6,"Togo":6,"Trinidad y Tobago":3,"Túnez":6,"Turquía":6,"Ucrania":6,"Uganda":6,"Uruguay":1,"Uzbekistán":6,"Vanuatu":6,"Venezuela":3,"Vietnam":6,"Yemen":6,"Zambia":6,"Zimbabue":6};

// UPS importación — zonas distintas a exportación
// 01/12/2026: 17 zonas de IMPORTACIÓN corregidas contra el tarifario UPS 2026 ("Zonas Int'l",
// columnas Express Saver / Expedited de importación; el tarifario 2027 trae las mismas):
// Grecia 6→5 · Irlanda, Portugal, San Marino, Suecia 5→4 · Liechtenstein, Mónaco, Noruega,
// Países Bajos, Polonia, Suiza 5→6 · Macao, Nueva Zelanda, Sudáfrica, Vietnam 3→6 ·
// Paraguay, Venezuela 2→1. Estaban mal desde la carga inicial; exportación no tenía errores.
const ZONAS_UPS_I={"Afganistán":6,"Albania":6,"Alemania":5,"Angola":6,"Anguila":2,"Antigua y Barbuda":2,"Arabia Saudita":6,"Argelia":6,"Armenia":6,"Aruba":2,"Australia":3,"Austria":4,"Azerbaiyán":6,"Bahamas":2,"Bahréin":6,"Bangladesh":6,"Barbados":2,"Belarús":6,"Bélgica":5,"Benín":6,"Bermuda":2,"Bolivia":2,"Bonaire":2,"Bosnia-Herzegovina":6,"Botswana":6,"Brasil":1,"Brunei":6,"Bulgaria":6,"Burkina Faso":6,"Burundi":6,"Bután":6,"Canadá":1,"Chad":6,"Chile":1,"China":3,"Chipre":6,"Colombia":1,"Comoros":6,"Congo":6,"Corea del Sur":3,"Costa Rica":2,"Costa de Marfil":6,"Croacia":6,"Curasao":2,"Dinamarca":5,"Dominica":2,"Ecuador":1,"Egipto":6,"El Salvador":2,"Emiratos Árabes Unidos":6,"Eritrea":6,"Eslovaquia":6,"Eslovenia":6,"España":5,"Estados Unidos":1,"Estonia":6,"Etiopía":6,"Fiji":6,"Filipinas":3,"Finlandia":6,"Francia":6,"Gabón":6,"Gambia":6,"Georgia":6,"Ghana":6,"Granada":2,"Grecia":5,"Guatemala":2,"Guinea":6,"Guinea-Bissau":6,"Guinea Ecuatorial":6,"Guyana":2,"Guyana Francesa":2,"Haití":2,"Honduras":2,"Hong Kong":3,"Hungría":6,"India":6,"Indonesia":3,"Irak":6,"Irán":6,"Irlanda":4,"Israel":6,"Italia":4,"Jamaica":2,"Japón":3,"Jordania":6,"Kazajistán":6,"Kenia":6,"Kirguistán":6,"Kuwait":6,"Laos":6,"Letonia":6,"Líbano":6,"Liberia":6,"Liechtenstein":6,"Lituania":6,"Luxemburgo":5,"Macao":6,"Madagascar":6,"Malasia":3,"Malaui":6,"Maldivas":6,"Mali":6,"Malta":6,"Marruecos":6,"Martinica":2,"Mauricio":6,"Mauritania":6,"México":1,"Micronesia":6,"Moldova":6,"Mónaco":6,"Mongolia":6,"Montenegro":6,"Mozambique":6,"Myanmar":6,"Namibia":6,"Nepal":6,"Nicaragua":2,"Níger":6,"Nigeria":6,"Noruega":6,"Nueva Zelanda":6,"Omán":6,"Pakistán":6,"Panamá":2,"Papúa Nueva Guinea":6,"Paraguay":1,"Países Bajos":6,"Perú":1,"Polonia":6,"Portugal":4,"Puerto Rico":2,"Qatar":6,"Reino Unido":5,"República Checa":6,"República Dominicana":2,"Ruanda":6,"Rumania":6,"Rusia":6,"San Marino":4,"San Vicente y Las Granadinas":2,"Santa Lucía":2,"Senegal":6,"Serbia":6,"Seychelles":6,"Sierra Leona":6,"Singapur":3,"Sri Lanka":6,"St. Kitts y Nevis":2,"St. Maarten":2,"Sudáfrica":6,"Sudán":6,"Suecia":4,"Suiza":6,"Suriname":2,"Tailandia":3,"Taiwán":3,"Tanzania":6,"Tayikistán":6,"Timor Oriental":6,"Togo":6,"Trinidad y Tobago":2,"Túnez":6,"Turquía":6,"Ucrania":6,"Uganda":6,"Uruguay":1,"Uzbekistán":6,"Venezuela":1,"Vietnam":6,"Yemen":6,"Zambia":6,"Zimbabue":6};

// ── Países que faltaban y nombres que difieren entre mapas (15/08/2026) ───────
//
// BÉLGICA NO ESTABA en el mapa de DHL ni en el de UPS exportación (solo en UPS impo).
// Lo encontró la oficina el 15/08 cotizando una impo desde Bélgica: UPS cotizaba y DHL
// decía que el país no existía — y una EXPO a Bélgica no cotizaba por ninguno. Va en
// zona 4 en los dos, igual que todos sus vecinos (Países Bajos, Luxemburgo, Francia,
// Alemania) y que el "Europa Occidental" del tarifario papel de DHL.
//
// Los demás son EL MISMO PAÍS escrito distinto en cada mapa (DHL dice "Antigua", UPS
// "Antigua y Barbuda"). Cada mapa recibe el nombre que usa el otro, con SU zona, para que
// el país resuelva en los dos couriers sin importar de qué lista salió el nombre.
Object.assign(ZONAS_DHL,{
  'Bélgica':4,
  'Antigua y Barbuda':2,             // DHL lo llama "Antigua" (zona 2)
  'San Vicente y Las Granadinas':2,  // DHL: "San Vicente"
  'St. Kitts y Nevis':2,             // DHL: "St. Kitts"
  'Macedonia':4,                     // DHL: "Macedonia del Norte"
  'Guyana Francesa':2,               // DHL: "Guayana Francesa"
});
Object.assign(ZONAS_UPS,{
  'Bélgica':4,
  'Antigua':3,                       // UPS: "Antigua y Barbuda"
  'San Vicente':3,
  'St. Kitts':3,
  'Macedonia del Norte':6,           // UPS: "Macedonia"
  'Guayana Francesa':3,              // UPS: "Guyana Francesa"
  // 20/08/2026: faltaba la grafía CON Y, que es la que usa el mapa de DHL y por lo tanto
  // la que aparece en los desplegables. Sin esto, cotizar la Guayana Francesa por UPS
  // exportación fallaba con "ese país no existe" — el mismo síntoma que tuvo Bélgica.
  // Las dos grafías apuntan a la misma zona a propósito.
  'Guyana Francesa':3,
});
Object.assign(ZONAS_UPS_I,{
  'Antigua':2,
  'San Vicente':2,
  'St. Kitts':2,
  'Guayana Francesa':2,
});

// ── Resolución de zona por courier y tipo ────────────────────────────────────
function resolverZona(pais, courier, tipo) {
  if (courier === 'DHL') return ZONAS_DHL[pais] || null;
  return (tipo === 'import' ? ZONAS_UPS_I : ZONAS_UPS)[pais] || null;
}

// ── UPS Expedited de IMPORTACIÓN: orígenes donde UPS no lo ofrece ────────────
// Tarifario UPS 2026 y 2027, hoja "Zonas Int'l", lado importación: para estos 80 países la
// columna Expedited viene vacía y solo tiene zona Express Saver. Antes el sistema cotizaba
// Expedited igual (con la zona de Saver) y daba un costo ~6 % más bajo que el del servicio
// que realmente viaja. Desde el 01/12/2026 Expedited de importación no se cotiza para ellos.
// Incluye las dos grafías cortas del sistema (Antigua, San Vicente).
const UPS_I_SIN_EXPEDITED=new Set(['Afganistán','Albania','Angola','Anguila','Antigua y Barbuda','Argelia','Armenia','Aruba','Azerbaiyán','Bahamas','Bangladesh','Barbados','Belarús','Benín','Bermuda','Bolivia','Bonaire','Bosnia-Herzegovina','Botswana','Brunei','Burkina Faso','Burundi','Bután','Chad','Chipre','Comoros','Congo','Costa de Marfil','Curasao','Dominica','Eritrea','Etiopía','Fiji','Gabón','Gambia','Georgia','Ghana','Granada','Guinea','Guinea-Bissau','Guyana','Jamaica','Jordania','Kirguistán','Laos','Liberia','Madagascar','Malaui','Mali','Malta','Martinica','Mauricio','Mauritania','Moldova','Mongolia','Montenegro','Mozambique','Namibia','Nepal','Níger','Paraguay','Ruanda','San Vicente y Las Granadinas','Senegal','Serbia','Seychelles','Sierra Leona','Sri Lanka','St. Maarten','Suriname','Tanzania','Togo','Trinidad y Tobago','Túnez','Ucrania','Uganda','Uruguay','Uzbekistán','Zambia','Zimbabue','Antigua','San Vicente']);
const MSG_UPS_I_SIN_EXPEDITED='UPS no ofrece Expedited de importación desde este país: se cotiza solo por Saver.';
function upsExpeditedDisponible(pais, tipo) {
  return !(tipo === 'import' && UPS_I_SIN_EXPEDITED.has(pais));
}

// ── Sets para surge fee UPS ───────────────────────────────────────────────────
// Fuente: UPS "Cargo Extraordinario por Incremento de Volumen", vigente 24-may-2026.
// ISMEA está definido TAXATIVAMENTE en la nota al pie del comunicado: son estos 14 países
// y ningún otro. El set anterior tenía 36 e incluía 23 destinos (Marruecos, Kenia, Argelia,
// Georgia, Kazajistán, etc.) a los que se les cobraba 2.95/kg cuando les corresponde 0.50.
const ISMEA=new Set(['Afganistán','Arabia Saudita','Bahréin','Bangladesh','Egipto','Irak','Jordania','Kuwait','Líbano','Nepal','Omán','Pakistán','Qatar','Sri Lanka']);
const INDIA=new Set(['India']);
// Fila propia solo en la tabla de IMPORTACIÓN.
const CHINA_HK_MACAO=new Set(['China','Hong Kong','Macao']);

// ── Surge fee de IMPORTACIÓN vigente desde el 27-sep-2026 ────────────────────
// Fuente: UPS "Cargo Extraordinario por Incremento de Volumen LATAM", septiembre 2026.
// La tabla de EXPORTACIÓN no cambió. La de importación se reparte por región de origen:
//   China/HK/Macao 2.00 · India 1.70 · Australia/NZ 1.70 · Resto de Asia 1.70 ·
//   Europa 1.06 · ISMEA (África + Asia Central + EAU) 1.06 · Medio Oriente 2.95 ·
//   Canadá 0.50 · EE.UU. 0.70.
// El comunicado NO trae fila "resto del mundo" para importación: los orígenes que no
// figuran en ninguna región (Egipto, Sudán, Irak, Irán, Afganistán, LATAM) quedan en 0.50
// hasta que UPS aclare. Los nombres son los del sistema (ZONAS_UPS_I).
const SURGE_IMPORT_NUEVO_DESDE='2026-09-27';
// Actualización del 15-nov-2026 (comunicado UPS "Surge Emergency Fee", noviembre 2026):
// solo suben dos filas de IMPORTACIÓN — China/HK/Macao 2.00 → 2.28 e India 1.70 → 1.96.
// El resto de importación y toda la exportación quedan igual. Un envío anterior al 15/11
// recotizado con su fecha mantiene la tarifa de septiembre.
const SURGE_IMPORT_NOV26_DESDE='2026-11-15';
// Cargo extraordinario por bultos irregulares (comunicado UPS de noviembre 2026, página 3:
// "Demand Surcharge for Irregular Shipments", vigente en UPS desde el 27-sep-2026). Se SUMA
// al recargo normal, por paquete, en expo e impo: +2.25 a cada bulto con Manejo adicional y
// +18.00 a cada Paquete de Mayor Tamaño. En la factura viene como renglón aparte ("RECARGO
// POR DEMANDA-AD" / "-LA"; visto en 28 guías entre oct y nov 2026). El cotizador lo suma
// desde el 27-nov-2026 (OK de Felipe: "desde hoy, sin recalcular lo ya cotizado"); un envío
// anterior recotizado con su fecha no lo lleva. Va a costo, sin ganancia ni fuel, igual que
// el manejo adicional. Límites Máximos Excedidos (+201) no se cotiza: esos bultos se avisan.
const UPS_DEMANDA_IRREG_DESDE='2026-11-27';
const UPS_DEMANDA_MANEJO=2.25;
const UPS_DEMANDA_MAYOR_TAMANO=18.00;
const SURGE_I_EUROPA=new Set(['Albania','Alemania','Armenia','Austria','Belarús','Bélgica','Bosnia-Herzegovina','Bulgaria','Chipre','Croacia','Dinamarca','Eslovaquia','Eslovenia','España','Estonia','Finlandia','Francia','Georgia','Grecia','Hungría','Irlanda','Israel','Italia','Letonia','Liechtenstein','Lituania','Luxemburgo','Malta','Moldova','Mónaco','Montenegro','Noruega','Países Bajos','Polonia','Portugal','Reino Unido','República Checa','Rumania','Rusia','San Marino','Serbia','Suecia','Suiza','Turquía','Ucrania']);
const SURGE_I_MEDIO_ORIENTE=new Set(['Arabia Saudita','Bahréin','Bangladesh','Jordania','Kuwait','Líbano','Nepal','Omán','Pakistán','Qatar','Sri Lanka']);
const SURGE_I_ISMEA=new Set(['Angola','Azerbaiyán','Burkina Faso','Burundi','Benín','Botswana','Congo','Costa de Marfil','Camerún','Cabo Verde','Yibuti','Argelia','Eritrea','Etiopía','Gabón','Ghana','Gambia','Guinea','Guinea Ecuatorial','Guinea-Bissau','Kenia','Kirguistán','Comoros','Kazajistán','Liberia','Lesotho','Libia','Marruecos','Madagascar','Mali','Mauritania','Mauricio','Maldivas','Malaui','Mozambique','Namibia','Níger','Nigeria','Reunión','Ruanda','Seychelles','Sierra Leona','Senegal','Santo Tomé y Príncipe','Esuatini','Chad','Togo','Turkmenistán','Túnez','Tanzania','Uganda','Uzbekistán','Yemen','Mayotte','Sudáfrica','Zambia','Zimbabue','Emiratos Árabes Unidos']);
const SURGE_I_OCEANIA=new Set(['Australia','Nueva Zelanda']);
const SURGE_I_RESTO_ASIA=new Set(['Corea del Sur','Japón','Taiwán','Singapur','Malasia','Tailandia','Indonesia','Filipinas','Vietnam','Brunei','Laos','Myanmar','Camboya','Mongolia','Bután','Timor Oriental','Papúa Nueva Guinea','Fiji','Micronesia','Nueva Caledonia','Tahití','Guam','Samoa Americana','Vanuatu']);

// ── Tablas DHL ────────────────────────────────────────────────────────────────
const DHL_E_PKG=[[0.5,24.91,26.35,28.43,37.05,42.79,47.02],[1,27.66,29.9,32.3,41.93,48.57,53.26],[1.5,30.43,33.57,36.32,46.81,54.35,59.56],[2,33.2,37.24,40.33,51.69,60.14,65.85],[2.5,35.97,40.91,44.34,56.57,65.92,72.14],[3,38.72,44.13,47.85,61.21,70.73,77.55],[3.5,41.46,47.35,51.37,65.86,75.54,82.95],[4,44.2,50.57,54.88,70.51,80.35,88.35],[4.5,46.95,53.79,58.39,75.16,85.15,93.76],[5,49.69,57.01,61.91,79.81,89.96,99.16],[5.5,51.86,59.45,64.64,83.78,94.56,104.26],[6,54.02,61.89,67.37,87.74,99.16,109.35],[6.5,56.18,64.34,70.1,91.71,103.76,114.45],[7,58.34,66.78,72.83,95.68,108.36,119.55],[7.5,60.51,69.22,75.56,99.65,112.96,124.64],[8,62.67,71.67,78.29,103.62,117.56,129.74],[8.5,64.83,74.11,81.02,107.59,122.16,134.83],[9,67,76.55,83.75,111.56,126.76,139.93],[9.5,69.16,78.99,86.48,115.53,131.35,145.03],[10,71.32,81.44,89.21,119.5,135.95,150.12]];
const DHL_E_DOC=[[0.5,15.87,16.34,17.63,24.23,29.15,32.39],[1,20.76,22.36,24.27,31.41,34.74,38.86],[1.5,25.46,28.37,30.9,38.28,40.38,45.29],[2,30.16,34.38,37.54,45.16,46.01,51.72]];
const DHL_I_PKG=[[0.5,30.9,35.77,39.42,52.79,64.67,75.24],[1,33.56,40.73,47.95,61.47,75.02,87.18],[1.5,36.22,45.68,54.12,70.16,85.36,99.11],[2,38.88,50.64,60.28,78.85,95.71,111.05],[2.5,41.54,55.59,66.45,87.53,106.06,122.98],[3,44.19,59.92,72.61,95.94,116.31,134.64],[3.5,46.84,64.25,78.77,104.35,126.57,146.31],[4,49.5,68.57,84.93,112.76,136.82,157.97],[4.5,52.15,72.9,91.09,121.16,147.08,169.63],[5,54.8,77.22,97.25,129.57,157.33,181.29],[5.5,57.32,80.58,101.21,135.09,164.31,190.1],[6,59.84,83.94,105.16,140.62,171.29,198.9],[6.5,62.36,87.3,109.12,146.14,178.27,207.71],[7,64.88,90.66,113.07,151.66,185.25,216.52],[7.5,67.4,94.02,117.03,157.18,192.23,225.32],[8,69.92,97.38,120.98,162.71,199.21,234.13],[8.5,72.44,100.74,124.94,168.23,206.18,242.93],[9,74.96,104.1,128.89,173.75,213.16,251.74],[9.5,77.48,107.46,132.85,179.28,220.14,260.55],[10,80,110.82,136.8,184.8,227.12,269.35]];
const DHL_I_DOC=[[0.5,19.96,24.28,28.88,36.57,48.97,55.75],[1,25.51,30.23,37.41,44.92,59.01,65.89],[1.5,29.46,35.75,44.55,52.33,67.58,74.57],[2,33.42,41.27,51.7,59.74,76.15,83.25]];

// Tarifario DHL arriba de 10 kg, copiado tal cual del PDF oficial 2026.
// Antes esto se calculaba con una fórmula incremental por tramos y NO reproducía la
// tabla real: arriba de 70 kg la exportación se iba 10 USD para arriba en cada envío,
// porque aplicaba la tarifa del tramo alto a TODO el excedente sobre 30 kg en vez de
// acumular tramo por tramo. Con la tabla, las 2.220 celdas coinciden al centavo.
// EXPO va hasta 300 kg; arriba de eso se extrapola con el valor por kilo del PDF.
// IMPO llega hasta 50 kg: de 50 en adelante rige la tabla especial DHL_I_BIG.
const DHL_E_PKG_BIG=[[10.5,73.07,83.22,91.29,122.02,139.12,153.63],[11,74.82,84.99,93.38,124.55,142.3,157.14],[11.5,76.57,86.77,95.47,127.08,145.47,160.64],[12,78.32,88.55,97.55,129.6,148.64,164.15],[12.5,80.07,90.33,99.64,132.13,151.81,167.66],[13,81.82,92.11,101.72,134.66,154.98,171.16],[13.5,83.57,93.88,103.81,137.19,158.15,174.67],[14,85.32,95.66,105.9,139.71,161.32,178.18],[14.5,87.07,97.44,107.98,142.24,164.49,181.68],[15,88.82,99.22,110.07,144.77,167.66,185.19],[15.5,90.57,101,112.15,147.29,170.83,188.7],[16,92.32,102.77,114.24,149.82,174.01,192.21],[16.5,94.07,104.55,116.33,152.35,177.18,195.71],[17,95.82,106.33,118.41,154.87,180.35,199.22],[17.5,97.57,108.11,120.5,157.4,183.52,202.73],[18,99.32,109.89,122.58,159.93,186.69,206.23],[18.5,101.07,111.66,124.67,162.46,189.86,209.74],[19,102.82,113.44,126.76,164.98,193.03,213.25],[19.5,104.57,115.22,128.84,167.51,196.2,216.75],[20,106.32,117,130.93,170.04,199.37,220.26],[20.5,108.1,119.2,133.41,173.21,203,224.25],[21,109.88,121.41,135.88,176.39,206.63,228.24],[21.5,111.66,123.61,138.36,179.57,210.25,232.23],[22,113.43,125.82,140.84,182.75,213.88,236.22],[22.5,115.21,128.02,143.32,185.93,217.5,240.21],[23,116.99,130.23,145.8,189.1,221.13,244.2],[23.5,118.77,132.43,148.27,192.28,224.76,248.19],[24,120.55,134.64,150.75,195.46,228.38,252.18],[24.5,122.32,136.84,153.23,198.64,232.01,256.17],[25,124.1,139.05,155.71,201.82,235.63,260.16],[25.5,125.88,141.25,158.19,204.99,239.26,264.15],[26,127.66,143.46,160.66,208.17,242.89,268.14],[26.5,129.44,145.66,163.14,211.35,246.51,272.13],[27,131.21,147.87,165.62,214.53,250.14,276.12],[27.5,132.99,150.07,168.1,217.71,253.76,280.11],[28,134.77,152.28,170.58,220.88,257.39,284.1],[28.5,136.55,154.48,173.05,224.06,261.02,288.09],[29,138.33,156.69,175.53,227.24,264.64,292.08],[29.5,140.1,158.89,178.01,230.42,268.27,296.07],[30,141.88,161.1,180.49,233.6,271.89,300.06],[31,145.63,165.83,185.8,240.2,279.52,308.45],[32,149.39,170.56,191.11,246.81,287.15,316.83],[33,153.14,175.29,196.43,253.42,294.78,325.22],[34,156.89,180.03,201.74,260.03,302.41,333.61],[35,160.64,184.76,207.05,266.64,310.04,341.99],[36,164.39,189.49,212.37,273.24,317.67,350.38],[37,168.15,194.22,217.68,279.85,325.3,358.76],[38,171.9,198.95,222.99,286.46,332.93,367.15],[39,175.65,203.69,228.3,293.07,340.56,375.54],[40,179.4,208.42,233.62,299.68,348.19,383.92],[41,183.15,213.15,238.93,306.28,355.82,392.31],[42,186.91,217.88,244.24,312.89,363.45,400.69],[43,190.66,222.61,249.56,319.5,371.08,409.08],[44,194.41,227.35,254.87,326.11,378.71,417.47],[45,198.16,232.08,260.18,332.72,386.34,425.85],[46,201.91,236.81,265.5,339.32,393.97,434.24],[47,205.67,241.54,270.81,345.93,401.6,442.62],[48,209.42,246.27,276.12,352.54,409.23,451.01],[49,213.17,251.01,281.43,359.15,416.86,459.4],[50,216.92,255.74,286.75,365.76,424.49,467.78],[51,220.67,260.47,292.06,372.36,432.12,476.17],[52,224.43,265.2,297.37,378.97,439.75,484.55],[53,228.18,269.93,302.69,385.58,447.38,492.94],[54,231.93,274.67,308,392.19,455.01,501.33],[55,235.68,279.4,313.31,398.8,462.64,509.71],[56,239.43,284.13,318.63,405.4,470.27,518.1],[57,243.19,288.86,323.94,412.01,477.9,526.48],[58,246.94,293.59,329.25,418.62,485.53,534.87],[59,250.69,298.33,334.56,425.23,493.16,543.26],[60,254.44,303.06,339.88,431.84,500.79,551.64],[61,258.19,307.79,345.19,438.44,508.42,560.03],[62,261.95,312.52,350.5,445.05,516.05,568.41],[63,265.7,317.25,355.82,451.66,523.68,576.8],[64,269.45,321.99,361.13,458.27,531.31,585.19],[65,273.2,326.72,366.44,464.88,538.94,593.57],[66,276.95,331.45,371.76,471.48,546.57,601.96],[67,280.71,336.18,377.07,478.09,554.2,610.34],[68,284.46,340.91,382.38,484.7,561.83,618.73],[69,288.21,345.65,387.69,491.31,569.46,627.12],[70,291.96,350.38,393.01,497.92,577.09,635.5],[71,295.79,355.24,398.57,504.69,584.91,644.05],[72,299.62,360.09,404.14,511.45,592.72,652.6],[73,303.45,364.95,409.7,518.22,600.53,661.14],[74,307.28,369.81,415.27,524.99,608.34,669.69],[75,311.11,374.67,420.83,531.76,616.15,678.24],[76,314.94,379.53,426.4,538.53,623.97,686.78],[77,318.77,384.38,431.96,545.3,631.78,695.33],[78,322.59,389.24,437.53,552.07,639.59,703.88],[79,326.42,394.1,443.09,558.84,647.4,712.42],[80,330.25,398.96,448.66,565.61,655.21,720.97],[81,334.08,403.82,454.22,572.38,663.03,729.52],[82,337.91,408.67,459.79,579.14,670.84,738.07],[83,341.74,413.53,465.35,585.91,678.65,746.61],[84,345.57,418.39,470.92,592.68,686.46,755.16],[85,349.4,423.25,476.48,599.45,694.27,763.71],[86,353.23,428.11,482.05,606.22,702.09,772.25],[87,357.06,432.96,487.61,612.99,709.9,780.8],[88,360.88,437.82,493.18,619.76,717.71,789.35],[89,364.71,442.68,498.74,626.53,725.52,797.89],[90,368.54,447.54,504.31,633.3,733.33,806.44],[91,372.37,452.4,509.87,640.07,741.15,814.99],[92,376.2,457.25,515.44,646.83,748.96,823.54],[93,380.03,462.11,521,653.6,756.77,832.08],[94,383.86,466.97,526.57,660.37,764.58,840.63],[95,387.69,471.83,532.13,667.14,772.39,849.18],[96,391.52,476.69,537.7,673.91,780.21,857.72],[97,395.35,481.54,543.26,680.68,788.02,866.27],[98,399.17,486.4,548.83,687.45,795.83,874.82],[99,403,491.26,554.39,694.22,803.64,883.36],[100,406.83,496.12,559.96,700.99,811.45,891.91],[101,410.66,500.98,565.52,707.76,819.27,900.46],[102,414.49,505.83,571.09,714.52,827.08,909.01],[103,418.32,510.69,576.65,721.29,834.89,917.55],[104,422.15,515.55,582.22,728.06,842.7,926.1],[105,425.98,520.41,587.78,734.83,850.51,934.65],[106,429.81,525.27,593.35,741.6,858.33,943.19],[107,433.64,530.12,598.91,748.37,866.14,951.74],[108,437.46,534.98,604.48,755.14,873.95,960.29],[109,441.29,539.84,610.04,761.91,881.76,968.83],[110,445.12,544.7,615.61,768.68,889.57,977.38],[111,448.95,549.56,621.17,775.45,897.39,985.93],[112,452.78,554.41,626.74,782.21,905.2,994.48],[113,456.61,559.27,632.3,788.98,913.01,1003.02],[114,460.44,564.13,637.87,795.75,920.82,1011.57],[115,464.27,568.99,643.43,802.52,928.63,1020.12],[116,468.1,573.85,649,809.29,936.45,1028.66],[117,471.93,578.7,654.56,816.06,944.26,1037.21],[118,475.75,583.56,660.13,822.83,952.07,1045.76],[119,479.58,588.42,665.69,829.6,959.88,1054.3],[120,483.41,593.28,671.26,836.37,967.69,1062.85],[121,487.24,598.14,676.82,843.14,975.51,1071.4],[122,491.07,602.99,682.39,849.9,983.32,1079.95],[123,494.9,607.85,687.95,856.67,991.13,1088.49],[124,498.73,612.71,693.52,863.44,998.94,1097.04],[125,502.56,617.57,699.08,870.21,1006.75,1105.59],[126,506.39,622.43,704.65,876.98,1014.57,1114.13],[127,510.22,627.28,710.21,883.75,1022.38,1122.68],[128,514.04,632.14,715.78,890.52,1030.19,1131.23],[129,517.87,637,721.34,897.29,1038,1139.77],[130,521.7,641.86,726.91,904.06,1045.81,1148.32],[131,525.53,646.72,732.47,910.83,1053.63,1156.87],[132,529.36,651.57,738.04,917.59,1061.44,1165.42],[133,533.19,656.43,743.6,924.36,1069.25,1173.96],[134,537.02,661.29,749.17,931.13,1077.06,1182.51],[135,540.85,666.15,754.73,937.9,1084.87,1191.06],[136,544.68,671.01,760.3,944.67,1092.69,1199.6],[137,548.51,675.86,765.86,951.44,1100.5,1208.15],[138,552.33,680.72,771.43,958.21,1108.31,1216.7],[139,556.16,685.58,776.99,964.98,1116.12,1225.24],[140,559.99,690.44,782.56,971.75,1123.93,1233.79],[141,563.82,695.3,788.12,978.52,1131.75,1242.34],[142,567.65,700.15,793.69,985.28,1139.56,1250.89],[143,571.48,705.01,799.25,992.05,1147.37,1259.43],[144,575.31,709.87,804.82,998.82,1155.18,1267.98],[145,579.14,714.73,810.38,1005.59,1162.99,1276.53],[146,582.97,719.59,815.95,1012.36,1170.81,1285.07],[147,586.8,724.44,821.51,1019.13,1178.62,1293.62],[148,590.62,729.3,827.08,1025.9,1186.43,1302.17],[149,594.45,734.16,832.64,1032.67,1194.24,1310.71],[150,598.28,739.02,838.21,1039.44,1202.05,1319.26],[151,602.11,743.88,843.77,1046.21,1209.87,1327.81],[152,605.94,748.73,849.34,1052.97,1217.68,1336.36],[153,609.77,753.59,854.9,1059.74,1225.49,1344.9],[154,613.6,758.45,860.47,1066.51,1233.3,1353.45],[155,617.43,763.31,866.03,1073.28,1241.11,1362],[156,621.26,768.17,871.6,1080.05,1248.93,1370.54],[157,625.09,773.02,877.16,1086.82,1256.74,1379.09],[158,628.91,777.88,882.73,1093.59,1264.55,1387.64],[159,632.74,782.74,888.29,1100.36,1272.36,1396.18],[160,636.57,787.6,893.86,1107.13,1280.17,1404.73],[161,640.4,792.46,899.42,1113.9,1287.99,1413.28],[162,644.23,797.31,904.99,1120.66,1295.8,1421.83],[163,648.06,802.17,910.55,1127.43,1303.61,1430.37],[164,651.89,807.03,916.12,1134.2,1311.42,1438.92],[165,655.72,811.89,921.68,1140.97,1319.23,1447.47],[166,659.55,816.75,927.25,1147.74,1327.05,1456.01],[167,663.38,821.6,932.81,1154.51,1334.86,1464.56],[168,667.2,826.46,938.38,1161.28,1342.67,1473.11],[169,671.03,831.32,943.94,1168.05,1350.48,1481.65],[170,674.86,836.18,949.51,1174.82,1358.29,1490.2],[171,678.69,841.04,955.07,1181.59,1366.11,1498.75],[172,682.52,845.89,960.64,1188.35,1373.92,1507.3],[173,686.35,850.75,966.2,1195.12,1381.73,1515.84],[174,690.18,855.61,971.77,1201.89,1389.54,1524.39],[175,694.01,860.47,977.33,1208.66,1397.35,1532.94],[176,697.84,865.33,982.9,1215.43,1405.17,1541.48],[177,701.67,870.18,988.46,1222.2,1412.98,1550.03],[178,705.49,875.04,994.03,1228.97,1420.79,1558.58],[179,709.32,879.9,999.59,1235.74,1428.6,1567.12],[180,713.15,884.76,1005.16,1242.51,1436.41,1575.67],[181,716.98,889.62,1010.72,1249.28,1444.23,1584.22],[182,720.81,894.47,1016.29,1256.04,1452.04,1592.77],[183,724.64,899.33,1021.85,1262.81,1459.85,1601.31],[184,728.47,904.19,1027.42,1269.58,1467.66,1609.86],[185,732.3,909.05,1032.98,1276.35,1475.47,1618.41],[186,736.13,913.91,1038.55,1283.12,1483.29,1626.95],[187,739.96,918.76,1044.11,1289.89,1491.1,1635.5],[188,743.78,923.62,1049.68,1296.66,1498.91,1644.05],[189,747.61,928.48,1055.24,1303.43,1506.72,1652.59],[190,751.44,933.34,1060.81,1310.2,1514.53,1661.14],[191,755.27,938.2,1066.37,1316.97,1522.35,1669.69],[192,759.1,943.05,1071.94,1323.73,1530.16,1678.24],[193,762.93,947.91,1077.5,1330.5,1537.97,1686.78],[194,766.76,952.77,1083.07,1337.27,1545.78,1695.33],[195,770.59,957.63,1088.63,1344.04,1553.59,1703.88],[196,774.42,962.49,1094.2,1350.81,1561.41,1712.42],[197,778.25,967.34,1099.76,1357.58,1569.22,1720.97],[198,782.07,972.2,1105.33,1364.35,1577.03,1729.52],[199,785.9,977.06,1110.89,1371.12,1584.84,1738.06],[200,789.73,981.92,1116.46,1377.89,1592.65,1746.61],[201,793.56,986.78,1122.02,1384.66,1600.47,1755.16],[202,797.39,991.63,1127.59,1391.42,1608.28,1763.71],[203,801.22,996.49,1133.15,1398.19,1616.09,1772.25],[204,805.05,1001.35,1138.72,1404.96,1623.9,1780.8],[205,808.88,1006.21,1144.28,1411.73,1631.71,1789.35],[206,812.71,1011.07,1149.85,1418.5,1639.53,1797.89],[207,816.54,1015.92,1155.41,1425.27,1647.34,1806.44],[208,820.36,1020.78,1160.98,1432.04,1655.15,1814.99],[209,824.19,1025.64,1166.54,1438.81,1662.96,1823.53],[210,828.02,1030.5,1172.11,1445.58,1670.77,1832.08],[211,831.85,1035.36,1177.67,1452.35,1678.59,1840.63],[212,835.68,1040.21,1183.24,1459.11,1686.4,1849.18],[213,839.51,1045.07,1188.8,1465.88,1694.21,1857.72],[214,843.34,1049.93,1194.37,1472.65,1702.02,1866.27],[215,847.17,1054.79,1199.93,1479.42,1709.83,1874.82],[216,851,1059.65,1205.5,1486.19,1717.65,1883.36],[217,854.83,1064.5,1211.06,1492.96,1725.46,1891.91],[218,858.65,1069.36,1216.63,1499.73,1733.27,1900.46],[219,862.48,1074.22,1222.19,1506.5,1741.08,1909],[220,866.31,1079.08,1227.76,1513.27,1748.89,1917.55],[221,870.14,1083.94,1233.32,1520.04,1756.71,1926.1],[222,873.97,1088.79,1238.89,1526.8,1764.52,1934.65],[223,877.8,1093.65,1244.45,1533.57,1772.33,1943.19],[224,881.63,1098.51,1250.02,1540.34,1780.14,1951.74],[225,885.46,1103.37,1255.58,1547.11,1787.95,1960.29],[226,889.29,1108.23,1261.15,1553.88,1795.77,1968.83],[227,893.12,1113.08,1266.71,1560.65,1803.58,1977.38],[228,896.94,1117.94,1272.28,1567.42,1811.39,1985.93],[229,900.77,1122.8,1277.84,1574.19,1819.2,1994.47],[230,904.6,1127.66,1283.41,1580.96,1827.01,2003.02],[231,908.43,1132.52,1288.97,1587.73,1834.83,2011.57],[232,912.26,1137.37,1294.54,1594.49,1842.64,2020.12],[233,916.09,1142.23,1300.1,1601.26,1850.45,2028.66],[234,919.92,1147.09,1305.67,1608.03,1858.26,2037.21],[235,923.75,1151.95,1311.23,1614.8,1866.07,2045.76],[236,927.58,1156.81,1316.8,1621.57,1873.89,2054.3],[237,931.41,1161.66,1322.36,1628.34,1881.7,2062.85],[238,935.23,1166.52,1327.93,1635.11,1889.51,2071.4],[239,939.06,1171.38,1333.49,1641.88,1897.32,2079.94],[240,942.89,1176.24,1339.06,1648.65,1905.13,2088.49],[241,946.72,1181.1,1344.62,1655.42,1912.95,2097.04],[242,950.55,1185.95,1350.19,1662.18,1920.76,2105.59],[243,954.38,1190.81,1355.75,1668.95,1928.57,2114.13],[244,958.21,1195.67,1361.32,1675.72,1936.38,2122.68],[245,962.04,1200.53,1366.88,1682.49,1944.19,2131.23],[246,965.87,1205.39,1372.45,1689.26,1952.01,2139.77],[247,969.7,1210.24,1378.01,1696.03,1959.82,2148.32],[248,973.52,1215.1,1383.58,1702.8,1967.63,2156.87],[249,977.35,1219.96,1389.14,1709.57,1975.44,2165.41],[250,981.18,1224.82,1394.71,1716.34,1983.25,2173.96],[251,985.01,1229.68,1400.27,1723.11,1991.07,2182.51],[252,988.84,1234.53,1405.84,1729.87,1998.88,2191.06],[253,992.67,1239.39,1411.4,1736.64,2006.69,2199.6],[254,996.5,1244.25,1416.97,1743.41,2014.5,2208.15],[255,1000.33,1249.11,1422.53,1750.18,2022.31,2216.7],[256,1004.16,1253.97,1428.1,1756.95,2030.13,2225.24],[257,1007.99,1258.82,1433.66,1763.72,2037.94,2233.79],[258,1011.81,1263.68,1439.23,1770.49,2045.75,2242.34],[259,1015.64,1268.54,1444.79,1777.26,2053.56,2250.88],[260,1019.47,1273.4,1450.36,1784.03,2061.37,2259.43],[261,1023.3,1278.26,1455.92,1790.8,2069.19,2267.98],[262,1027.13,1283.11,1461.49,1797.56,2077,2276.53],[263,1030.96,1287.97,1467.05,1804.33,2084.81,2285.07],[264,1034.79,1292.83,1472.62,1811.1,2092.62,2293.62],[265,1038.62,1297.69,1478.18,1817.87,2100.43,2302.17],[266,1042.45,1302.55,1483.75,1824.64,2108.25,2310.71],[267,1046.28,1307.4,1489.31,1831.41,2116.06,2319.26],[268,1050.1,1312.26,1494.88,1838.18,2123.87,2327.81],[269,1053.93,1317.12,1500.44,1844.95,2131.68,2336.35],[270,1057.76,1321.98,1506.01,1851.72,2139.49,2344.9],[271,1061.59,1326.84,1511.57,1858.49,2147.31,2353.45],[272,1065.42,1331.69,1517.14,1865.25,2155.12,2362],[273,1069.25,1336.55,1522.7,1872.02,2162.93,2370.54],[274,1073.08,1341.41,1528.27,1878.79,2170.74,2379.09],[275,1076.91,1346.27,1533.83,1885.56,2178.55,2387.64],[276,1080.74,1351.13,1539.4,1892.33,2186.37,2396.18],[277,1084.57,1355.98,1544.96,1899.1,2194.18,2404.73],[278,1088.39,1360.84,1550.53,1905.87,2201.99,2413.28],[279,1092.22,1365.7,1556.09,1912.64,2209.8,2421.82],[280,1096.05,1370.56,1561.66,1919.41,2217.61,2430.37],[281,1099.88,1375.42,1567.22,1926.18,2225.43,2438.92],[282,1103.71,1380.27,1572.79,1932.94,2233.24,2447.47],[283,1107.54,1385.13,1578.35,1939.71,2241.05,2456.01],[284,1111.37,1389.99,1583.92,1946.48,2248.86,2464.56],[285,1115.2,1394.85,1589.48,1953.25,2256.67,2473.11],[286,1119.03,1399.71,1595.05,1960.02,2264.49,2481.65],[287,1122.86,1404.56,1600.61,1966.79,2272.3,2490.2],[288,1126.68,1409.42,1606.18,1973.56,2280.11,2498.75],[289,1130.51,1414.28,1611.74,1980.33,2287.92,2507.29],[290,1134.34,1419.14,1617.31,1987.1,2295.73,2515.84],[291,1138.17,1424,1622.87,1993.87,2303.55,2524.39],[292,1142,1428.85,1628.44,2000.63,2311.36,2532.94],[293,1145.83,1433.71,1634,2007.4,2319.17,2541.48],[294,1149.66,1438.57,1639.57,2014.17,2326.98,2550.03],[295,1153.49,1443.43,1645.13,2020.94,2334.79,2558.58],[296,1157.32,1448.29,1650.7,2027.71,2342.61,2567.12],[297,1161.15,1453.14,1656.26,2034.48,2350.42,2575.67],[298,1164.97,1458,1661.83,2041.25,2358.23,2584.22],[299,1168.8,1462.86,1667.39,2048.02,2366.04,2592.76],[300,1172.63,1467.72,1672.96,2054.79,2373.85,2601.31]];
const DHL_I_PKG_MED=[[10.5,82.32,113.86,140.23,188.92,233.3,276.81],[11,84.64,116.9,143.66,193.03,239.47,284.26],[11.5,86.95,119.94,147.09,197.15,245.64,291.72],[12,89.27,122.98,150.52,201.26,251.82,299.17],[12.5,91.59,126.01,153.95,205.38,257.99,306.63],[13,93.9,129.05,157.38,209.5,264.17,314.08],[13.5,96.22,132.09,160.81,213.61,270.34,321.54],[14,98.54,135.13,164.24,217.73,276.51,328.99],[14.5,100.86,138.17,167.67,221.84,282.69,336.45],[15,103.17,141.2,171.1,225.96,288.86,343.9],[15.5,105.49,144.24,174.53,230.08,295.04,351.36],[16,107.81,147.28,177.96,234.19,301.21,358.81],[16.5,110.12,150.32,181.39,238.31,307.38,366.27],[17,112.44,153.36,184.82,242.42,313.56,373.72],[17.5,114.76,156.39,188.25,246.54,319.73,381.18],[18,117.07,159.43,191.68,250.66,325.91,388.63],[18.5,119.39,162.47,195.11,254.77,332.08,396.09],[19,121.71,165.51,198.54,258.89,338.25,403.54],[19.5,124.03,168.55,201.97,263,344.43,411],[20,126.34,171.58,205.4,267.12,350.6,418.45],[20.5,128.66,174.62,208.83,271.24,356.78,425.91],[21,130.98,177.66,212.26,275.35,362.95,433.36],[21.5,133.29,180.7,215.69,279.47,369.12,440.82],[22,135.61,183.74,219.12,283.58,375.3,448.27],[22.5,137.93,186.77,222.55,287.7,381.47,455.73],[23,140.24,189.81,225.98,291.82,387.65,463.18],[23.5,142.56,192.85,229.41,295.93,393.82,470.64],[24,144.88,195.89,232.84,300.05,399.99,478.09],[24.5,147.2,198.93,236.27,304.16,406.17,485.55],[25,149.51,201.96,239.7,308.28,412.34,493],[25.5,151.83,205,243.13,312.4,418.52,500.46],[26,154.15,208.04,246.56,316.51,424.69,507.91],[26.5,156.46,211.08,249.99,320.63,430.86,515.37],[27,158.78,214.12,253.42,324.74,437.04,522.82],[27.5,161.1,217.15,256.85,328.86,443.21,530.28],[28,163.41,220.19,260.28,332.98,449.39,537.73],[28.5,165.73,223.23,263.71,337.09,455.56,545.19],[29,168.05,226.27,267.14,341.21,461.73,552.64],[29.5,170.37,229.31,270.57,345.32,467.91,560.1],[30,172.68,232.34,274,349.44,474.08,567.55],[31,177.42,238.48,281.21,358.55,486.63,582.97],[32,182.16,244.61,288.42,367.67,499.17,598.38],[33,186.9,250.74,295.63,376.78,511.71,613.79],[34,191.64,256.87,302.84,385.9,524.26,629.21],[35,196.38,263,310.05,395.01,536.8,644.62],[36,201.12,269.14,317.26,404.12,549.35,660.04],[37,205.86,275.27,324.47,413.24,561.89,675.45],[38,210.59,281.4,331.68,422.35,574.43,690.86],[39,215.33,287.53,338.89,431.47,586.98,706.28],[40,220.07,293.66,346.1,440.58,599.52,721.69],[41,224.81,299.8,353.31,449.69,612.07,737.11],[42,229.55,305.93,360.52,458.81,624.61,752.52],[43,234.29,312.06,367.73,467.92,637.15,767.93],[44,239.03,318.19,374.94,477.04,649.7,783.35],[45,243.77,324.32,382.15,486.15,662.24,798.76],[46,248.51,330.46,389.36,495.26,674.79,814.18],[47,253.25,336.59,396.57,504.38,687.33,829.59],[48,257.98,342.72,403.78,513.49,699.87,845],[49,262.72,348.85,410.99,522.61,712.42,860.42],[50,267.46,354.98,418.2,531.72,724.96,875.83]];
// Valor por kilo arriba de 300 kg (exportación), del mismo PDF.
const DHL_E_PK_300=[4.27,5.45,6.19,7.50,8.68,9.41];

// DHL exportación arriba de 50 kg — TARIFA "MAS 50 KGS" (2026). Es una CUENTA DHL DISTINTA,
// por eso cuando se usa hay que avisarlo: la guía se emite contra otra cuenta.
// Arriba de 50 kg el tarifario es exactamente LINEAL: precio = kilos × valor por kilo.
// Verificado celda por celda contra "TARIFARIO DHL EXPO MAS 50 KGS.pdf" (01/09/2026): las
// 250 filas de 51 a 300 kg × 6 zonas dan kg × rate al centavo, sin una sola excepción.
// El mismo PDF trae la tabla de importación, que coincide al centavo con DHL_I_BIG — o sea
// que la de impo ya cargada y esta son la misma familia de tarifa.
// Debajo de 51 kg esta tarifa tiene tabla propia y es MUCHO más cara (0,5 kg zona 1: 71,18
// contra 24,91 de la de siempre), así que ahí no se mira nunca.
// Y la ventaja grande no es el flete: ESTA CUENTA NO COBRA GoGreen (0,98 USD por kilo
// facturable). En 60 kg son 58,80 USD, más que toda la diferencia de flete. Confirmado por
// Felipe el 01/09; es la misma regla que ya regía en importación arriba de 50 kg.
const DHL_E_50_PK=[4.38,4.98,6.00,6.60,7.50,8.40];
// ── GoGreen: DHL dejó de cobrárselo a Nova (15/12/2026) ───────────────────────
// Felipe, 15/12/2026: "el GoGreen no se nos cobra más en ninguna tarifa, pero nosotros lo
// vamos a estar cobrando para los envíos de menos de 50 kg". Las facturas lo confirman: la
// última guía de la cuenta de siempre con GoGreen es del 22/10/2026 y la primera sin él del
// 27/10/2026 (claude/TARIFA-DHL-2027-ANALISIS-11-12.md). Desde entonces:
//   · COMPRA: el GoGreen no existe (ni en el costo ni al comparar la cuenta de siempre con
//     la +50). Hasta DHL_GOGREEN_COSTO_HASTA sigue en el costo, para que un envío viejo
//     recalculado con su fecha dé lo que DHL facturó.
//   · VENTA: se le cobra al cliente como siempre, USD 0,98 por kilo, hasta 50 kg.
const DHL_GOGREEN_KG=0.98;
const DHL_GOGREEN_COSTO_HASTA='2026-10-26';
function dhlNosCobraGoGreen(fecha){return (fecha||hoyISO())<=DHL_GOGREEN_COSTO_HASTA;}
const MSG_TARIFA_50='Tarifa +50 kg — se despacha por la OTRA cuenta de DHL';
function getDHLE50(zona,pf,pk=DHL_E_50_PK){
  if(!(pf>50))return null;          // debajo de 51 kg esta tarifa nunca compite
  // DHL redondea el peso para arriba al kilo. Arriba de 300 kg la fórmula sigue valiendo:
  // el tarifario corta ahí pero el valor por kilo es el mismo en todo el rango.
  return parseFloat((Math.ceil(pf)*pk[zona-1]).toFixed(2));
}

// DHL importación >50 kg (tarifa 2026)
const DHL_I_BIG_PK=[4.56,5.82,6.75,8.10,9.96,11.76];
const DHL_I_BIG=[
[51,232.56,296.82,344.25,413.10,507.96,599.76],[52,237.12,302.64,351.00,421.20,517.92,611.52],[53,241.68,308.46,357.75,429.30,527.88,623.28],[54,246.24,314.28,364.50,437.40,537.84,635.04],[55,250.80,320.10,371.25,445.50,547.80,646.80],[56,255.36,325.92,378.00,453.60,557.76,658.56],[57,259.92,331.74,384.75,461.70,567.72,670.32],[58,264.48,337.56,391.50,469.80,577.68,682.08],[59,269.04,343.38,398.25,477.90,587.64,693.84],[60,273.60,349.20,405.00,486.00,597.60,705.60],[61,278.16,355.02,411.75,494.10,607.56,717.36],[62,282.72,360.84,418.50,502.20,617.52,729.12],[63,287.28,366.66,425.25,510.30,627.48,740.88],[64,291.84,372.48,432.00,518.40,637.44,752.64],[65,296.40,378.30,438.75,526.50,647.40,764.40],[66,300.96,384.12,445.50,534.60,657.36,776.16],[67,305.52,389.94,452.25,542.70,667.32,787.92],[68,310.08,395.76,459.00,550.80,677.28,799.68],[69,314.64,401.58,465.75,558.90,687.24,811.44],[70,319.20,407.40,472.50,567.00,697.20,823.20],[71,323.76,413.22,479.25,575.10,707.16,834.96],[72,328.32,419.04,486.00,583.20,717.12,846.72],[73,332.88,424.86,492.75,591.30,727.08,858.48],[74,337.44,430.68,499.50,599.40,737.04,870.24],[75,342.00,436.50,506.25,607.50,747.00,882.00],[76,346.56,442.32,513.00,615.60,756.96,893.76],[77,351.12,448.14,519.75,623.70,766.92,905.52],[78,355.68,453.96,526.50,631.80,776.88,917.28],[79,360.24,459.78,533.25,639.90,786.84,929.04],[80,364.80,465.60,540.00,648.00,796.80,940.80],[81,369.36,471.42,546.75,656.10,806.76,952.56],[82,373.92,477.24,553.50,664.20,816.72,964.32],[83,378.48,483.06,560.25,672.30,826.68,976.08],[84,383.04,488.88,567.00,680.40,836.64,987.84],[85,387.60,494.70,573.75,688.50,846.60,999.60],[86,392.16,500.52,580.50,696.60,856.56,1011.36],[87,396.72,506.34,587.25,704.70,866.52,1023.12],[88,401.28,512.16,594.00,712.80,876.48,1034.88],[89,405.84,517.98,600.75,720.90,886.44,1046.64],[90,410.40,523.80,607.50,729.00,896.40,1058.40],[91,414.96,529.62,614.25,737.10,906.36,1070.16],[92,419.52,535.44,621.00,745.20,916.32,1081.92],[93,424.08,541.26,627.75,753.30,926.28,1093.68],[94,428.64,547.08,634.50,761.40,936.24,1105.44],[95,433.20,552.90,641.25,769.50,946.20,1117.20],[96,437.76,558.72,648.00,777.60,956.16,1128.96],[97,442.32,564.54,654.75,785.70,966.12,1140.72],[98,446.88,570.36,661.50,793.80,976.08,1152.48],[99,451.44,576.18,668.25,801.90,986.04,1164.24],[100,456.00,582.00,675.00,810.00,996.00,1176.00],[101,460.56,587.82,681.75,818.10,1005.96,1187.76],[102,465.12,593.64,688.50,826.20,1015.92,1199.52],[103,469.68,599.46,695.25,834.30,1025.88,1211.28],[104,474.24,605.28,702.00,842.40,1035.84,1223.04],[105,478.80,611.10,708.75,850.50,1045.80,1234.80],[106,483.36,616.92,715.50,858.60,1055.76,1246.56],[107,487.92,622.74,722.25,866.70,1065.72,1258.32],[108,492.48,628.56,729.00,874.80,1075.68,1270.08],[109,497.04,634.38,735.75,882.90,1085.64,1281.84],[110,501.60,640.20,742.50,891.00,1095.60,1293.60],[111,506.16,646.02,749.25,899.10,1105.56,1305.36],[112,510.72,651.84,756.00,907.20,1115.52,1317.12],[113,515.28,657.66,762.75,915.30,1125.48,1328.88],[114,519.84,663.48,769.50,923.40,1135.44,1340.64],[115,524.40,669.30,776.25,931.50,1145.40,1352.40],[116,528.96,675.12,783.00,939.60,1155.36,1364.16],[117,533.52,680.94,789.75,947.70,1165.32,1375.92],[118,538.08,686.76,796.50,955.80,1175.28,1387.68],[119,542.64,692.58,803.25,963.90,1185.24,1399.44],[120,547.20,698.40,810.00,972.00,1195.20,1411.20],[121,551.76,704.22,816.75,980.10,1205.16,1422.96],[122,556.32,710.04,823.50,988.20,1215.12,1434.72],[123,560.88,715.86,830.25,996.30,1225.08,1446.48],[124,565.44,721.68,837.00,1004.40,1235.04,1458.24],[125,570.00,727.50,843.75,1012.50,1245.00,1470.00],[126,574.56,733.32,850.50,1020.60,1254.96,1481.76],[127,579.12,739.14,857.25,1028.70,1264.92,1493.52],[128,583.68,744.96,864.00,1036.80,1274.88,1505.28],[129,588.24,750.78,870.75,1044.90,1284.84,1517.04],[130,592.80,756.60,877.50,1053.00,1294.80,1528.80],[131,597.36,762.42,884.25,1061.10,1304.76,1540.56],[132,601.92,768.24,891.00,1069.20,1314.72,1552.32],[133,606.48,774.06,897.75,1077.30,1324.68,1564.08],[134,611.04,779.88,904.50,1085.40,1334.64,1575.84],[135,615.60,785.70,911.25,1093.50,1344.60,1587.60],[136,620.16,791.52,918.00,1101.60,1354.56,1599.36],[137,624.72,797.34,924.75,1109.70,1364.52,1611.12],[138,629.28,803.16,931.50,1117.80,1374.48,1622.88],[139,633.84,808.98,938.25,1125.90,1384.44,1634.64],[140,638.40,814.80,945.00,1134.00,1394.40,1646.40],[141,642.96,820.62,951.75,1142.10,1404.36,1658.16],[142,647.52,826.44,958.50,1150.20,1414.32,1669.92],[143,652.08,832.26,965.25,1158.30,1424.28,1681.68],[144,656.64,838.08,972.00,1166.40,1434.24,1693.44],[145,661.20,843.90,978.75,1174.50,1444.20,1705.20],[146,665.76,849.72,985.50,1182.60,1454.16,1716.96],[147,670.32,855.54,992.25,1190.70,1464.12,1728.72],[148,674.88,861.36,999.00,1198.80,1474.08,1740.48],[149,679.44,867.18,1005.75,1206.90,1484.04,1752.24],[150,684.00,873.00,1012.50,1215.00,1494.00,1764.00],[151,688.56,878.82,1019.25,1223.10,1503.96,1775.76],[152,693.12,884.64,1026.00,1231.20,1513.92,1787.52],[153,697.68,890.46,1032.75,1239.30,1523.88,1799.28],[154,702.24,896.28,1039.50,1247.40,1533.84,1811.04],[155,706.80,902.10,1046.25,1255.50,1543.80,1822.80],[156,711.36,907.92,1053.00,1263.60,1553.76,1834.56],[157,715.92,913.74,1059.75,1271.70,1563.72,1846.32],[158,720.48,919.56,1066.50,1279.80,1573.68,1858.08],[159,725.04,925.38,1073.25,1287.90,1583.64,1869.84],[160,729.60,931.20,1080.00,1296.00,1593.60,1881.60],[161,734.16,937.02,1086.75,1304.10,1603.56,1893.36],[162,738.72,942.84,1093.50,1312.20,1613.52,1905.12],[163,743.28,948.66,1100.25,1320.30,1623.48,1916.88],[164,747.84,954.48,1107.00,1328.40,1633.44,1928.64],[165,752.40,960.30,1113.75,1336.50,1643.40,1940.40],[166,756.96,966.12,1120.50,1344.60,1653.36,1952.16],[167,761.52,971.94,1127.25,1352.70,1663.32,1963.92],[168,766.08,977.76,1134.00,1360.80,1673.28,1975.68],[169,770.64,983.58,1140.75,1368.90,1683.24,1987.44],[170,775.20,989.40,1147.50,1377.00,1693.20,1999.20],[171,779.76,995.22,1154.25,1385.10,1703.16,2010.96],[172,784.32,1001.04,1161.00,1393.20,1713.12,2022.72],[173,788.88,1006.86,1167.75,1401.30,1723.08,2034.48],[174,793.44,1012.68,1174.50,1409.40,1733.04,2046.24],[175,798.00,1018.50,1181.25,1417.50,1743.00,2058.00],[176,802.56,1024.32,1188.00,1425.60,1752.96,2069.76],[177,807.12,1030.14,1194.75,1433.70,1762.92,2081.52],[178,811.68,1035.96,1201.50,1441.80,1772.88,2093.28],[179,816.24,1041.78,1208.25,1449.90,1782.84,2105.04],[180,820.80,1047.60,1215.00,1458.00,1792.80,2116.80],[181,825.36,1053.42,1221.75,1466.10,1802.76,2128.56],[182,829.92,1059.24,1228.50,1474.20,1812.72,2140.32],[183,834.48,1065.06,1235.25,1482.30,1822.68,2152.08],[184,839.04,1070.88,1242.00,1490.40,1832.64,2163.84],[185,843.60,1076.70,1248.75,1498.50,1842.60,2175.60],[186,848.16,1082.52,1255.50,1506.60,1852.56,2187.36],[187,852.72,1088.34,1262.25,1514.70,1862.52,2199.12],[188,857.28,1094.16,1269.00,1522.80,1872.48,2210.88],[189,861.84,1099.98,1275.75,1530.90,1882.44,2222.64],[190,866.40,1105.80,1282.50,1539.00,1892.40,2234.40],[191,870.96,1111.62,1289.25,1547.10,1902.36,2246.16],[192,875.52,1117.44,1296.00,1555.20,1912.32,2257.92],[193,880.08,1123.26,1302.75,1563.30,1922.28,2269.68],[194,884.64,1129.08,1309.50,1571.40,1932.24,2281.44],[195,889.20,1134.90,1316.25,1579.50,1942.20,2293.20],[196,893.76,1140.72,1323.00,1587.60,1952.16,2304.96],[197,898.32,1146.54,1329.75,1595.70,1962.12,2316.72],[198,902.88,1152.36,1336.50,1603.80,1972.08,2328.48],[199,907.44,1158.18,1343.25,1611.90,1982.04,2340.24],[200,912.00,1164.00,1350.00,1620.00,1992.00,2352.00],[210,957.60,1222.20,1417.50,1701.00,2091.60,2469.60],[220,1003.20,1280.40,1485.00,1782.00,2191.20,2587.20],[230,1048.80,1338.60,1552.50,1863.00,2290.80,2704.80],[240,1094.40,1396.80,1620.00,1944.00,2390.40,2822.40],[250,1140.00,1455.00,1687.50,2025.00,2490.00,2940.00],[260,1185.60,1513.20,1755.00,2106.00,2589.60,3057.60],[270,1231.20,1571.40,1822.50,2187.00,2689.20,3175.20],[280,1276.80,1629.60,1890.00,2268.00,2788.80,3292.80],[290,1322.40,1687.80,1957.50,2349.00,2888.40,3410.40],[300,1368.00,1746.00,2025.00,2430.00,2988.00,3528.00]];

// ── Tablas UPS Expedited ──────────────────────────────────────────────────────
const UPS_E_LIQD=[[0.5,18.062,21.901,21.087,27.764,28.941,31.284],[1,19.877,24.75,24.145,30.8,32.626,35.519],[1.5,22.0,27.94,27.566,34.628,36.212,39.831],[2,24.563,31.174,30.811,38.412,39.743,44.198],[2.5,26.554,34.881,34.331,41.734,43.351,48.675],[3,27.731,36.509,36.102,45.078,46.706,52.195],[3.5,29.623,39.072,38.709,48.334,50.776,55.792],[4,31.317,41.657,41.305,51.667,53.328,59.433],[4.5,33.22,44.264,43.923,54.956,56.617,63.041],[5,35.09,46.783,46.519,58.223,59.961,66.638],[5.5,36.641,48.807,48.499,61.006,62.821,70.235],[6,38.456,50.776,50.512,63.69,65.824,73.744],[6.5,39.996,52.734,52.503,66.473,68.673,77.319],[7,41.437,54.747,54.494,68.981,71.566,80.828],[7.5,42.889,56.804,56.507,71.698,74.492,84.392],[8,44.429,58.74,58.487,74.228,77.385,87.934],[8.5,46.178,60.698,60.478,77.055,80.322,91.509],[9,47.729,62.689,62.513,79.849,83.27,95.029],[9.5,48.752,64.658,64.493,82.621,86.141,98.549],[10,50.215,66.638,66.55,85.426,89.122,102.113],[10.5,52.426,69.432,69.311,88.891,92.906,106.612],[11,53.713,70.719,70.125,90.684,94.864,109.142],[11.5,55.429,72.27,72.237,92.411,96.954,111.683],[12,56.155,73.667,73.095,94.49,99.011,114.246],[12.5,57.2,75.152,74.536,96.327,101.057,116.765],[13,58.212,76.582,76.043,98.076,103.059,119.273],[13.5,59.18,77.924,77.451,99.913,105.105,121.825],[14,60.225,79.442,78.947,101.662,107.107,124.322],[14.5,61.116,80.817,80.421,103.477,109.142,126.885],[15,62.15,82.28,81.917,105.248,111.155,129.415],[15.5,63.151,83.677,83.369,107.052,113.223,131.945],[16,64.13,84.898,84.832,108.57,115.302,134.508],[16.5,65.087,86.042,85.47,110.132,117.348,137.027],[17,66.011,86.801,86.075,111.859,119.372,139.557],[17.5,67.111,87.527,86.691,113.674,121.385,142.043],[18,68.101,88.638,88.143,115.401,123.464,144.65],[18.5,69.036,89.969,89.639,117.205,125.224,147.136],[19,70.059,91.234,91.025,119.372,126.478,149.688],[19.5,71.016,92.466,92.389,121.011,129.547,152.273],[20,71.995,93.764,93.456,122.518,131.582,154.77],[20.5,73.304,95.194,94.831,125.246,133.617,157.344],[21,74.305,96.723,96.25,126.049,135.674,159.874],[21.5,75.306,98.703,98.23,127.721,137.709,162.415],[22,76.285,100.947,100.463,129.47,139.755,164.934],[22.5,77.308,103.213,102.663,131.274,141.79,167.42],[23,78.254,105.083,104.445,133.111,143.869,170.016],[23.5,79.266,106.524,105.897,134.299,145.893,172.524],[24,80.267,107.932,107.338,135.432,147.873,174.482],[24.5,81.268,109.384,108.856,137.83,149.963,175.692],[25,82.269,110.781,110.286,140.162,151.998,176.858],[25.5,83.204,111.529,110.869,141.306,154.011,179.245],[26,84.238,112.959,112.288,142.175,155.507,181.687],[26.5,85.217,114.477,113.751,142.813,158.125,184.195],[27,86.251,115.896,115.214,144.232,158.906,186.659],[27.5,87.197,117.348,116.622,145.893,160.809,189.332],[28,88.242,118.778,118.129,147.499,162.91,192.709],[28.5,89.199,119.889,119.559,149.226,164.967,193.842],[29,90.189,121.385,120.78,150.766,166.947,194.678],[29.5,91.234,122.463,122.199,152.46,169.697,195.437],[30,92.136,123.959,123.662,154.099,171.567,196.361],[30.5,93.17,125.356,125.081,155.804,172.447,198.176],[31,94.16,127.105,126.544,157.421,173.294,200.409],[31.5,95.161,128.843,127.974,159.049,174.207,202.664]];
const UPS_E_PK=[2.6015,3.5145,3.509,4.345,4.7685,5.5385];
const UPS_E_MN=[95.161,128.843,127.974,159.049,174.207,202.664];

// UPS_I_LIQD v8: completa hasta 31.5 kg
const UPS_I_LIQD=[[0.5,34.65,42.35,36.112,39.967,53.975,64.816],[1,40.45,50.075,44.64,49.402,68.17,76.528],[1.5,46.225,55.55,53.424,58.956,78.455,86.08],[2,52.45,62.325,61.84,68.408,88.468,95.696],[2.5,57.725,70.4,70.336,77.809,99.144,105.488],[3,61.125,78.275,78.848,86.938,106.845,114.16],[3.5,64.9,87.35,87.392,96.305,115.838,123.024],[4,68.725,94.425,95.12,104.873,124.746,131.616],[4.5,72.8,100.925,102.896,113.22,133.586,140.56],[5,77.05,107.875,113.296,124.984,142.477,155.584],[5.5,80.75,113.95,124.544,137.122,148.087,156.16],[6,84.75,120.125,131.744,145.095,153.697,162.528],[6.5,88.025,126.775,138.624,152.626,159.137,169.296],[7,91.75,133.025,145.328,160.14,164.696,175.728],[7.5,95.9,138.675,152.224,167.773,169.83,182.096],[8,99.525,144.7,158.384,174.352,175.338,188.48],[8.5,102.95,150.5,164.24,180.744,180.795,194.672],[9,106.5,154.775,170.016,187.136,188.088,201.04],[9.5,109.85,160.1,175.76,193.579,193.732,207.424],[10,113.2,162.825,181.328,196.061,197.047,213.76],[10.5,116.925,166.025,188.528,201.586,205.751,214.848],[11,118.925,168.8,195.696,211.157,212.704,220.304],[11.5,123.15,171.8,200.64,213.469,214.302,225.616],[12,125.05,174.65,205.12,218.093,218.178,231.072],[12.5,129.25,177.475,211.008,224.247,224.74,236.448],[13,131.725,179.575,215.536,229.415,229.789,241.888],[13.5,135.525,183.975,220.8,234.821,235.178,247.296],[14,137.35,188.2,224.8,239.292,239.564,252.672],[14.5,141.55,191.6,230.272,245.072,245.31,257.936],[15,143.775,194.75,234.144,249.084,249.441,263.376],[15.5,148.075,198.5,241.6,257.006,257.465,268.672],[16,151.675,202.175,247.328,263.194,263.636,274.128],[16.5,156.3,205.95,252.592,268.889,269.518,279.616],[17,159.5,209.55,256.496,273.071,273.326,284.912],[17.5,163.925,212.525,261.552,278.086,278.528,290.208],[18,167.2,214.85,265.424,283.424,283.9,295.712],[18.5,171.4,217.3,270.576,290.411,290.649,301.056],[19,175.25,219.625,274.496,297.041,297.313,306.448],[19.5,179.75,222.15,279.824,304.487,304.844,311.952],[20,182.025,225.225,284.656,311.865,312.154,317.2],[20.5,185.625,228.375,291.04,311.95,316.081,322.576],[21,188.0,230.65,297.888,317.747,323.748,327.92],[21.5,191.625,236.05,301.84,321.861,331.347,333.392],[22,195.9,240.625,305.696,327.607,338.946,338.832],[22.5,198.975,245.975,312.0,334.441,346.477,344.144],[23,203.375,250.0,317.344,338.453,350.795,349.488],[23.5,207.35,255.325,324.16,345.695,356.49,354.864],[24,211.725,259.875,329.632,352.546,356.609,360.288],[24.5,215.9,265.15,335.136,358.836,362.661,365.728],[25,219.8,269.7,340.624,366.027,368.628,371.088],[25.5,224.05,274.85,346.24,371.875,374.34,376.544],[26,227.975,279.4,351.536,377.791,380.392,381.76],[26.5,232.075,284.7,357.04,383.741,386.257,387.152],[27,236.175,289.15,362.624,389.589,392.224,392.56],[27.5,240.5,294.325,368.064,395.471,398.072,397.968],[28,244.425,298.9,373.552,401.353,403.92,403.424],[28.5,248.275,304.15,378.928,407.099,409.785,408.832],[29,252.575,308.6,384.416,413.049,415.786,414.8],[29.5,256.65,313.6,389.904,419.016,421.685,420.352],[30,260.875,318.35,395.36,424.864,427.72,425.792],[30.5,265.05,322.7,400.944,430.763,434.299,431.408],[31,268.975,327.2,403.728,435.591,438.991,437.712],[31.5,273.075,331.45,404.704,436.509,441.048,444.464]];
const UPS_I_PK=[8.7,10.5625,12.872,13.8805,14.0335,14.136];
const UPS_I_MN=[273.075,331.45,404.704,436.509,441.048,444.464];

// ── Tablas UPS Saver ──────────────────────────────────────────────────────────
// UPS_SE_LIQD v8: completa hasta 31.5 kg
const UPS_SE_LIQD=[[0.5,26.16,23.287,30.54,29.524,42.0,45.405],[1,28.845,26.312,34.98,32.769,47.295,51.54],[1.5,31.935,29.711,39.99,36.839,52.5,57.78],[2,35.625,33.154,44.7,40.843,57.66,64.11],[2.5,38.505,37.081,49.77,44.363,62.865,70.605],[3,40.245,38.83,52.365,47.949,67.74,75.705],[3.5,42.96,41.569,56.085,51.414,73.635,80.94],[4,45.435,44.308,59.865,54.967,77.325,86.16],[4.5,48.21,47.069,63.72,58.443,82.125,91.455],[5,50.925,49.764,67.5,61.93,86.955,96.675],[5.5,53.16,51.898,70.365,64.9,91.14,101.835],[6,55.77,53.999,73.245,67.749,95.475,106.95],[6.5,58.005,56.1,76.125,70.697,99.63,112.155],[7,60.12,58.256,79.065,73.37,103.83,117.27],[7.5,62.22,60.401,81.945,76.241,108.045,122.415],[8,64.47,62.48,84.81,78.936,112.245,127.53],[8.5,66.975,64.57,87.72,81.961,116.49,132.735],[9,69.225,66.682,90.66,84.92,120.75,137.865],[9.5,70.695,68.772,93.54,87.89,124.95,142.95],[10,72.825,70.895,96.525,90.904,129.255,148.11],[10.5,76.035,73.854,100.56,94.534,134.73,154.68],[11,77.925,75.251,101.7,96.459,137.64,158.325],[11.5,80.385,76.868,104.79,98.307,140.64,162.015],[12,81.45,78.386,105.99,100.485,143.565,165.735],[12.5,82.95,79.926,108.09,102.443,146.595,169.365],[13,84.405,81.466,110.28,104.324,149.505,173.04],[13.5,85.8,82.918,112.32,106.271,152.475,176.745],[14,87.315,84.502,114.51,108.13,155.4,180.33],[14.5,88.68,85.987,116.64,110.077,158.325,184.065],[15,90.18,87.516,118.785,111.947,161.265,187.74],[15.5,91.605,88.99,120.915,113.905,164.25,191.4],[16,93.015,90.277,123.03,115.489,167.25,195.105],[16.5,94.41,91.531,123.99,117.161,170.28,198.765],[17,95.76,92.334,124.905,118.998,173.145,202.455],[17.5,97.35,93.093,125.745,120.89,176.055,206.07],[18,98.76,94.27,127.845,122.782,179.085,209.82],[18.5,100.155,95.711,129.99,124.674,181.635,213.465],[19,101.64,97.064,132.045,126.973,183.465,217.11],[19.5,103.05,98.384,133.995,128.711,187.905,220.905],[20,104.415,99.77,135.57,130.295,190.875,224.49],[20.5,106.305,101.233,137.55,133.232,193.815,228.225],[21,107.76,102.916,139.59,134.101,196.83,231.93],[21.5,109.215,105.006,142.455,135.883,199.755,235.605],[22,110.64,107.349,145.725,137.731,202.695,239.235],[22.5,112.155,109.802,148.89,139.645,205.68,242.865],[23,113.49,111.793,151.53,141.57,208.68,246.6],[23.5,114.975,113.3,153.6,142.868,211.62,250.29],[24,116.43,114.796,155.715,144.1,214.53,253.125],[24.5,117.9,116.347,157.89,146.608,217.545,254.865],[25,119.28,117.865,159.99,149.105,220.485,256.575],[25.5,120.72,118.635,160.845,150.337,223.41,260.055],[26,122.22,120.197,162.885,151.239,225.585,263.595],[26.5,123.63,121.792,165.045,151.932,229.425,267.21],[27,125.1,123.31,167.13,153.45,230.55,270.765],[27.5,126.51,124.872,169.215,155.188,233.31,274.65],[28,127.995,126.379,171.375,156.904,236.295,279.555],[28.5,129.42,127.534,173.46,158.741,239.295,281.205],[29,130.83,129.107,175.2,160.391,242.175,282.405],[29.5,132.36,130.284,177.285,162.184,246.165,283.485],[30,133.65,131.879,179.4,163.944,248.865,284.85],[30.5,135.165,133.342,181.47,165.748,250.14,287.46],[31,136.59,135.212,183.57,167.453,251.4,290.745],[31.5,138.015,137.071,185.625,169.18,252.675,294.0]];
const UPS_SE_PK=[3.7575,3.751,5.07,4.598,6.8925,7.9875];
const UPS_SE_MN=[138.015,137.071,185.625,169.18,252.675,294.0];

const UPS_SAVER_ES_IT=[[0.5,40.26,34.89],[1,44.69,38.73],[1.5,50.24,43.54],[2,55.70,48.27],[2.5,60.50,52.43],[3,65.39,56.67],[3.5,70.11,60.76],[4,74.96,64.96],[4.5,79.70,69.07],[5,84.45,73.19],[5.5,88.50,76.70],[6,92.39,80.07],[6.5,96.41,83.55],[7,100.05,86.71],[7.5,103.97,90.10],[8,107.64,93.29],[8.5,111.77,96.86],[9,115.80,100.36],[9.5,119.85,103.87],[10,123.96,107.43],[10.5,128.91,111.72],[11,131.54,114.00],[11.5,134.06,116.18],[12,137.03,118.76],[12.5,139.70,121.07],[13,142.26,123.29],[13.5,144.92,125.59],[14,147.45,127.79],[14.5,150.11,130.09],[15,152.66,132.30],[15.5,155.33,134.62],[16,157.49,136.49],[16.5,159.77,138.46],[17,162.27,140.63],[17.5,164.85,142.87],[18,167.43,145.11],[18.5,170.01,147.34],[19,173.15,150.06],[19.5,175.52,152.11],[20,177.68,153.99],[20.5,181.68,157.46],[21,182.87,158.48],[21.5,185.30,160.59],[22,187.82,162.77],[22.5,190.43,165.04],[23,193.05,167.31],[23.5,194.82,168.84],[24,196.50,170.30],[24.5,199.92,173.26],[25,203.33,176.22],[25.5,205.01,177.67],[26,206.24,178.74],[26.5,207.18,179.56],[27,209.25,181.35],[27.5,211.62,183.40],[28,213.96,185.43],[28.5,216.47,187.60],[29,218.72,189.55],[29.5,221.16,191.67],[30,223.56,193.75],[30.5,226.02,195.88],[31,228.35,197.90],[31.5,230.70,199.94]];
const UPS_SAVER_ES_PK=6.27,UPS_SAVER_IT_PK=5.43;

const UPS_SI_LIQD=[[0.5,36.925,45.05,38.384,42.517,57.426,68.976],[1,42.975,53.25,47.488,52.547,72.522,81.408],[1.5,49.2,59.075,56.816,62.764,83.436,91.6],[2,55.8,66.325,65.76,72.76,94.163,101.824],[2.5,61.425,74.95,74.832,82.756,105.451,112.256],[3,65.05,83.25,83.856,92.514,113.645,121.472],[3.5,69.1,92.975,92.944,102.476,123.216,130.864],[4,73.125,100.425,101.184,111.571,132.736,140.048],[4.5,77.45,107.425,109.488,120.445,142.154,149.504],[5,82.0,114.725,120.512,132.923,151.538,165.488],[5.5,85.9,121.275,132.48,145.894,157.522,166.144],[6,90.15,127.8,140.16,154.326,163.489,172.896],[6.5,93.625,134.875,147.488,162.35,169.286,180.096],[7,97.55,141.5,154.608,170.391,175.219,186.928],[7.5,102.025,147.5,161.936,178.449,180.676,193.728],[8,105.825,153.975,168.464,185.487,186.507,200.512],[8.5,109.575,160.15,174.704,192.304,192.355,207.104],[9,113.325,164.65,180.848,199.07,200.141,213.888],[9.5,116.875,170.3,186.992,205.938,206.04,220.656],[10,120.4,173.225,192.928,208.556,209.644,227.376],[10.5,124.375,176.65,200.592,214.438,218.858,228.544],[11,126.525,179.575,208.192,224.604,226.287,234.4],[11.5,130.95,182.725,213.424,227.12,227.97,240.032],[12,133.025,185.775,218.208,232.016,232.118,245.808],[12.5,137.5,188.75,224.448,238.51,239.139,251.52],[13,140.175,191.075,229.296,244.052,244.409,257.36],[13.5,144.25,195.75,234.896,249.832,250.172,263.04],[14,146.175,200.225,239.168,254.575,254.864,268.752],[14.5,150.575,203.8,244.976,260.695,261.001,274.432],[15,152.9,207.25,249.088,264.996,265.353,280.192],[15.5,157.525,211.25,257.008,273.445,273.904,285.824],[16,161.375,215.15,263.104,279.973,280.466,291.632],[16.5,166.275,219.075,268.688,286.025,286.705,297.456],[17,169.625,222.9,272.864,290.496,290.785,303.136],[17.5,174.425,226.15,278.256,295.8,296.31,308.768],[18,177.825,228.6,282.352,301.512,302.039,314.56],[18.5,182.325,231.2,287.824,308.975,309.179,320.272],[19,186.45,233.6,292.016,316.03,316.285,325.984],[19.5,191.2,236.325,297.68,323.935,324.326,331.84],[20,193.675,239.625,302.816,331.721,332.061,337.456],[20.5,197.425,243.025,309.616,331.908,336.277,343.184],[21,199.95,245.45,316.928,338.028,344.403,348.832],[21.5,203.825,251.175,321.104,342.414,352.495,354.672],[22,208.425,256.0,325.168,348.534,360.536,360.448],[22.5,211.65,261.675,331.904,355.776,368.628,366.144],[23,216.375,265.95,337.584,360.077,373.167,371.808],[23.5,220.6,271.575,344.864,367.761,379.253,377.52],[24,225.25,276.45,350.704,375.054,379.372,383.296],[24.5,229.725,282.075,356.48,381.718,385.798,389.072],[25,233.925,286.825,362.32,389.419,392.139,394.8],[25.5,238.35,292.45,368.352,395.641,398.225,400.576],[26,242.525,297.225,373.936,401.897,404.617,406.144],[26.5,246.825,302.875,379.84,408.221,410.958,411.888],[27,251.25,307.6,385.712,414.477,417.248,417.616],[27.5,255.85,313.025,391.536,420.733,423.453,423.36],[28,260.05,317.975,397.36,426.938,429.692,429.152],[28.5,264.125,323.575,403.12,433.109,435.999,434.928],[29,268.725,328.325,408.928,439.416,442.306,441.312],[29.5,273.0,333.675,414.784,445.723,448.613,447.152],[30,277.575,338.7,420.592,451.996,455.073,452.96],[30.5,281.975,343.275,426.56,458.269,462.009,458.928],[31,286.175,348.1,429.504,463.369,466.99,465.632],[31.5,290.55,352.55,430.528,464.372,469.217,472.832]];
const UPS_SI_PK=[9.25,11.2125,13.68,14.756,14.9175,15.032];
const UPS_SI_MN=[290.55,352.55,430.528,464.372,469.217,472.832];

// ── Tarifario UPS 2027 (rige desde el 20/12/2026) ─────────────────────────────
// "UPS - AR Tarifario 2027 - Exportación e Importación.xlsx" y "UPS - Expo España e Italia -
// SAVER 10-12-26.xlsx", pasados por Felipe el 15/12/2026 (proyecto: tarifas-2027/). Son las
// columnas "Tarifario Líquido" (lista × (1 − descuento de la cuenta)), sección No Documentos.
// Los descuentos son los de 2026. Medido contra las tablas de arriba, celda por celda:
// exportación +6,00 % y importación +5,00 %, parejo en las 6 zonas; España/Italia +6,00 %.
// Las zonas no cambian. Un envío con fecha anterior al 20/12/2026 se sigue cotizando con
// las tablas 2026 (ver tablasUPS): recalcular un envío viejo no le cambia la tarifa.
const UPS_2027_DESDE='2026-12-20';
const UPS_E_LIQD_27=[[0.5,19.151,23.21,22.352,29.425,30.679,33.165],[1,21.065,26.235,25.597,32.648,34.584,37.653],[1.5,23.32,29.612,29.216,36.707,38.39,42.218],[2,26.037,33.044,32.659,40.722,42.13,46.849],[2.5,28.149,36.971,36.388,44.242,45.947,51.601],[3,29.392,38.698,38.269,47.784,49.511,55.33],[3.5,31.405,41.415,41.03,51.238,53.823,59.136],[4,33.198,44.154,43.78,54.769,56.529,62.997],[4.5,35.211,46.915,46.563,58.256,60.016,66.825],[5,37.191,49.588,49.313,61.721,63.558,70.631],[5.5,38.841,51.733,51.414,64.669,66.594,74.448],[6,40.766,53.823,53.548,67.507,69.773,78.166],[6.5,42.394,55.902,55.649,70.466,72.798,81.961],[7,43.923,58.036,57.761,73.117,75.856,85.679],[7.5,45.463,60.214,59.895,75.999,78.958,89.452],[8,47.091,62.26,61.996,78.683,82.027,93.214],[8.5,48.95,64.339,64.108,81.675,85.14,96.998],[9,50.589,66.451,66.264,84.645,88.264,100.727],[9.5,51.678,68.541,68.365,87.582,91.311,104.467],[10,53.229,70.631,70.543,90.552,94.468,108.24],[10.5,55.572,73.601,73.469,94.226,98.483,113.014],[11,56.936,74.965,74.338,96.129,100.551,115.687],[11.5,58.751,76.604,76.571,97.955,102.773,118.382],[12,59.521,78.089,77.484,100.155,104.951,121.099],[12.5,60.632,79.662,79.013,102.102,107.118,123.772],[13,61.71,81.18,80.608,103.961,109.241,126.434],[13.5,62.733,82.599,82.093,105.908,111.408,129.14],[14,63.844,84.205,83.688,107.767,113.531,131.78],[14.5,64.779,85.668,85.25,109.681,115.687,134.497],[15,65.879,87.219,86.834,111.562,117.821,137.181],[15.5,66.935,88.693,88.374,113.476,120.021,139.865],[16,67.98,89.991,89.925,115.082,122.221,142.582],[16.5,68.992,91.201,90.596,116.743,124.388,145.244],[17,69.971,92.004,91.245,118.569,126.533,147.928],[17.5,71.137,92.774,91.894,120.494,128.667,150.568],[18,72.182,93.951,93.434,122.32,130.867,153.329],[18.5,73.183,95.37,95.018,124.234,132.737,155.969],[19,74.261,96.712,96.492,126.533,134.068,158.664],[19.5,75.273,98.01,97.933,128.271,137.324,161.414],[20,76.318,99.385,99.066,129.866,139.48,164.054],[20.5,77.704,100.903,100.518,132.759,141.636,166.782],[21,78.76,102.531,102.025,133.617,143.814,169.466],[21.5,79.827,104.621,104.126,135.388,145.97,172.161],[22,80.861,107.008,106.491,137.236,148.137,174.834],[22.5,81.95,109.406,108.823,139.15,150.293,177.463],[23,82.951,111.386,110.715,141.097,152.504,180.213],[23.5,84.018,112.915,112.255,142.362,154.649,182.875],[24,85.085,114.411,113.773,143.561,156.75,184.954],[24.5,86.141,115.951,115.39,146.102,158.961,186.23],[25,87.208,117.425,116.908,148.577,161.117,187.473],[25.5,88.198,118.217,117.524,149.787,163.251,190.003],[26,89.287,119.735,119.02,150.711,164.835,192.588],[26.5,90.332,121.341,120.571,151.382,167.618,195.25],[27,91.421,122.848,122.122,152.889,168.443,197.857],[27.5,92.433,124.388,123.618,154.649,170.456,200.695],[28,93.533,125.906,125.213,156.354,172.689,204.27],[28.5,94.556,127.083,126.731,158.18,174.867,205.469],[29,95.601,128.667,128.029,159.808,176.968,206.36],[29.5,96.712,129.811,129.536,161.612,179.883,207.163],[30,97.669,131.395,131.087,163.35,181.863,208.142],[30.5,98.758,132.88,132.583,165.154,182.798,210.067],[31,99.814,134.728,134.134,166.87,183.689,212.432],[31.5,100.87,136.576,135.652,168.597,184.657,214.819]];
const UPS_E_PK_27=[2.7665,3.729,3.7235,4.6145,5.06,5.874];
const UPS_E_MN_27=[100.87,136.576,135.652,168.597,184.657,214.819];
const UPS_I_LIQD_27=[[0.5,36.375,44.475,37.92,41.973,56.678,68.064],[1,42.475,52.575,46.88,51.867,71.587,80.352],[1.5,48.525,58.325,56.096,61.897,82.382,90.384],[2,55.075,65.45,64.928,71.825,92.888,100.48],[2.5,60.6,73.925,73.856,81.702,104.108,110.768],[3,64.175,82.2,82.784,91.29,112.183,119.872],[3.5,68.15,91.725,91.76,101.116,121.635,129.168],[4,72.15,99.15,99.872,110.109,130.985,138.192],[4.5,76.45,105.975,108.048,118.881,140.267,147.584],[5,80.9,113.275,118.96,131.24,149.6,163.36],[5.5,84.8,119.65,130.768,143.973,155.499,163.968],[6,89,126.125,138.336,152.354,161.381,170.656],[6.5,92.425,133.125,145.552,160.259,167.093,177.76],[7,96.35,139.675,152.592,168.147,172.924,184.512],[7.5,100.7,145.6,159.84,176.154,178.33,191.2],[8,104.5,151.925,166.304,183.073,184.11,197.904],[8.5,108.1,158.025,172.448,189.788,189.839,204.4],[9,111.825,162.525,178.512,196.486,197.489,211.088],[9.5,115.35,168.1,184.544,203.252,203.422,217.792],[10,118.85,170.975,190.4,205.87,206.907,224.448],[10.5,122.775,174.325,197.952,211.667,216.036,225.584],[11,124.875,177.25,205.488,221.714,223.346,231.312],[11.5,129.3,180.4,210.672,224.145,225.012,236.896],[12,131.3,183.375,215.376,228.99,229.092,242.624],[12.5,135.725,186.35,221.552,235.467,235.977,248.272],[13,138.3,188.55,226.32,240.89,241.281,253.984],[13.5,142.3,193.175,231.84,246.568,246.942,259.664],[14,144.225,197.6,236.048,251.26,251.549,265.312],[14.5,148.625,201.175,241.792,257.329,257.584,270.832],[15,150.975,204.5,245.856,261.545,261.919,276.544],[15.5,155.475,208.425,253.68,269.858,270.334,282.112],[16,159.25,212.275,259.696,276.352,276.811,287.84],[16.5,164.125,216.25,265.216,282.336,282.999,293.6],[17,167.475,220.025,269.328,286.722,286.994,299.152],[17.5,172.125,223.15,274.624,291.992,292.451,304.72],[18,175.55,225.6,278.688,297.602,298.095,310.496],[18.5,179.975,228.175,284.112,304.929,305.184,316.112],[19,184.025,230.6,288.224,311.899,312.171,321.776],[19.5,188.75,233.25,293.808,319.719,320.093,327.552],[20,191.125,236.475,298.896,327.454,327.76,333.056],[20.5,194.9,239.8,305.6,327.556,331.891,338.704],[21,197.4,242.175,312.784,333.642,339.932,344.32],[21.5,201.2,247.85,316.928,337.96,347.922,350.064],[22,205.7,252.65,320.976,343.995,355.895,355.776],[22.5,208.925,258.275,327.6,351.169,363.8,361.344],[23,213.55,262.5,333.216,355.368,368.339,366.96],[23.5,217.725,268.1,340.368,362.984,374.323,372.608],[24,222.3,272.875,346.112,370.175,374.442,378.304],[24.5,226.7,278.4,351.888,376.771,380.8,384.016],[25,230.8,283.175,357.648,384.336,387.056,389.648],[25.5,235.25,288.6,363.552,390.473,393.057,395.376],[26,239.375,293.375,369.12,396.678,399.415,400.848],[26.5,243.675,298.925,374.896,402.934,405.569,406.512],[27,247.975,303.6,380.752,409.071,411.842,412.192],[27.5,252.525,309.05,386.464,415.242,417.979,417.872],[28,256.65,313.85,392.224,421.413,424.116,423.6],[28.5,260.7,319.35,397.872,427.448,430.27,429.28],[29,265.2,324.025,403.632,433.704,436.577,435.536],[29.5,269.475,329.275,409.392,439.96,442.765,441.376],[30,273.925,334.275,415.136,446.114,449.106,447.088],[30.5,278.3,338.825,420.992,452.302,456.008,452.976],[31,282.425,343.55,423.92,457.368,460.938,459.6],[31.5,286.725,348.025,424.944,458.337,463.097,466.688]];
const UPS_I_PK_27=[9.1375,11.1,13.52,14.5775,14.739,14.848];
const UPS_I_MN_27=[286.725,348.025,424.944,458.337,463.097,466.688];
const UPS_SE_LIQD_27=[[0.5,27.735,24.684,32.37,31.295,44.52,48.135],[1,30.57,27.896,37.08,34.738,50.13,54.63],[1.5,33.855,31.493,42.39,39.05,55.65,61.245],[2,37.77,35.145,47.385,43.296,61.125,67.95],[2.5,40.815,39.303,52.755,47.025,66.63,74.835],[3,42.66,41.162,55.5,50.831,71.805,80.25],[3.5,45.54,44.066,59.445,54.494,78.06,85.8],[4,48.165,46.97,63.45,58.267,81.96,91.335],[4.5,51.105,49.896,67.545,61.952,87.06,96.945],[5,53.985,52.745,71.55,65.648,92.175,102.48],[5.5,56.355,55.011,74.58,68.794,96.615,107.94],[6,59.115,57.244,77.64,71.819,101.205,113.37],[6.5,61.485,59.466,80.7,74.943,105.615,118.89],[7,63.72,61.754,83.805,77.77,110.055,124.305],[7.5,65.955,64.02,86.865,80.817,114.525,129.765],[8,68.34,66.231,89.895,83.677,118.98,135.18],[8.5,70.995,68.442,92.985,86.878,123.48,140.7],[9,73.38,70.686,96.105,90.013,127.995,146.13],[9.5,74.94,72.897,99.15,93.159,132.45,151.53],[10,77.19,75.152,102.315,96.36,137.01,156.99],[10.5,80.595,78.287,106.59,100.21,142.815,163.965],[11,82.605,79.761,107.805,102.245,145.905,167.82],[11.5,85.215,81.477,111.075,104.203,149.085,171.735],[12,86.34,83.094,112.35,106.513,152.175,175.68],[12.5,87.93,84.722,114.57,108.592,155.385,179.52],[13,89.475,86.35,116.895,110.583,158.475,183.42],[13.5,90.945,87.89,119.055,112.651,161.625,187.35],[14,92.55,89.573,121.38,114.62,164.73,191.145],[14.5,94.005,91.146,123.645,116.677,167.82,195.105],[15,95.595,92.763,125.91,118.668,170.94,199.005],[15.5,97.095,94.325,128.175,120.736,174.105,202.89],[16,98.595,95.689,130.41,122.419,177.285,206.805],[16.5,100.08,97.02,131.43,124.19,180.495,210.69],[17,101.505,97.878,132.405,126.137,183.54,214.605],[17.5,103.185,98.681,133.29,128.139,186.615,218.43],[18,104.685,99.924,135.51,130.152,189.825,222.405],[18.5,106.17,101.453,137.79,132.154,192.54,226.275],[19,107.745,102.883,139.965,134.596,194.475,230.13],[19.5,109.23,104.291,142.035,136.433,199.185,234.165],[20,110.685,105.754,143.7,138.116,202.335,237.96],[20.5,112.68,107.305,145.8,141.229,205.44,241.92],[21,114.225,109.087,147.96,142.142,208.635,245.85],[21.5,115.77,111.309,151.005,144.034,211.74,249.735],[22,117.285,113.795,154.47,145.992,214.86,253.59],[22.5,118.89,116.391,157.83,148.027,218.025,257.43],[23,120.3,118.503,160.62,150.062,221.205,261.39],[23.5,121.875,120.098,162.81,151.437,224.31,265.305],[24,123.42,121.682,165.06,152.746,227.4,268.32],[24.5,124.98,123.332,167.37,155.408,230.595,270.15],[25,126.435,124.938,169.59,158.048,233.715,271.965],[25.5,127.965,125.752,170.49,159.357,236.82,275.655],[26,129.555,127.413,172.665,160.314,239.115,279.405],[26.5,131.055,129.096,174.945,161.051,243.195,283.245],[27,132.6,130.713,177.165,162.657,244.38,287.01],[27.5,134.1,132.363,179.37,164.494,247.305,291.135],[28,135.675,133.958,181.665,166.32,250.47,296.325],[28.5,137.19,135.19,183.87,168.267,253.65,298.08],[29,138.675,136.851,185.715,170.016,256.71,299.355],[29.5,140.295,138.105,187.92,171.919,260.94,300.495],[30,141.675,139.788,190.17,173.778,263.79,301.935],[30.5,143.28,141.339,192.36,175.692,265.155,304.71],[31,144.78,143.33,194.58,177.496,266.49,308.19],[31.5,146.295,145.299,196.77,179.333,267.84,311.64]];
const UPS_SE_PK_27=[3.99,3.9765,5.3775,4.8785,7.3125,8.4675];
const UPS_SE_MN_27=[146.295,145.299,196.77,179.333,267.84,311.64];
const UPS_SI_LIQD_27=[[0.5,38.775,47.3,40.304,44.642,60.299,72.432],[1,45.125,55.925,49.856,55.182,76.143,85.472],[1.5,51.65,62.025,59.664,65.909,87.601,96.176],[2,58.6,69.65,69.056,76.398,98.872,106.912],[2.5,64.5,78.7,78.576,86.887,110.721,117.872],[3,68.3,87.425,88.048,97.138,119.323,127.552],[3.5,72.55,97.625,97.584,107.593,129.37,137.408],[4,76.775,105.45,106.24,117.147,139.366,147.056],[4.5,81.325,112.8,114.96,126.463,149.26,156.976],[5,86.1,120.45,126.544,139.57,159.12,173.76],[5.5,90.2,127.35,139.104,153.187,165.393,174.448],[6,94.65,134.2,147.168,162.044,171.666,181.536],[6.5,98.3,141.625,154.864,170.476,177.752,189.104],[7,102.425,148.575,162.336,178.908,183.974,196.272],[7.5,107.125,154.875,170.032,187.374,189.703,203.408],[8,111.125,161.675,176.88,194.769,195.84,210.544],[8.5,115.05,168.15,183.44,201.926,201.977,217.456],[9,119,172.875,189.888,209.032,210.154,224.576],[9.5,122.725,178.825,196.336,216.24,216.342,231.696],[10,126.425,181.875,202.576,218.977,220.133,238.752],[10.5,130.6,185.475,210.624,225.165,229.806,239.968],[11,132.85,188.55,218.608,235.841,237.609,246.128],[11.5,137.5,191.85,224.096,238.476,239.377,252.032],[12,139.675,195.075,229.12,243.61,243.729,258.096],[12.5,144.375,198.2,235.664,250.444,251.09,264.096],[13,147.175,200.625,240.768,256.258,256.632,270.224],[13.5,151.475,205.55,246.64,262.327,262.684,276.192],[14,153.475,210.225,251.12,267.308,267.614,282.192],[14.5,158.1,214,257.232,273.734,274.057,288.16],[15,160.55,217.625,261.536,278.239,278.613,294.208],[15.5,165.4,221.825,269.856,287.113,287.606,300.112],[16,169.45,225.9,276.256,293.964,294.491,306.208],[16.5,174.6,230.025,282.128,300.322,301.036,312.336],[17,178.1,234.05,286.512,305.014,305.32,318.288],[17.5,183.15,237.45,292.176,310.59,311.134,324.208],[18,186.725,240.025,296.464,316.591,317.135,330.288],[18.5,191.45,242.75,302.208,324.428,324.632,336.288],[19,195.775,245.275,306.624,331.84,332.095,342.288],[19.5,200.75,248.15,312.56,340.136,340.544,348.432],[20,203.35,251.6,317.952,348.313,348.67,354.336],[20.5,207.3,255.175,325.104,348.5,353.09,360.336],[21,209.95,257.725,332.768,354.926,361.624,366.272],[21.5,214.025,263.725,337.152,359.533,370.124,372.4],[22,218.85,268.8,341.424,365.959,378.556,378.464],[22.5,222.225,274.75,348.496,373.558,387.056,384.448],[23,227.2,279.25,354.464,378.08,391.833,390.4],[23.5,231.625,285.15,362.112,386.155,398.208,396.4],[24,236.525,290.275,368.24,393.805,398.344,402.464],[24.5,241.2,296.175,374.304,400.809,405.093,408.528],[25,245.625,301.175,380.432,408.884,411.74,414.544],[25.5,250.275,307.075,386.768,415.429,418.132,420.608],[26,254.65,312.075,392.64,421.991,424.847,426.448],[26.5,259.175,318.025,398.832,428.638,431.511,432.48],[27,263.825,322.975,404.992,435.2,438.107,438.496],[27.5,268.65,328.675,411.12,441.762,444.618,444.528],[28,273.05,333.875,417.232,448.29,451.18,450.608],[28.5,277.325,339.75,423.28,454.767,457.793,456.672],[29,282.15,344.75,429.376,461.38,464.423,463.376],[29.5,286.65,350.35,435.52,468.01,471.036,469.504],[30,291.45,355.625,441.616,474.589,477.819,475.616],[30.5,296.075,360.45,447.888,481.185,485.112,481.872],[31,300.475,365.5,450.976,486.54,490.348,488.912],[31.5,305.075,370.175,452.048,487.594,492.677,496.48]];
const UPS_SI_PK_27=[9.7125,11.775,14.368,15.4955,15.6655,15.784];
const UPS_SI_MN_27=[305.075,370.175,452.048,487.594,492.677,496.48];
const UPS_SAVER_ES_IT_27=[[0.5,42.68,36.99],[1,47.37,41.05],[1.5,53.25,46.15],[2,59.04,51.17],[2.5,64.13,55.58],[3,69.32,60.07],[3.5,74.31,64.4],[4,79.46,68.86],[4.5,84.48,73.22],[5,89.52,77.58],[5.5,93.81,81.3],[6,97.94,84.88],[6.5,102.2,88.57],[7,106.05,91.91],[7.5,110.21,95.51],[8,114.11,98.89],[8.5,118.47,102.67],[9,122.75,106.38],[9.5,127.04,110.1],[10,131.4,113.88],[10.5,136.65,118.43],[11,139.43,120.84],[11.5,142.1,123.15],[12,145.25,125.88],[12.5,148.08,128.34],[13,150.8,130.69],[13.5,153.62,133.13],[14,156.3,135.46],[14.5,159.11,137.89],[15,161.82,140.24],[15.5,164.64,142.69],[16,166.94,144.68],[16.5,169.35,146.77],[17,172.01,149.07],[17.5,174.74,151.44],[18,177.48,153.82],[18.5,180.21,156.18],[19,183.54,159.07],[19.5,186.05,161.24],[20,188.34,163.23],[20.5,192.59,166.91],[21,193.83,167.99],[21.5,196.41,170.22],[22,199.08,172.54],[22.5,201.86,174.94],[23,204.63,177.35],[23.5,206.51,178.97],[24,208.29,180.52],[24.5,211.92,183.66],[25,215.52,186.78],[25.5,217.31,188.33],[26,218.61,189.46],[26.5,219.62,190.33],[27,221.81,192.23],[27.5,224.31,194.4],[28,226.8,196.56],[28.5,229.46,198.86],[29,231.84,200.93],[29.5,234.44,203.18],[30,236.97,205.37],[30.5,239.58,207.64],[31,242.04,209.77],[31.5,244.55,211.94]];
const UPS_SAVER_ES_PK_27=6.65,UPS_SAVER_IT_PK_27=5.77;
function ups2027(fecha){return (fecha||hoyISO())>=UPS_2027_DESDE;}
// Las tres piezas de una tarifa UPS (tabla hasta 31,5 kg, valor por kilo y mínimo) según
// servicio ('E' Expedited | 'S' Saver), sentido y FECHA del envío.
function tablasUPS(serv,tipo,fecha){
  const n=ups2027(fecha),imp=tipo==='import';
  if(serv==='S')return imp
    ?{liqd:n?UPS_SI_LIQD_27:UPS_SI_LIQD,pk:n?UPS_SI_PK_27:UPS_SI_PK,mn:n?UPS_SI_MN_27:UPS_SI_MN}
    :{liqd:n?UPS_SE_LIQD_27:UPS_SE_LIQD,pk:n?UPS_SE_PK_27:UPS_SE_PK,mn:n?UPS_SE_MN_27:UPS_SE_MN};
  return imp
    ?{liqd:n?UPS_I_LIQD_27:UPS_I_LIQD,pk:n?UPS_I_PK_27:UPS_I_PK,mn:n?UPS_I_MN_27:UPS_I_MN}
    :{liqd:n?UPS_E_LIQD_27:UPS_E_LIQD,pk:n?UPS_E_PK_27:UPS_E_PK,mn:n?UPS_E_MN_27:UPS_E_MN};
}

// ── Funciones de lookup ───────────────────────────────────────────────────────

function getPesoVol(l,a,al){return Math.ceil((l*a*al)/5000*2)/2;}

// ── DHL 2027 ── rige desde el 01/01/2027 ("Ratecard as of: 01-Jan-2027") ────────────────
// Los cuatro tarifarios que pasó Felipe (tarifas-2027/: EXPO, IMPO, EXPO +50 e IMPO +50),
// copiados celda por celda. Contra 2026: paquetes expo +6,72 % promedio (5,43 a 7,79),
// paquetes impo +6,74 %, documentos expo +8,10 %, documentos impo +6,90 %, y las dos cuentas
// +50 suben 7,0 %. Las zonas no cambian. Las +50 siguen siendo kilos × valor por kilo (250
// filas × 6 zonas, sin excepción). Hasta el 31/12/2026 el motor sigue usando las de arriba:
// un envío viejo recalculado con su fecha da lo mismo que antes.
const DHL_2027_DESDE='2027-01-01';
const DHL_E_PKG_27=[[0.5,26.39,28.35,30.59,39.06,45.57,50.05],[1,29.33,32.2,34.79,44.24,51.73,56.77],[1.5,32.27,36.12,39.13,49.42,57.89,63.56],[2,35.21,40.04,43.47,54.6,64.05,70.35],[2.5,38.15,43.96,47.74,59.78,70.21,77.14],[3,41.09,47.39,51.52,64.68,75.39,82.95],[3.5,44.03,50.82,55.3,69.58,80.57,88.76],[4,46.97,54.25,59.08,74.48,85.75,94.57],[4.5,49.91,57.68,62.86,79.38,90.93,100.38],[5,52.85,61.11,66.64,84.28,96.11,106.19],[5.5,55.16,63.7,69.58,88.48,101.01,111.65],[6,57.47,66.29,72.52,92.68,105.91,117.11],[6.5,59.78,68.88,75.46,96.88,110.81,122.57],[7,62.09,71.47,78.4,101.08,115.71,128.03],[7.5,64.4,74.06,81.34,105.28,120.61,133.49],[8,66.71,76.65,84.28,109.48,125.51,138.95],[8.5,69.02,79.24,87.22,113.68,130.41,144.41],[9,71.33,81.83,90.16,117.88,135.31,149.87],[9.5,73.64,84.42,93.1,122.08,140.21,155.33],[10,75.95,87.01,96.04,126.28,145.11,160.79]];
const DHL_E_DOC_27=[[0.5,17.29,17.85,19.04,26.18,31.78,35.28],[1,22.47,24.22,26.04,33.81,37.73,42.14],[1.5,27.51,30.66,33.11,41.16,43.75,49],[2,32.55,37.1,40.18,48.51,49.77,55.86]];
const DHL_I_PKG_27=[[0.5,33.04,38.22,42.21,56.42,69.16,80.43],[1,35.91,43.54,51.31,65.73,80.22,93.17],[1.5,38.78,48.86,57.89,75.04,91.28,105.91],[2,41.65,54.18,64.47,84.35,102.34,118.65],[2.5,44.52,59.5,71.05,93.66,113.4,131.39],[3,47.39,64.12,77.63,102.62,124.39,143.85],[3.5,50.26,68.74,84.21,111.58,135.38,156.31],[4,53.13,73.36,90.79,120.54,146.37,168.77],[4.5,56,77.98,97.37,129.5,157.36,181.23],[5,58.87,82.6,103.95,138.46,168.35,193.69],[5.5,61.53,86.17,108.15,144.34,175.84,203.07],[6,64.19,89.74,112.35,150.22,183.33,212.45],[6.5,66.85,93.31,116.55,156.1,190.82,221.83],[7,69.51,96.88,120.75,161.98,198.31,231.21],[7.5,72.17,100.45,124.95,167.86,205.8,240.59],[8,74.83,104.02,129.15,173.74,213.29,249.97],[8.5,77.49,107.59,133.35,179.62,220.78,259.35],[9,80.15,111.16,137.55,185.5,228.27,268.73],[9.5,82.81,114.73,141.75,191.38,235.76,278.11],[10,85.47,118.3,145.95,197.26,243.25,287.49]];
const DHL_I_DOC_27=[[0.5,21.35,25.97,30.87,39.06,52.36,59.57],[1,27.3,32.34,39.97,48.02,63.07,70.42],[1.5,31.5,38.22,47.6,55.93,72.24,79.73],[2,35.7,44.1,55.23,63.84,81.41,89.04]];
const DHL_E_PKG_BIG_27=[[10.5,77.84,88.9,98.28,128.94,148.47,164.57],[11,79.73,90.79,100.52,131.6,151.83,168.35],[11.5,81.62,92.68,102.76,134.26,155.19,172.13],[12,83.51,94.57,105,136.92,158.55,175.91],[12.5,85.4,96.46,107.24,139.58,161.91,179.69],[13,87.29,98.35,109.48,142.24,165.27,183.47],[13.5,89.18,100.24,111.72,144.9,168.63,187.25],[14,91.07,102.13,113.96,147.56,171.99,191.03],[14.5,92.96,104.02,116.2,150.22,175.35,194.81],[15,94.85,105.91,118.44,152.88,178.71,198.59],[15.5,96.74,107.8,120.68,155.54,182.07,202.37],[16,98.63,109.69,122.92,158.2,185.43,206.15],[16.5,100.52,111.58,125.16,160.86,188.79,209.93],[17,102.41,113.47,127.4,163.52,192.15,213.71],[17.5,104.3,115.36,129.64,166.18,195.51,217.49],[18,106.19,117.25,131.88,168.84,198.87,221.27],[18.5,108.08,119.14,134.12,171.5,202.23,225.05],[19,109.97,121.03,136.36,174.16,205.59,228.83],[19.5,111.86,122.92,138.6,176.82,208.95,232.61],[20,113.75,124.81,140.84,179.48,212.31,236.39],[20.5,115.64,127.19,143.5,182.84,216.16,240.66],[21,117.53,129.57,146.16,186.2,220.01,244.93],[21.5,119.42,131.95,148.82,189.56,223.86,249.2],[22,121.31,134.33,151.48,192.92,227.71,253.47],[22.5,123.2,136.71,154.14,196.28,231.56,257.74],[23,125.09,139.09,156.8,199.64,235.41,262.01],[23.5,126.98,141.47,159.46,203,239.26,266.28],[24,128.87,143.85,162.12,206.36,243.11,270.55],[24.5,130.76,146.23,164.78,209.72,246.96,274.82],[25,132.65,148.61,167.44,213.08,250.81,279.09],[25.5,134.54,150.99,170.1,216.44,254.66,283.36],[26,136.43,153.37,172.76,219.8,258.51,287.63],[26.5,138.32,155.75,175.42,223.16,262.36,291.9],[27,140.21,158.13,178.08,226.52,266.21,296.17],[27.5,142.1,160.51,180.74,229.88,270.06,300.44],[28,143.99,162.89,183.4,233.24,273.91,304.71],[28.5,145.88,165.27,186.06,236.6,277.76,308.98],[29,147.77,167.65,188.72,239.96,281.61,313.25],[29.5,149.66,170.03,191.38,243.32,285.46,317.52],[30,151.55,172.41,194.04,246.68,289.31,321.79],[31,155.54,177.45,199.71,253.68,297.5,330.82],[32,159.53,182.49,205.38,260.68,305.69,339.85],[33,163.52,187.53,211.05,267.68,313.88,348.88],[34,167.51,192.57,216.72,274.68,322.07,357.91],[35,171.5,197.61,222.39,281.68,330.26,366.94],[36,175.49,202.65,228.06,288.68,338.45,375.97],[37,179.48,207.69,233.73,295.68,346.64,385],[38,183.47,212.73,239.4,302.68,354.83,394.03],[39,187.46,217.77,245.07,309.68,363.02,403.06],[40,191.45,222.81,250.74,316.68,371.21,412.09],[41,195.44,227.85,256.41,323.68,379.4,421.12],[42,199.43,232.89,262.08,330.68,387.59,430.15],[43,203.42,237.93,267.75,337.68,395.78,439.18],[44,207.41,242.97,273.42,344.68,403.97,448.21],[45,211.4,248.01,279.09,351.68,412.16,457.24],[46,215.39,253.05,284.76,358.68,420.35,466.27],[47,219.38,258.09,290.43,365.68,428.54,475.3],[48,223.37,263.13,296.1,372.68,436.73,484.33],[49,227.36,268.17,301.77,379.68,444.92,493.36],[50,231.35,273.21,307.44,386.68,453.11,502.39],[51,235.34,278.25,313.11,393.68,461.3,511.42],[52,239.33,283.29,318.78,400.68,469.49,520.45],[53,243.32,288.33,324.45,407.68,477.68,529.48],[54,247.31,293.37,330.12,414.68,485.87,538.51],[55,251.3,298.41,335.79,421.68,494.06,547.54],[56,255.29,303.45,341.46,428.68,502.25,556.57],[57,259.28,308.49,347.13,435.68,510.44,565.6],[58,263.27,313.53,352.8,442.68,518.63,574.63],[59,267.26,318.57,358.47,449.68,526.82,583.66],[60,271.25,323.61,364.14,456.68,535.01,592.69],[61,275.24,328.65,369.81,463.68,543.2,601.72],[62,279.23,333.69,375.48,470.68,551.39,610.75],[63,283.22,338.73,381.15,477.68,559.58,619.78],[64,287.21,343.77,386.82,484.68,567.77,628.81],[65,291.2,348.81,392.49,491.68,575.96,637.84],[66,295.19,353.85,398.16,498.68,584.15,646.87],[67,299.18,358.89,403.83,505.68,592.34,655.9],[68,303.17,363.93,409.5,512.68,600.53,664.93],[69,307.16,368.97,415.17,519.68,608.72,673.96],[70,311.15,374.01,420.84,526.68,616.91,682.99],[71,315.21,379.19,426.79,533.89,625.24,692.16],[72,319.27,384.37,432.74,541.1,633.57,701.33],[73,323.33,389.55,438.69,548.31,641.9,710.5],[74,327.39,394.73,444.64,555.52,650.23,719.67],[75,331.45,399.91,450.59,562.73,658.56,728.84],[76,335.51,405.09,456.54,569.94,666.89,738.01],[77,339.57,410.27,462.49,577.15,675.22,747.18],[78,343.63,415.45,468.44,584.36,683.55,756.35],[79,347.69,420.63,474.39,591.57,691.88,765.52],[80,351.75,425.81,480.34,598.78,700.21,774.69],[81,355.81,430.99,486.29,605.99,708.54,783.86],[82,359.87,436.17,492.24,613.2,716.87,793.03],[83,363.93,441.35,498.19,620.41,725.2,802.2],[84,367.99,446.53,504.14,627.62,733.53,811.37],[85,372.05,451.71,510.09,634.83,741.86,820.54],[86,376.11,456.89,516.04,642.04,750.19,829.71],[87,380.17,462.07,521.99,649.25,758.52,838.88],[88,384.23,467.25,527.94,656.46,766.85,848.05],[89,388.29,472.43,533.89,663.67,775.18,857.22],[90,392.35,477.61,539.84,670.88,783.51,866.39],[91,396.41,482.79,545.79,678.09,791.84,875.56],[92,400.47,487.97,551.74,685.3,800.17,884.73],[93,404.53,493.15,557.69,692.51,808.5,893.9],[94,408.59,498.33,563.64,699.72,816.83,903.07],[95,412.65,503.51,569.59,706.93,825.16,912.24],[96,416.71,508.69,575.54,714.14,833.49,921.41],[97,420.77,513.87,581.49,721.35,841.82,930.58],[98,424.83,519.05,587.44,728.56,850.15,939.75],[99,428.89,524.23,593.39,735.77,858.48,948.92],[100,432.95,529.41,599.34,742.98,866.81,958.09],[101,437.01,534.59,605.29,750.19,875.14,967.26],[102,441.07,539.77,611.24,757.4,883.47,976.43],[103,445.13,544.95,617.19,764.61,891.8,985.6],[104,449.19,550.13,623.14,771.82,900.13,994.77],[105,453.25,555.31,629.09,779.03,908.46,1003.94],[106,457.31,560.49,635.04,786.24,916.79,1013.11],[107,461.37,565.67,640.99,793.45,925.12,1022.28],[108,465.43,570.85,646.94,800.66,933.45,1031.45],[109,469.49,576.03,652.89,807.87,941.78,1040.62],[110,473.55,581.21,658.84,815.08,950.11,1049.79],[111,477.61,586.39,664.79,822.29,958.44,1058.96],[112,481.67,591.57,670.74,829.5,966.77,1068.13],[113,485.73,596.75,676.69,836.71,975.1,1077.3],[114,489.79,601.93,682.64,843.92,983.43,1086.47],[115,493.85,607.11,688.59,851.13,991.76,1095.64],[116,497.91,612.29,694.54,858.34,1000.09,1104.81],[117,501.97,617.47,700.49,865.55,1008.42,1113.98],[118,506.03,622.65,706.44,872.76,1016.75,1123.15],[119,510.09,627.83,712.39,879.97,1025.08,1132.32],[120,514.15,633.01,718.34,887.18,1033.41,1141.49],[121,518.21,638.19,724.29,894.39,1041.74,1150.66],[122,522.27,643.37,730.24,901.6,1050.07,1159.83],[123,526.33,648.55,736.19,908.81,1058.4,1169],[124,530.39,653.73,742.14,916.02,1066.73,1178.17],[125,534.45,658.91,748.09,923.23,1075.06,1187.34],[126,538.51,664.09,754.04,930.44,1083.39,1196.51],[127,542.57,669.27,759.99,937.65,1091.72,1205.68],[128,546.63,674.45,765.94,944.86,1100.05,1214.85],[129,550.69,679.63,771.89,952.07,1108.38,1224.02],[130,554.75,684.81,777.84,959.28,1116.71,1233.19],[131,558.81,689.99,783.79,966.49,1125.04,1242.36],[132,562.87,695.17,789.74,973.7,1133.37,1251.53],[133,566.93,700.35,795.69,980.91,1141.7,1260.7],[134,570.99,705.53,801.64,988.12,1150.03,1269.87],[135,575.05,710.71,807.59,995.33,1158.36,1279.04],[136,579.11,715.89,813.54,1002.54,1166.69,1288.21],[137,583.17,721.07,819.49,1009.75,1175.02,1297.38],[138,587.23,726.25,825.44,1016.96,1183.35,1306.55],[139,591.29,731.43,831.39,1024.17,1191.68,1315.72],[140,595.35,736.61,837.34,1031.38,1200.01,1324.89],[141,599.41,741.79,843.29,1038.59,1208.34,1334.06],[142,603.47,746.97,849.24,1045.8,1216.67,1343.23],[143,607.53,752.15,855.19,1053.01,1225,1352.4],[144,611.59,757.33,861.14,1060.22,1233.33,1361.57],[145,615.65,762.51,867.09,1067.43,1241.66,1370.74],[146,619.71,767.69,873.04,1074.64,1249.99,1379.91],[147,623.77,772.87,878.99,1081.85,1258.32,1389.08],[148,627.83,778.05,884.94,1089.06,1266.65,1398.25],[149,631.89,783.23,890.89,1096.27,1274.98,1407.42],[150,635.95,788.41,896.84,1103.48,1283.31,1416.59],[151,640.01,793.59,902.79,1110.69,1291.64,1425.76],[152,644.07,798.77,908.74,1117.9,1299.97,1434.93],[153,648.13,803.95,914.69,1125.11,1308.3,1444.1],[154,652.19,809.13,920.64,1132.32,1316.63,1453.27],[155,656.25,814.31,926.59,1139.53,1324.96,1462.44],[156,660.31,819.49,932.54,1146.74,1333.29,1471.61],[157,664.37,824.67,938.49,1153.95,1341.62,1480.78],[158,668.43,829.85,944.44,1161.16,1349.95,1489.95],[159,672.49,835.03,950.39,1168.37,1358.28,1499.12],[160,676.55,840.21,956.34,1175.58,1366.61,1508.29],[161,680.61,845.39,962.29,1182.79,1374.94,1517.46],[162,684.67,850.57,968.24,1190,1383.27,1526.63],[163,688.73,855.75,974.19,1197.21,1391.6,1535.8],[164,692.79,860.93,980.14,1204.42,1399.93,1544.97],[165,696.85,866.11,986.09,1211.63,1408.26,1554.14],[166,700.91,871.29,992.04,1218.84,1416.59,1563.31],[167,704.97,876.47,997.99,1226.05,1424.92,1572.48],[168,709.03,881.65,1003.94,1233.26,1433.25,1581.65],[169,713.09,886.83,1009.89,1240.47,1441.58,1590.82],[170,717.15,892.01,1015.84,1247.68,1449.91,1599.99],[171,721.21,897.19,1021.79,1254.89,1458.24,1609.16],[172,725.27,902.37,1027.74,1262.1,1466.57,1618.33],[173,729.33,907.55,1033.69,1269.31,1474.9,1627.5],[174,733.39,912.73,1039.64,1276.52,1483.23,1636.67],[175,737.45,917.91,1045.59,1283.73,1491.56,1645.84],[176,741.51,923.09,1051.54,1290.94,1499.89,1655.01],[177,745.57,928.27,1057.49,1298.15,1508.22,1664.18],[178,749.63,933.45,1063.44,1305.36,1516.55,1673.35],[179,753.69,938.63,1069.39,1312.57,1524.88,1682.52],[180,757.75,943.81,1075.34,1319.78,1533.21,1691.69],[181,761.81,948.99,1081.29,1326.99,1541.54,1700.86],[182,765.87,954.17,1087.24,1334.2,1549.87,1710.03],[183,769.93,959.35,1093.19,1341.41,1558.2,1719.2],[184,773.99,964.53,1099.14,1348.62,1566.53,1728.37],[185,778.05,969.71,1105.09,1355.83,1574.86,1737.54],[186,782.11,974.89,1111.04,1363.04,1583.19,1746.71],[187,786.17,980.07,1116.99,1370.25,1591.52,1755.88],[188,790.23,985.25,1122.94,1377.46,1599.85,1765.05],[189,794.29,990.43,1128.89,1384.67,1608.18,1774.22],[190,798.35,995.61,1134.84,1391.88,1616.51,1783.39],[191,802.41,1000.79,1140.79,1399.09,1624.84,1792.56],[192,806.47,1005.97,1146.74,1406.3,1633.17,1801.73],[193,810.53,1011.15,1152.69,1413.51,1641.5,1810.9],[194,814.59,1016.33,1158.64,1420.72,1649.83,1820.07],[195,818.65,1021.51,1164.59,1427.93,1658.16,1829.24],[196,822.71,1026.69,1170.54,1435.14,1666.49,1838.41],[197,826.77,1031.87,1176.49,1442.35,1674.82,1847.58],[198,830.83,1037.05,1182.44,1449.56,1683.15,1856.75],[199,834.89,1042.23,1188.39,1456.77,1691.48,1865.92],[200,838.95,1047.41,1194.34,1463.98,1699.81,1875.09],[201,843.01,1052.59,1200.29,1471.19,1708.14,1884.26],[202,847.07,1057.77,1206.24,1478.4,1716.47,1893.43],[203,851.13,1062.95,1212.19,1485.61,1724.8,1902.6],[204,855.19,1068.13,1218.14,1492.82,1733.13,1911.77],[205,859.25,1073.31,1224.09,1500.03,1741.46,1920.94],[206,863.31,1078.49,1230.04,1507.24,1749.79,1930.11],[207,867.37,1083.67,1235.99,1514.45,1758.12,1939.28],[208,871.43,1088.85,1241.94,1521.66,1766.45,1948.45],[209,875.49,1094.03,1247.89,1528.87,1774.78,1957.62],[210,879.55,1099.21,1253.84,1536.08,1783.11,1966.79],[211,883.61,1104.39,1259.79,1543.29,1791.44,1975.96],[212,887.67,1109.57,1265.74,1550.5,1799.77,1985.13],[213,891.73,1114.75,1271.69,1557.71,1808.1,1994.3],[214,895.79,1119.93,1277.64,1564.92,1816.43,2003.47],[215,899.85,1125.11,1283.59,1572.13,1824.76,2012.64],[216,903.91,1130.29,1289.54,1579.34,1833.09,2021.81],[217,907.97,1135.47,1295.49,1586.55,1841.42,2030.98],[218,912.03,1140.65,1301.44,1593.76,1849.75,2040.15],[219,916.09,1145.83,1307.39,1600.97,1858.08,2049.32],[220,920.15,1151.01,1313.34,1608.18,1866.41,2058.49],[221,924.21,1156.19,1319.29,1615.39,1874.74,2067.66],[222,928.27,1161.37,1325.24,1622.6,1883.07,2076.83],[223,932.33,1166.55,1331.19,1629.81,1891.4,2086],[224,936.39,1171.73,1337.14,1637.02,1899.73,2095.17],[225,940.45,1176.91,1343.09,1644.23,1908.06,2104.34],[226,944.51,1182.09,1349.04,1651.44,1916.39,2113.51],[227,948.57,1187.27,1354.99,1658.65,1924.72,2122.68],[228,952.63,1192.45,1360.94,1665.86,1933.05,2131.85],[229,956.69,1197.63,1366.89,1673.07,1941.38,2141.02],[230,960.75,1202.81,1372.84,1680.28,1949.71,2150.19],[231,964.81,1207.99,1378.79,1687.49,1958.04,2159.36],[232,968.87,1213.17,1384.74,1694.7,1966.37,2168.53],[233,972.93,1218.35,1390.69,1701.91,1974.7,2177.7],[234,976.99,1223.53,1396.64,1709.12,1983.03,2186.87],[235,981.05,1228.71,1402.59,1716.33,1991.36,2196.04],[236,985.11,1233.89,1408.54,1723.54,1999.69,2205.21],[237,989.17,1239.07,1414.49,1730.75,2008.02,2214.38],[238,993.23,1244.25,1420.44,1737.96,2016.35,2223.55],[239,997.29,1249.43,1426.39,1745.17,2024.68,2232.72],[240,1001.35,1254.61,1432.34,1752.38,2033.01,2241.89],[241,1005.41,1259.79,1438.29,1759.59,2041.34,2251.06],[242,1009.47,1264.97,1444.24,1766.8,2049.67,2260.23],[243,1013.53,1270.15,1450.19,1774.01,2058,2269.4],[244,1017.59,1275.33,1456.14,1781.22,2066.33,2278.57],[245,1021.65,1280.51,1462.09,1788.43,2074.66,2287.74],[246,1025.71,1285.69,1468.04,1795.64,2082.99,2296.91],[247,1029.77,1290.87,1473.99,1802.85,2091.32,2306.08],[248,1033.83,1296.05,1479.94,1810.06,2099.65,2315.25],[249,1037.89,1301.23,1485.89,1817.27,2107.98,2324.42],[250,1041.95,1306.41,1491.84,1824.48,2116.31,2333.59],[251,1046.01,1311.59,1497.79,1831.69,2124.64,2342.76],[252,1050.07,1316.77,1503.74,1838.9,2132.97,2351.93],[253,1054.13,1321.95,1509.69,1846.11,2141.3,2361.1],[254,1058.19,1327.13,1515.64,1853.32,2149.63,2370.27],[255,1062.25,1332.31,1521.59,1860.53,2157.96,2379.44],[256,1066.31,1337.49,1527.54,1867.74,2166.29,2388.61],[257,1070.37,1342.67,1533.49,1874.95,2174.62,2397.78],[258,1074.43,1347.85,1539.44,1882.16,2182.95,2406.95],[259,1078.49,1353.03,1545.39,1889.37,2191.28,2416.12],[260,1082.55,1358.21,1551.34,1896.58,2199.61,2425.29],[261,1086.61,1363.39,1557.29,1903.79,2207.94,2434.46],[262,1090.67,1368.57,1563.24,1911,2216.27,2443.63],[263,1094.73,1373.75,1569.19,1918.21,2224.6,2452.8],[264,1098.79,1378.93,1575.14,1925.42,2232.93,2461.97],[265,1102.85,1384.11,1581.09,1932.63,2241.26,2471.14],[266,1106.91,1389.29,1587.04,1939.84,2249.59,2480.31],[267,1110.97,1394.47,1592.99,1947.05,2257.92,2489.48],[268,1115.03,1399.65,1598.94,1954.26,2266.25,2498.65],[269,1119.09,1404.83,1604.89,1961.47,2274.58,2507.82],[270,1123.15,1410.01,1610.84,1968.68,2282.91,2516.99],[271,1127.21,1415.19,1616.79,1975.89,2291.24,2526.16],[272,1131.27,1420.37,1622.74,1983.1,2299.57,2535.33],[273,1135.33,1425.55,1628.69,1990.31,2307.9,2544.5],[274,1139.39,1430.73,1634.64,1997.52,2316.23,2553.67],[275,1143.45,1435.91,1640.59,2004.73,2324.56,2562.84],[276,1147.51,1441.09,1646.54,2011.94,2332.89,2572.01],[277,1151.57,1446.27,1652.49,2019.15,2341.22,2581.18],[278,1155.63,1451.45,1658.44,2026.36,2349.55,2590.35],[279,1159.69,1456.63,1664.39,2033.57,2357.88,2599.52],[280,1163.75,1461.81,1670.34,2040.78,2366.21,2608.69],[281,1167.81,1466.99,1676.29,2047.99,2374.54,2617.86],[282,1171.87,1472.17,1682.24,2055.2,2382.87,2627.03],[283,1175.93,1477.35,1688.19,2062.41,2391.2,2636.2],[284,1179.99,1482.53,1694.14,2069.62,2399.53,2645.37],[285,1184.05,1487.71,1700.09,2076.83,2407.86,2654.54],[286,1188.11,1492.89,1706.04,2084.04,2416.19,2663.71],[287,1192.17,1498.07,1711.99,2091.25,2424.52,2672.88],[288,1196.23,1503.25,1717.94,2098.46,2432.85,2682.05],[289,1200.29,1508.43,1723.89,2105.67,2441.18,2691.22],[290,1204.35,1513.61,1729.84,2112.88,2449.51,2700.39],[291,1208.41,1518.79,1735.79,2120.09,2457.84,2709.56],[292,1212.47,1523.97,1741.74,2127.3,2466.17,2718.73],[293,1216.53,1529.15,1747.69,2134.51,2474.5,2727.9],[294,1220.59,1534.33,1753.64,2141.72,2482.83,2737.07],[295,1224.65,1539.51,1759.59,2148.93,2491.16,2746.24],[296,1228.71,1544.69,1765.54,2156.14,2499.49,2755.41],[297,1232.77,1549.87,1771.49,2163.35,2507.82,2764.58],[298,1236.83,1555.05,1777.44,2170.56,2516.15,2773.75],[299,1240.89,1560.23,1783.39,2177.77,2524.48,2782.92],[300,1244.95,1565.41,1789.34,2184.98,2532.81,2792.09]];
const DHL_I_PKG_MED_27=[[10.5,87.92,121.52,149.59,201.67,249.83,295.47],[11,90.37,124.74,153.23,206.08,256.41,303.45],[11.5,92.82,127.96,156.87,210.49,262.99,311.43],[12,95.27,131.18,160.51,214.9,269.57,319.41],[12.5,97.72,134.4,164.15,219.31,276.15,327.39],[13,100.17,137.62,167.79,223.72,282.73,335.37],[13.5,102.62,140.84,171.43,228.13,289.31,343.35],[14,105.07,144.06,175.07,232.54,295.89,351.33],[14.5,107.52,147.28,178.71,236.95,302.47,359.31],[15,109.97,150.5,182.35,241.36,309.05,367.29],[15.5,112.42,153.72,185.99,245.77,315.63,375.27],[16,114.87,156.94,189.63,250.18,322.21,383.25],[16.5,117.32,160.16,193.27,254.59,328.79,391.23],[17,119.77,163.38,196.91,259,335.37,399.21],[17.5,122.22,166.6,200.55,263.41,341.95,407.19],[18,124.67,169.82,204.19,267.82,348.53,415.17],[18.5,127.12,173.04,207.83,272.23,355.11,423.15],[19,129.57,176.26,211.47,276.64,361.69,431.13],[19.5,132.02,179.48,215.11,281.05,368.27,439.11],[20,134.47,182.7,218.75,285.46,374.85,447.09],[20.5,136.92,185.92,222.39,289.87,381.43,455.07],[21,139.37,189.14,226.03,294.28,388.01,463.05],[21.5,141.82,192.36,229.67,298.69,394.59,471.03],[22,144.27,195.58,233.31,303.1,401.17,479.01],[22.5,146.72,198.8,236.95,307.51,407.75,486.99],[23,149.17,202.02,240.59,311.92,414.33,494.97],[23.5,151.62,205.24,244.23,316.33,420.91,502.95],[24,154.07,208.46,247.87,320.74,427.49,510.93],[24.5,156.52,211.68,251.51,325.15,434.07,518.91],[25,158.97,214.9,255.15,329.56,440.65,526.89],[25.5,161.42,218.12,258.79,333.97,447.23,534.87],[26,163.87,221.34,262.43,338.38,453.81,542.85],[26.5,166.32,224.56,266.07,342.79,460.39,550.83],[27,168.77,227.78,269.71,347.2,466.97,558.81],[27.5,171.22,231,273.35,351.61,473.55,566.79],[28,173.67,234.22,276.99,356.02,480.13,574.77],[28.5,176.12,237.44,280.63,360.43,486.71,582.75],[29,178.57,240.66,284.27,364.84,493.29,590.73],[29.5,181.02,243.88,287.91,369.25,499.87,598.71],[30,183.47,247.1,291.55,373.66,506.45,606.69],[31,188.51,253.68,299.25,383.39,519.89,623.14],[32,193.55,260.26,306.95,393.12,533.33,639.59],[33,198.59,266.84,314.65,402.85,546.77,656.04],[34,203.63,273.42,322.35,412.58,560.21,672.49],[35,208.67,280,330.05,422.31,573.65,688.94],[36,213.71,286.58,337.75,432.04,587.09,705.39],[37,218.75,293.16,345.45,441.77,600.53,721.84],[38,223.79,299.74,353.15,451.5,613.97,738.29],[39,228.83,306.32,360.85,461.23,627.41,754.74],[40,233.87,312.9,368.55,470.96,640.85,771.19],[41,238.91,319.48,376.25,480.69,654.29,787.64],[42,243.95,326.06,383.95,490.42,667.73,804.09],[43,248.99,332.64,391.65,500.15,681.17,820.54],[44,254.03,339.22,399.35,509.88,694.61,836.99],[45,259.07,345.8,407.05,519.61,708.05,853.44],[46,264.11,352.38,414.75,529.34,721.49,869.89],[47,269.15,358.96,422.45,539.07,734.93,886.34],[48,274.19,365.54,430.15,548.8,748.37,902.79],[49,279.23,372.12,437.85,558.53,761.81,919.24],[50,284.27,378.7,445.55,568.26,775.25,935.69]];
const DHL_E_PK_300_27=[4.55,5.81,6.65,8.05,9.31,10.15];
const DHL_E_50_PK_27=[4.69,5.33,6.42,7.06,8.03,8.99];
const DHL_I_BIG_PK_27=[4.88,6.23,7.22,8.67,10.66,12.58];
const DHL_I_BIG_27=Array.from({length:250},(_,i)=>[51+i,...DHL_I_BIG_PK_27.map(p=>parseFloat(((51+i)*p).toFixed(2)))]);
function dhl2027(fecha){return (fecha||hoyISO())>=DHL_2027_DESDE;}
// Qué juego de tablas rige para una fecha (la del envío; sin fecha, hoy).
function tablasDHL(fecha){
  return dhl2027(fecha)
    ?{ePkg:DHL_E_PKG_27,eDoc:DHL_E_DOC_27,iPkg:DHL_I_PKG_27,iDoc:DHL_I_DOC_27,e50Pk:DHL_E_50_PK_27,iBig:DHL_I_BIG_27,iBigPk:DHL_I_BIG_PK_27}
    :{ePkg:DHL_E_PKG,eDoc:DHL_E_DOC,iPkg:DHL_I_PKG,iDoc:DHL_I_DOC,e50Pk:DHL_E_50_PK,iBig:DHL_I_BIG,iBigPk:DHL_I_BIG_PK};
}
// Qué acompaña a cada tabla chica (hasta 10 kg): su tabla de arriba de 10 kg y, en
// exportación, el valor por kilo de más de 300 kg.
const DHL_FAMILIA=new Map([
  [DHL_E_PKG,{grande:DHL_E_PKG_BIG,pk300:DHL_E_PK_300}],[DHL_E_PKG_27,{grande:DHL_E_PKG_BIG_27,pk300:DHL_E_PK_300_27}],
  [DHL_I_PKG,{grande:DHL_I_PKG_MED,imp:true}],[DHL_I_PKG_27,{grande:DHL_I_PKG_MED_27,imp:true}],
  [DHL_E_DOC,{doc:true}],[DHL_I_DOC,{doc:true}],[DHL_E_DOC_27,{doc:true}],[DHL_I_DOC_27,{doc:true}],
]);

function getDHL(tabla,zona,pf){
  const c=zona-1;
  if(pf<=10){
    const p=Math.ceil(pf*2)/2;
    const r=tabla.find(x=>x[0]===p);
    if(r)return r[c+1];
    const lo=tabla.filter(x=>x[0]<p).pop(),hi=tabla.find(x=>x[0]>p);
    if(lo&&hi){const t=(p-lo[0])/(hi[0]-lo[0]);return lo[c+1]+(hi[c+1]-lo[c+1])*t;}
    return(lo||hi)[c+1];
  }
  // Arriba de 10 kg se LEE la tabla oficial en vez de calcularla. La fórmula incremental
  // que había acá no reproducía el tarifario: arriba de 70 kg la exportación se iba
  // 10 USD para arriba en cada envío, porque aplicaba la tarifa del tramo alto a todo el
  // excedente sobre 30 kg en lugar de acumular tramo por tramo. Entre 10 y 70 kg erraba
  // por centavos.
  //
  // Los documentos no tienen tabla arriba de 2 kg. Acá no se llega nunca con una tabla de
  // documentos (el motor solo la usa hasta 2 kg), pero se devuelve la última fila en vez
  // de romper con un error de índice.
  const fam=DHL_FAMILIA.get(tabla)||{};
  if(fam.doc)return tabla[tabla.length-1][c+1];
  const esImport=!!fam.imp;
  const grande=fam.grande;
  // El tarifario va de a medio kilo y después de a un kilo; DHL redondea para arriba, así
  // que se toma la primera fila que alcance el peso.
  const fila=grande.find(x=>x[0]>=pf);
  if(fila)return fila[c+1];
  const ultima=grande[grande.length-1];
  // Arriba de la última fila (300 kg en exportación) se extrapola con el valor por kilo
  // del PDF. En importación no se llega: de 50 kg en adelante manda la tabla DHL_I_BIG.
  if(esImport)return ultima[c+1];
  return ultima[c+1]+Math.ceil(pf-ultima[0])*fam.pk300[c];
}

function getDHLBig(zona,pf,big=DHL_I_BIG,bigPk=DHL_I_BIG_PK){
  const c=zona-1;
  const pfCeil=Math.ceil(pf);
  const r=big.find(x=>x[0]===pfCeil);
  if(r)return r[c+1];
  const lo=big.filter(x=>x[0]<pfCeil).pop();
  const hi=big.find(x=>x[0]>pfCeil);
  if(lo&&hi){const t=(pfCeil-lo[0])/(hi[0]-lo[0]);return lo[c+1]+(hi[c+1]-lo[c+1])*t;}
  if(pf>300)return big[big.length-1][c+1]+(pf-300)*bigPk[c];
  return(lo||hi)[c+1];
}

function getUPS(liqd,pk,mn,zona,pf){
  const c=zona-1;
  const p=Math.ceil(pf*2)/2;
  if(p<=31.5){
    const r=liqd.find(x=>x[0]===p);
    if(r)return r[c+1];
    const lo=liqd.filter(x=>x[0]<p).pop(),hi=liqd.find(x=>x[0]>p);
    if(lo&&hi){const t=(p-lo[0])/(hi[0]-lo[0]);return lo[c+1]+(hi[c+1]-lo[c+1])*t;}
    return(lo||hi)[c+1];
  }
  return Math.max(mn[c],Math.ceil(pf)*pk[c]);
}

function getUPSSaverEsIt(pais,pf,fecha){
  const n=ups2027(fecha);
  const T=n?UPS_SAVER_ES_IT_27:UPS_SAVER_ES_IT;
  const p=Math.ceil(pf*2)/2;
  const col=pais==='España'?1:2;
  const pk=pais==='España'?(n?UPS_SAVER_ES_PK_27:UPS_SAVER_ES_PK):(n?UPS_SAVER_IT_PK_27:UPS_SAVER_IT_PK);
  if(p<=31.5){
    const r=T.find(x=>x[0]===p);
    if(r)return r[col];
    const lo=T.filter(x=>x[0]<p).pop(),hi=T.find(x=>x[0]>p);
    if(lo&&hi){const t=(p-lo[0])/(hi[0]-lo[0]);return lo[col]+(hi[col]-lo[col])*t;}
    return(lo||hi)[col];
  }
  return T[T.length-1][col]+(p-31.5)*pk;
}

// ── Pricing functions ─────────────────────────────────────────────────────────

// ── Extracargo por demanda DHL (Demand Surcharge), 22/09/2026 ─────────────────
// Nota de DHL "Extracargo por demanda" (actualizada 31/08/2026): vigente del 01-oct-2026 al
// 05-feb-2027, USD por kg de peso facturable según región de origen y destino, y LLEVA
// fuel (igual que el surge de UPS). Argentina está en "Américas". Fila Américas de la tabla
// (exportación) y columna Américas (importación). Regiones según las listas de la nota;
// lo que no está en ninguna es "Resto del mundo" (África subsahariana, Asia Central,
// Rusia, Ucrania, Irán, Irak, Cuba, Venezuela, Groenlandia, Malvinas…).
const DHL_DEMANDA_DESDE='2026-10-01';
const DHL_DEMANDA_HASTA='2027-02-05';
const DHL_D_CHINA=new Set(['China','Hong Kong','Macao']);
const DHL_D_SUR_ASIA=new Set(['Bangladesh','Bután','India','Maldivas','Nepal','Pakistán','Sri Lanka']);
const DHL_D_ASIA=new Set(['Bangladesh','Bután','Brunei','Camboya','India','Indonesia','Japón','Laos','Malasia','Maldivas','Mongolia','Myanmar','Nepal','Pakistán','Filipinas','Singapur','Corea del Sur','Sri Lanka','Taiwán','Tailandia','Timor Oriental','Vietnam']);
const DHL_D_OCEANIA=new Set(['Australia','Islas Cook','Fiji','Tahití','Kiribati','Nauru','Nueva Caledonia','Nueva Zelanda','Niue','Papúa Nueva Guinea','Samoa','Islas Salomón','Tonga','Tuvalu','Vanuatu']);
const DHL_D_EUROPA=new Set(['Albania','Andorra','Austria','Bélgica','Bosnia-Herzegovina','Bulgaria','Islas Canarias','Croacia','Chipre','República Checa','Dinamarca','Estonia','Finlandia','Francia','Alemania','Gibraltar','Grecia','Hungría','Islandia','Israel','Italia','Jersey','Kosovo','Letonia','Liechtenstein','Lituania','Luxemburgo','Malta','Mónaco','Países Bajos','Macedonia del Norte','Noruega','Polonia','Portugal','Irlanda','Moldova','Montenegro','Rumania','San Marino','Serbia','Eslovaquia','Eslovenia','España','Suecia','Suiza','Turquía','Reino Unido','Ciudad del Vaticano']);
const DHL_D_MEDIO_ORIENTE=new Set(['Argelia','Bahréin','Egipto','Jordania','Kuwait','Líbano','Marruecos','Omán','Qatar','Arabia Saudita','Túnez','Emiratos Árabes Unidos']);
const DHL_D_AMERICAS=new Set(['Antigua','Anguila','Argentina','Aruba','Bahamas','Barbados','Bermuda','Bolivia','Brasil','Belice','Bonaire','Islas Caimán','Canadá','Chile','Colombia','Costa Rica','Curasao','Dominica','República Dominicana','Ecuador','El Salvador','Granada','Guatemala','Guadalupe','Guyana','Guayana Francesa','Haití','Honduras','Jamaica','Martinica','México','Montserrat','St. Kitts','Nicaragua','Panamá','Paraguay','Perú','Suriname','San Bartolomé','San Eustaquio','Santa Lucía','St. Maarten','San Vicente','Trinidad y Tobago','Islas Turcas y Caicos','Uruguay','Islas Vírgenes Británicas','Estados Unidos','Samoa Americana','Guam','Islas Marshall','Micronesia','Palau','Puerto Rico','Islas Vírgenes (EE.UU.)']);
function getSurgeDHL(pais,tipo,pf,fecha){
  const f=fecha||hoyISO();
  if(f<DHL_DEMANDA_DESDE||f>DHL_DEMANDA_HASTA)return 0;
  let tarifa;
  if(tipo==='import'){
    // Origen = país, destino = Argentina (columna Américas).
    if(DHL_D_CHINA.has(pais))tarifa=2.25;
    else if(DHL_D_SUR_ASIA.has(pais))tarifa=1.55;
    else if(DHL_D_ASIA.has(pais)||DHL_D_OCEANIA.has(pais))tarifa=1.65;
    else if(DHL_D_EUROPA.has(pais))tarifa=0.55;
    else if(DHL_D_AMERICAS.has(pais))tarifa=0.30;
    else if(DHL_D_MEDIO_ORIENTE.has(pais))tarifa=1.50;
    else tarifa=0.91;
  } else {
    // Origen Argentina (fila Américas), destino = país.
    if(DHL_D_CHINA.has(pais)||DHL_D_ASIA.has(pais)||DHL_D_EUROPA.has(pais)||DHL_D_MEDIO_ORIENTE.has(pais))tarifa=0;
    else if(DHL_D_OCEANIA.has(pais))tarifa=0.55;
    else if(DHL_D_AMERICAS.has(pais))tarifa=0.30;
    else tarifa=0.91;
  }
  return parseFloat((pf*tarifa).toFixed(2));
}

// Surge fee UPS (por kg de peso facturable). Las tablas de exportación e importación son
// DISTINTAS, por eso hay que mirar el sentido del envío:
//   Exportación: ISMEA 2.95 · Israel y E.A.U. 3.30 · EE.UU. y resto del mundo 0.50
//   Importación: ISMEA 2.95 · E.A.U. 3.30 · India 1.45 · China/HK/Macao 0.70 · resto 0.50
// UPS eliminó el recargo de las importaciones DESDE ISRAEL el 24-may-2026; antes acá se
// cobraba 3.30 en los dos sentidos.
// `fecha` (YYYY-MM-DD, opcional; default hoy): desde el 27-sep-2026 la importación usa la
// tabla nueva (ver SURGE_IMPORT_NUEVO_DESDE). Un envío viejo recotizado con su fecha sigue
// dando lo de su época.
function getSurge(pais,tipo,pf,fecha){
  if(tipo==='import'){
    const f=fecha||hoyISO();
    if(f>=SURGE_IMPORT_NUEVO_DESDE)return pf*getSurgeImportNuevo(pais,f);
    if(pais==='Emiratos Árabes Unidos')return pf*3.30;
    if(ISMEA.has(pais))return pf*2.95;
    if(INDIA.has(pais))return pf*1.45;
    if(CHINA_HK_MACAO.has(pais))return pf*0.70;
    return pf*0.50;
  }
  if(pais==='Emiratos Árabes Unidos'||pais==='Israel')return pf*3.30;
  if(ISMEA.has(pais))return pf*2.95;
  return pf*0.50;
}
// Tarifa por kg de importación vigente desde el 27-sep-2026 (ver comentario de los sets).
function getSurgeImportNuevo(pais,fecha){
  const nov26=(fecha||hoyISO())>=SURGE_IMPORT_NOV26_DESDE;
  if(CHINA_HK_MACAO.has(pais))return nov26?2.28:2.00;
  if(INDIA.has(pais))return nov26?1.96:1.70;
  if(SURGE_I_OCEANIA.has(pais)||SURGE_I_RESTO_ASIA.has(pais))return 1.70;
  if(SURGE_I_MEDIO_ORIENTE.has(pais))return 2.95;
  if(SURGE_I_EUROPA.has(pais)||SURGE_I_ISMEA.has(pais))return 1.06;
  if(pais==='Estados Unidos')return 0.70;
  if(pais==='Canadá')return 0.50;
  return 0.50;
}
function hoyISO(){
  const d=new Date();const p=n=>String(n).padStart(2,'0');
  return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());
}

// Seguro propio del cliente (clientes.seguro_pct_propio / seguro_min_propio).
// Hay clientes con un porcentaje negociado distinto del 1,5% de lista —1% en Gianastasio
// y Cueros—, y el piso tampoco es igual para todos, así que van los dos por cliente.
//
// Cuando el cliente tiene uno cargado, REEMPLAZA la escala del courier entera, en DHL y en
// UPS por igual: no quedan ni el escalón de USD 15 de UPS ni el mínimo de 17,50 de DHL.
// Es a propósito: si el cliente negoció "1% con mínimo 10", eso es lo que paga, y dejar el
// escalón viejo abajo lo haría pagar 15 en un envío de USD 200 que debería costarle 10.
//
// El valor 0 sigue sin pagar seguro en los dos casos: no hay nada que asegurar.
// @param {{pct:number, min:number|null}|null} propio
// Ojo con el null: isFinite(null) devuelve TRUE (null se convierte en 0). Un cliente con
// el porcentaje vacío y un mínimo cargado terminaba cobrando ese mínimo en vez de volver a
// la escala del courier, que es lo que corresponde. Hay que descartarlo a mano.
const _numOnull=(x)=>(x===null||x===undefined||x===''||!isFinite(Number(x)))?null:Number(x);

function seguroPropioMonto(v,propio){
  if(!propio)return null;
  const pct=_numOnull(propio.pct);
  if(pct===null)return null;
  if(v<=0)return{monto:0,desc:'Sin seguro (valor = 0)'};
  const raw=parseFloat((v*(pct/100)).toFixed(2));
  const piso=_numOnull(propio.min)===null?0:Number(propio.min);
  const m=parseFloat(Math.max(piso,raw).toFixed(2));
  const pctTxt=`${pct}%`;
  if(raw<piso)return{monto:m,desc:`Seguro del cliente: mínimo USD ${piso.toFixed(2)} (${pctTxt} daba USD ${raw.toFixed(2)})`};
  return{monto:m,desc:`Seguro del cliente: ${pctTxt} × USD ${v.toLocaleString('es-AR')} = USD ${m.toFixed(2)}`};
}

function calcSeguroUPS(v,propio){
  const p=seguroPropioMonto(v,propio); if(p)return p;
  if(v<=0)return{monto:0,desc:'Sin seguro (valor = 0)'};
  if(v<100)return{monto:0,desc:'Sin cargo (valor menor a USD 100)'};
  if(v<=1000)return{monto:15,desc:'Seguro: USD 15.00 fijo (USD 100–1.000)'};
  const m=parseFloat((v*0.015).toFixed(2));
  return{monto:m,desc:`Seguro: 1.5% × USD ${v.toLocaleString('es-AR')} = USD ${m.toFixed(2)}`};
}

// Protección de Documentos de DHL — USD 7,50 por envío. Precio de tarifario, no de Nova:
// si DHL lo actualiza, se cambia acá y queda cambiado en el cotizador, en el alta de envío,
// en Salidas y en la liquidación.
const DHL_PROTECCION_DOC=7.50;

// DHL (09/10/2026, pedido de Felipe): igual que UPS, el seguro arranca en USD 100 de valor
// declarado. Antes se cobraba el mínimo de 17,50 desde USD 1.
function calcSeguroDHL(v,propio){
  const p=seguroPropioMonto(v,propio); if(p)return p;
  if(v<=0)return{monto:0,desc:'Sin seguro (valor = 0)'};
  if(v<100)return{monto:0,desc:'Sin cargo (valor menor a USD 100)'};
  const raw=parseFloat((v*0.015).toFixed(2));
  const m=Math.max(17.50,raw);
  if(raw<17.50)return{monto:17.50,desc:'Seguro DHL: mínimo USD 17.50'};
  return{monto:m,desc:`Seguro DHL: 1.5% × USD ${v.toLocaleString('es-AR')} = USD ${m.toFixed(2)}`};
}

// El tilde "Asegurado" manda (09/10/2026). `asegurado` puede ser:
//   · null/undefined → lo de siempre: según el valor declarado (≥ USD 100 paga);
//   · true  → se cobra aunque el valor sea menor a 100 (el mínimo de la escala: UPS 15, DHL 17,50;
//             con seguro propio del cliente, su cuenta);
//   · false → no se cobra, valga lo que valga.
function calcSeguro(courier,v,propio,asegurado){
  const base=courier==='DHL'?calcSeguroDHL(v,propio):calcSeguroUPS(v,propio);
  if(asegurado===false)return{monto:0,desc:'Sin seguro (no asegurado)'};
  if(asegurado===true&&base.monto===0&&v>0){
    const p=seguroPropioMonto(v,propio); if(p)return p;
    return courier==='DHL'?{monto:17.50,desc:'Seguro DHL: mínimo USD 17.50 (asegurado a pedido)'}:{monto:15,desc:'Seguro: USD 15.00 fijo (asegurado a pedido)'};
  }
  return base;
}

// Extracargos DHL por bulto: sobrepeso (>70 kg real o facturable) y exceso de tamaño
// b.pf puede ser provisto por el caller; si no está, se usa solo b.pr
function calcDHLExtras(bultosProc){
  let sobrepesoTotal=0;
  let excesoTotal=0;
  let noConvencionalTotal=0;
  bultosProc.forEach(b=>{
    const tieneSobrepeso=b.pr>70||(b.pf!==undefined&&b.pf>70);
    if(tieneSobrepeso){
      sobrepesoTotal+=125;
    } else if(b.dims[0]>100||b.dims[1]>80){
      excesoTotal+=23;
    } else if(b.pr>=25&&b.pr<=70){
      // "Pieza no convencional" (non-conveyable): DHL cobra 23 USD por CADA pieza con peso
      // real entre 25 y 70 kg. El tarifario aclara que no acumula con sobrepeso ni con
      // exceso de tamaño — de ahí la cadena de else if. El sistema no lo cobraba.
      noConvencionalTotal+=23;
    }
  });
  return{sobrepesoTotal,excesoTotal,noConvencionalTotal};
}

// Extracargos UPS por bulto: manejo adicional (27.65) y Paquete de Mayor Tamaño (120.10).
//
// Cuatro reglas del tarifario 2026 que antes no estaban:
//  1. El manejo adicional NO se cobra en un bulto que ya paga Paquete de Mayor Tamaño.
//  2. Paquete de Mayor Tamaño tiene una tarifa MÍNIMA a facturar de 40 kg por bulto. Sin
//     esto, una caja voluminosa y liviana se cotizaba por su peso real y UPS la facturaba
//     por 40 kg.
//  3. El manejo por lado largo dispara a partir de 122 cm, no de 120.
//  4. (31/08, OK de Felipe) En un envío de VARIOS paquetes cuyo peso promedio real por
//     paquete excede los 32 kg, el manejo se cobra en CADA paquete — también en los que
//     solos no llegan a 25 kg. Texto de la guía: "Cada paquete, dentro de un envío de
//     múltiples paquetes, donde el peso promedio por paquete exceda los 32 Kg." Lo
//     destapó la hoja de extracargos de la oficina (17/04/26): 60 kg + 10 kg = promedio
//     35 → UPS factura DOS manejos y el sistema estimaba uno.
//
// `minPesoExtra` son los kilos que hay que SUMAR al peso facturable del envío para llegar
// al mínimo de 40 kg de cada bulto de mayor tamaño.
function calcUPSDimExtras(bultosProc){
  let manejoCount=0;
  let contornoExtra=0;
  let contornoWarn=false;
  let minPesoExtra=0;
  let minPesoAplicado=false;
  // Regla 4: el promedio se calcula sobre el peso REAL (igual que el criterio de los
  // 25 kg por pieza) y solo existe con más de un paquete.
  const pesoRealTotal=bultosProc.reduce((s,b)=>s+(Number(b.pr)||0),0);
  const promedioAlto=bultosProc.length>1&&(pesoRealTotal/bultosProc.length)>32;
  bultosProc.forEach(b=>{
    const d=b.dims; // [mayor, segundo, menor]
    const contorno=d[0]+2*d[1]+2*d[2];
    let esMayorTamano=false;
    if(contorno>400){contornoWarn=true;}
    else if(contorno>300){contornoExtra+=120.10;esMayorTamano=true;}
    const needsManejo=b.pr>25||d[0]>122||d[1]>76||promedioAlto;
    if(needsManejo&&!esMayorTamano)manejoCount++;
    if(esMayorTamano){
      // Peso facturable del bulto: lo trae el cotizador; el backend manda solo dims y peso
      // real, así que se recalcula el volumétrico con la misma fórmula (l×a×h/5000).
      const pfBulto=(b.pf!==undefined&&b.pf!==null)
        ? Number(b.pf)
        : Math.max(Number(b.pr)||0,(d[0]*d[1]*d[2])/5000);
      if(pfBulto<40){minPesoExtra+=40-pfBulto;minPesoAplicado=true;}
    }
  });
  contornoExtra=parseFloat(contornoExtra.toFixed(2));
  minPesoExtra=parseFloat(minPesoExtra.toFixed(3));
  return{manejoCount,contornoExtra,contornoWarn,minPesoExtra,minPesoAplicado};
}

// ── Topes de aceptación por pieza (deuda 29) ─────────────────────────────────
// AVISOS, NO BLOQUEOS. No mueven ni un centavo del precio: el motor cotiza igual. Lo
// único que hacen es decirle a la oficina, ANTES de pasar el precio, que esa pieza el
// courier no la despacha como está. Nació del caso "alfombras a Australia" (27/08): una
// alfombra de 2,80 m pasaba el cotizador entera y UPS no la toma.
//
//   UPS — lado más largo 274 cm · contorno (largo + 2×ancho + 2×alto) 400 cm · 70 kg
//         reales por pieza. Los tres son topes de aceptación: arriba de ahí no viaja.
//   DHL — pieza estándar de 120 × 80 × 80 cm. Ojo: el PESO no es tope en DHL — arriba
//         de 70 kg la toma y cobra el sobrepeso de 125 USD, que el motor ya cobra.
const TOPES_PIEZA={
  UPS:{lado:274,contorno:400,peso:70},
  DHL:{lado:120,segundo:80},
};

const MSG_CONTORNO_UPS='⚠ Uno o más bultos superan el contorno máximo de 400 cm y no pueden enviarse por UPS.';

// Devuelve { ups:[textos], dhl:[textos] }. Se agrupa por regla, no por bulto: con 22
// cajas iguales fuera de tope, un renglón que dice "22 bultos", no 22 renglones.
function calcTopesPieza(bultosProc){
  let upsLado=0,upsContorno=0,upsPeso=0,dhlPieza=0;
  let maxLado=0,maxContorno=0,maxPeso=0;
  (bultosProc||[]).forEach(b=>{
    const d=b.dims||[0,0,0];
    const contorno=d[0]+2*d[1]+2*d[2];
    const pr=Number(b.pr)||0;
    if(d[0]>TOPES_PIEZA.UPS.lado){upsLado++;maxLado=Math.max(maxLado,d[0]);}
    if(contorno>TOPES_PIEZA.UPS.contorno){upsContorno++;maxContorno=Math.max(maxContorno,contorno);}
    if(pr>TOPES_PIEZA.UPS.peso){upsPeso++;maxPeso=Math.max(maxPeso,pr);}
    // d[2] <= d[1], así que con mirar los dos primeros alcanza.
    if(d[0]>TOPES_PIEZA.DHL.lado||d[1]>TOPES_PIEZA.DHL.segundo)dhlPieza++;
  });
  const plural=(n)=>n===1?'bulto':'bultos';
  const ups=[],dhl=[];
  if(upsLado>0)    ups.push(`⛔ ${upsLado} ${plural(upsLado)} con el lado más largo de más de 274 cm (el mayor mide ${maxLado} cm): UPS no acepta piezas así.`);
  if(upsContorno>0)ups.push(MSG_CONTORNO_UPS);
  if(upsPeso>0)    ups.push(`⛔ ${upsPeso} ${plural(upsPeso)} de más de 70 kg reales (el mayor pesa ${maxPeso} kg): UPS no acepta piezas de más de 70 kg.`);
  if(dhlPieza>0)   dhl.push(`⚠ ${dhlPieza} ${plural(dhlPieza)} ${dhlPieza===1?'supera':'superan'} la pieza estándar de DHL (120 × 80 × 80 cm): confirmar con DHL antes de cerrar el precio.`);
  return{ups,dhl};
}

// Traduce lo que mande el caller a 'normal' | 'extendida' | 'remota'.
// Compatibilidad: quien siga mandando solo `remota:true` (código viejo, envíos ya cargados)
// obtiene 'extendida', que es exactamente la tarifa que el sistema venía cobrando.
function normalizarEntrega(entrega,remota){
  const v=String(entrega??'').trim().toLowerCase();
  if(v==='extendida'||v==='remota'||v==='normal')return v;
  return remota?'extendida':'normal';
}

// Recargo de zona de entrega, por courier.
//   DHL  — un solo cargo: 40.00 USD o 0.80 USD/kg, el mayor
//   UPS  — extendida: 42.15 o 0.92/kg, el mayor
//          remota:    5.86 por envío a Estados Unidos (incluye Alaska y Hawaii);
//                     al resto del mundo, la misma de extendida
function calcZonaEntrega(courier,zonaEntrega,pf,pais){
  if(zonaEntrega!=='extendida'&&zonaEntrega!=='remota')return null;
  if(courier==='DHL'){
    return{label:zonaEntrega==='remota'?'Área remota':'Área extendida',
           monto:Math.max(40,pf*0.8)};
  }
  if(zonaEntrega==='remota'&&pais==='Estados Unidos'){
    return{label:'Área remota (EE.UU.)',monto:5.86};
  }
  return{label:zonaEntrega==='remota'?'Área remota':'Área extendida',
         monto:Math.max(42.15,pf*0.92)};
}

// Impuestos de importación — CALIBRADO CONTRA CUATRO LIQUIDACIONES REALES (28/08/2026):
// dos Notas de Venta de DHL (0280-01693029 y 0280-01692751, ambas China, arancel 20%) y
// dos Facturas-Liquidación de UPS (0013-00991465 China 20% y 0013-00996104 Chequia 16%).
// Lo que las cuatro coinciden en decir, contra lo que esta función suponía antes:
//   · el SEGURO ADUANERO es 1% de (FOB + flete) — no 1,5% del FOB. Clavado en las 4.
//   · derechos = arancel × CIF (el arancel DEPENDE de la mercadería: se vieron 16% y 20%).
//   · tasa de estadística = 3% × CIF (con tope legal de USD 500 por operación).
//   · IVA aduana = 21% × (CIF + derechos + tasa). Exacto en las 4.
//   · el gasto documental es DISTINTO por courier:
//       UPS: "GASTO DOCUMENTAL" FIJO USD 126 (171.108 $ / TC 1358 y 175.707 $ / TC 1394,5
//            dan 126,00 exactos) + IVA 21% sobre él.
//       DHL: "Procesamiento de aranceles e impuestos" = 1,465% × CIF (47,11/3.216,19 y
//            21,72/1.482,93 dan el mismo 1,4648%) + IVA 21% (viene gravado).
//   · DHL además PERCIBE IIBB: 7% (Bs.As. 4% + CABA 3%) sobre el subtotal de servicios
//     (derechos + estadística + procesamiento). En las UPS de muestra vino en 0.
// El resultado sigue siendo un ESTIMADO para el panel del cotizador (no toca costos).
//
// EL FLETE DEL CIF NO ES EL FLETE QUE COBRA NOVA (02/09/2026, regla de Felipe). Para
// valorar en aduana, UPS y DHL toman un flete AFORADO de USD 2,50 por kilo facturable, sea
// cual sea el precio del envío. Las cuatro liquidaciones lo confirman: 284,35 / 113,74 kg,
// 317,75 / 127,10 kg y 6,25 / 2,5 kg dan 2,50 exacto. Hasta hoy la función recibía "el
// flete" y el cotizador le mandaba el flete DE VENTA con fuel: para 63 kg eran 600 y pico
// en vez de 157,50, y el CIF —y todo lo que cuelga de él— salía inflado. La oficina lo vio
// probando la pantalla. Ahora la función recibe los KILOS y calcula el flete aforado ella
// misma, así ninguna pantalla puede volver a mandarle otra cosa.
const FLETE_AFORADO_KG=2.50;
function calcImpuestos(fob,pf,arancel,courier){
  const esDHL=String(courier||'').toUpperCase().includes('DHL');
  const flete=FLETE_AFORADO_KG*(Number(pf)||0);
  const seguroCIF=(fob+flete)*0.01;
  const CIF=fob+flete+seguroCIF;
  const derechos=CIF*arancel;
  // 3% liso: la tasa tiene topes legales por escala, pero en el régimen courier el CIF
  // no llega a donde muerden, y las 4 liquidaciones muestran el 3% sin tope.
  const tasaEst=CIF*0.03;
  const conceptos=CIF+derechos+tasaEst;
  const ivaAduana=conceptos*0.21;
  const gastoDoc=esDHL?CIF*0.014648:126;
  const ivaGastoDoc=gastoDoc*0.21;
  const percIIBB=esDHL?(derechos+tasaEst+gastoDoc)*0.07:0;
  const total=derechos+tasaEst+ivaAduana+gastoDoc+ivaGastoDoc+percIIBB;
  return{CIF,flete,seguroCIF,derechos,tasaEst,ivaAduana,gastoDoc,ivaGastoDoc,percIIBB,total};
}

// ── Orquestación canónica por servicio ───────────────────────────────────────
// Fuente única de verdad: replica el orden exacto de cotizar() del v8.
// params.bultosProc: [{ dims:[mayor,seg,menor], pr }] (ya procesados, dims ordenadas)
// params.pf: peso facturable total ya calculado
// Retorna null si el país no se encuentra y no hay zonaOverride.
function cotizarServicio(servicio, params) {
  const {
    pais='', tipo='export',
    pf=0, fob=0,
    fuelPct=0, profitPct=0,
    bultosProc=[],
    residencial=false, remota=false,
    // Zona de entrega: 'normal' | 'extendida' | 'remota'. Son DOS cargos distintos del
    // tarifario de UPS y el sistema tenía un solo casillero:
    //   Área extendida → 42.15 o 0.92/kg, el mayor
    //   Área remota    → 5.86 por envío a EE.UU., y 42.15 / 0.92 al resto
    // DHL tiene un solo cargo de zona (40 o 0.80/kg), así que ahí las dos dan lo mismo.
    // `remota:true` sin `entrega` se lee como 'extendida', que es la tarifa que el sistema
    // venía cobrando: así ningún envío ya cargado cambia de precio.
    entrega,
    contenido='paquete',
    zonaOverride,
    ddp=false,
    // Protección de Documentos de DHL: USD 7,50 por envío, a pedido del cliente.
    // Tarifario DHL Express Argentina, hoja "Servicios y cargos públicos": es un servicio
    // OPCIONAL ("si va a enviar documentos valiosos, pasaportes, solicitudes para visas o
    // certificados legales"), por eso es una tilde y no algo automático. Solo DHL.
    proteccionDoc=false,
    // Precio de venta del flete en USD POR KILO. Es para los clientes que no trabajan con
    // un % de ganancia sino con una tarifa fija por kilo (ver clientes.modo_tarifa y
    // tarifa_kg_overrides). Cuando viene, REEMPLAZA al flete con margen: el flete de venta
    // pasa a ser precioKgVenta × peso facturable y profitPct se ignora.
    // No toca nada más: fuel, seguro, surge, DDP y zona de entrega siguen igual.
    precioKgVenta=null,
    // Seguro negociado del cliente: { pct, min } o null. Cuando viene, reemplaza la escala
    // de seguro del courier en DHL y en UPS. Ver seguroPropioMonto().
    seguroPropio=null,
    // El tilde "Asegurado" del envío: true / false / null (= según el valor). Ver calcSeguro().
    asegurado=null,
    // Fecha del envío (YYYY-MM-DD) para las tarifas que cambian en el tiempo (surge de
    // importación desde el 27-sep-2026). Sin fecha = hoy.
    fecha=null,
    // Descuento especial sobre el FLETE DE VENTA (02/10/2026), en %. Para el cliente que ya
    // tiene su tarifa cargada y al que se le hace un precio puntual: se aplica después del
    // margen (o del precio por kilo) y antes del fuel, que sigue al flete. Seguro, surge,
    // DDP y demás recargos no se descuentan. Viaja en la cotización guardada y en el envío
    // (envios.descuento_venta_pct) para que una recotización lo conserve.
    descuentoPct=0,
    // true cuando lo que se calcula es la COMPRA (lo que el courier le factura a Nova) y no
    // la venta. Hoy solo cambia el GoGreen de DHL: el cliente lo paga y DHL ya no lo cobra
    // (ver DHL_GOGREEN_COSTO_HASTA). Lo pasa desglosarCosto; todo lo demás va sin él.
    paraCosto=false,
    // Fuel que lleva ADENTRO el surge cuando la venta va sin fuel (04/12/2026, pedido de
    // Felipe). Es para el cliente que acordó un precio con el combustible incluido: su
    // renglón de fuel va en 0, pero el surge se le cobra igual con el fuel que nos cobra el
    // courier, sin aclararlo. Solo actúa si fuelPct es 0; en cualquier otro caso el surge
    // lleva el fuel de siempre y este parámetro se ignora. Sin él (null) no cambia nada.
    surgeConFuelPct=null,
  } = params;
  const fuel   = fuelPct   / 100;
  const fuelDelSurge = (fuel === 0 && Number(surgeConFuelPct) > 0) ? Number(surgeConFuelPct) / 100 : 0;
  // surge + (fuel del surge redondeado a centavos): la MISMA cuenta que hace el reparto de la
  // venta (utils/desgloseVenta.js), para que flete = kilos × precio cierre al centavo.
  const surgeDeVenta = (s) => fuelDelSurge > 0 ? parseFloat((s + Math.round(s * fuelDelSurge * 100) / 100).toFixed(2)) : s;
  const profit = profitPct / 100;
  const descuento = Math.min(100, Math.max(0, Number(descuentoPct) || 0)) / 100;
  const conDescuento = (lista) => parseFloat((lista * (1 - descuento)).toFixed(2));
  const zonaEntrega = normalizarEntrega(entrega, remota);
  const kgVenta = Number(precioKgVenta);
  const usaPorKg = Number.isFinite(kgVenta) && kgVenta > 0;

  // ── DHL ──────────────────────────────────────────────────────────────────────
  if(servicio==='DHL'){
    const zona=resolverZona(pais,'DHL',tipo)||(zonaOverride?Number(zonaOverride):null);
    if(!zona)return null;
    const esDoc=contenido==='documento'&&pf<=2;
    let fleteBase;
    // tarifa50: el envío se despacha por la cuenta "MAS 50 KGS", que es OTRA cuenta de DHL.
    // Viaja hasta la pantalla para que la oficina sepa contra qué cuenta emitir la guía.
    let tarifa50=false;
    const T=tablasDHL(fecha);   // 2026 o 2027 según la fecha del envío
    if(tipo==='import'&&!esDoc&&pf>50){
      fleteBase=getDHLBig(zona,pf,T.iBig,T.iBigPk);
    } else {
      const tabla=esDoc?(tipo==='export'?T.eDoc:T.iDoc):(tipo==='export'?T.ePkg:T.iPkg);
      fleteBase=getDHL(tabla,zona,pf);
      // Exportación arriba de 50 kg: hay DOS tarifas y se elige la más barata.
      // Se comparan COSTOS COMPLETOS, no fletes pelados. Criterio de Felipe (01/09):
      // "siempre hacemos lo más barato". Mientras DHL cobró GoGreen en la cuenta de siempre
      // (0,98/kg, hasta el 26/10/2026) la +50 ganaba en las SEIS zonas de 51 a 300 kg. Sin
      // GoGreen ya no: en zonas 1 y 3 gana la de siempre, y en zona 2 desde unos 85 kg.
      // La elección es la MISMA para la compra y para la venta: es una sola guía.
      if(tipo==='export'&&!esDoc&&pf>50){
        const flete50=getDHLE50(zona,pf,T.e50Pk);
        if(flete50){
          const costoNormal=fleteBase*(1+fuel)+(dhlNosCobraGoGreen(fecha)?parseFloat((pf*DHL_GOGREEN_KG).toFixed(2)):0);
          const costo50    =flete50*(1+fuel);
          if(costo50<costoNormal){fleteBase=flete50;tarifa50=true;}
        }
      }
    }
    if(!fleteBase)return null;
    // GoGreen de VENTA: hasta 50 kg, en exportación e importación. Arriba de 50 kg no se
    // cobra nunca, vaya por la cuenta +50 o por la de siempre (antes del 27/10/2026 arriba
    // de 50 kg siempre ganaba la +50, así que para lo ya cargado es la misma regla).
    const goGreenVenta=pf<=50?parseFloat((pf*DHL_GOGREEN_KG).toFixed(2)):0;
    // En la COMPRA solo existe mientras DHL lo facturó.
    const goGreen=(paraCosto&&!dhlNosCobraGoGreen(fecha))?0:goGreenVenta;
    const{sobrepesoTotal,excesoTotal,noConvencionalTotal}=calcDHLExtras(bultosProc);
    const topesDHL=calcTopesPieza(bultosProc).dhl;
    // Documento (30/10/2026, Felipe): un documento no tiene valor que asegurar; su único
    // seguro es la Protección de Documentos de DHL (USD 7,50). Con contenido 'documento' el
    // seguro por valor declarado no se cobra, y "asegurado" equivale a la protección.
    const esDocumento=contenido==='documento';
    const seguroObj=esDocumento?{monto:0,desc:'Documento: sin seguro por valor (protección de documentos USD 7,50 si va asegurado)'}:calcSeguro('DHL',fob,seguroPropio,asegurado);
    const protDocEfectiva=proteccionDoc||(esDocumento&&asegurado===true);
    const extras=[];
    if(goGreen>0)           extras.push([`GoGreen (${Number(pf.toFixed(3))} kg × USD 0.98)`,goGreen]);
    if(sobrepesoTotal>0)    extras.push(['Sobrepeso (DHL)',sobrepesoTotal]);
    if(excesoTotal>0)       extras.push(['Exceso de tamaño (DHL)',excesoTotal]);
    if(noConvencionalTotal>0)extras.push(['Pieza no convencional 25–70 kg (DHL)',noConvencionalTotal]);
    if(seguroObj.monto>0)   extras.push(['Seguro DHL',seguroObj.monto]);
    const zeDHL=calcZonaEntrega('DHL',zonaEntrega,pf,pais);
    if(zeDHL)               extras.push([zeDHL.label,zeDHL.monto]);
    // DDP de DHL: 25,00 (20/11/2026). Es lo que factura DHL como "DUTIES AND TAXES PAID"
    // (facturas 1700A00045043 y 1700A00049494); antes decía 24,05. El de UPS sigue en 24,05.
    if(ddp)                 extras.push(['DDP',25.00]);
    // Va DESPUÉS del margen y sin fuel, como el DDP y el resto de los recargos del courier:
    // criterio de Felipe del 29/07, la ganancia se calcula solo sobre el flete de tabla.
    if(protDocEfectiva)     extras.push(['Protección de documentos (DHL)',DHL_PROTECCION_DOC]);
    // Tarifa por kilo: el flete de venta es precio × peso facturable, no flete + margen.
    const conGanLista     =usaPorKg?parseFloat((kgVenta*pf).toFixed(2)):fleteBase*(1+profit);
    const conGan          =descuento>0?conDescuento(conGanLista):conGanLista;
    const descuentoMonto  =parseFloat((conGanLista-conGan).toFixed(2));
    // Extracargo por demanda DHL (temporada alta, por fecha): a costo, sin ganancia, con fuel.
    const surgeDHL        =surgeDeVenta(getSurgeDHL(pais,tipo,pf,fecha));
    const subtotalConSurge=conGan+surgeDHL;
    const fuelMonto       =subtotalConSurge*fuel;
    const extrasTotal     =extras.reduce((s,r)=>s+r[1],0);
    const total           =subtotalConSurge+fuelMonto+extrasTotal;
    return{
      servicio:'DHL Express Worldwide',zona,pf,
      fleteBase,feeUSA:0,surge:surgeDHL,surgeAmt:surgeDHL,flete:fleteBase,
      conGan,conGanLista,descuentoPct:descuento*100,descuentoMonto,subtotalConSurge,fuelMonto,extras,extrasTotal,total,
      goGreen,goGreenVenta,sobrepesoTotal,excesoTotal,noConvencionalTotal,seguro:seguroObj.monto,
      manejoCount:0,contornoExtra:0,contornoWarn:false,manejo:0,
      minPesoAplicado:false,avisosTope:topesDHL,
      tarifa50,avisoTarifa50:tarifa50?MSG_TARIFA_50:null,
      modoVenta:usaPorKg?'por_kg':'porcentaje',
      precioKgVenta:usaPorKg?kgVenta:null,
      pfVenta:usaPorKg?pf:null,
    };
  }

  // ── UPS (Expedited o Saver) ───────────────────────────────────────────────────
  if(servicio==='UPS_EXP'&&!upsExpeditedDisponible(pais,tipo))return null;
  const zona=resolverZona(pais,servicio,tipo)||(zonaOverride?Number(zonaOverride):null);
  if(!zona)return null;
  // Los extras dimensionales se resuelven ANTES de buscar la tarifa, porque el Paquete de
  // Mayor Tamaño impone un mínimo de 40 kg facturables por bulto y eso cambia el flete.
  const{manejoCount,contornoExtra,contornoWarn,minPesoExtra,minPesoAplicado}=calcUPSDimExtras(bultosProc);
  const topesUPS=calcTopesPieza(bultosProc).ups;
  const pfRound=Math.ceil((pf+minPesoExtra)*2)/2;
  // IPF (International Processing Fee): 2.50 USD por envío. Es un cargo de la aduana de
  // ESTADOS UNIDOS para los envíos que llegan allá. Antes acá también se le cobraba a
  // Canadá, que no figura en el comunicado de UPS.
  const feeUSA=(tipo==='export'&&pais==='Estados Unidos')?2.50:0;
  let fleteBase;
  const servicioLabel=servicio==='UPS_EXP'?'UPS Worldwide Expedited':'UPS Worldwide Saver';
  if(servicio==='UPS_EXP'){
    const {liqd,pk,mn}=tablasUPS('E',tipo,fecha);
    fleteBase=getUPS(liqd,pk,mn,zona,pfRound);
  } else {
    const esEsIt=tipo==='export'&&(pais==='España'||pais==='Italia');
    if(esEsIt){
      fleteBase=getUPSSaverEsIt(pais,pfRound,fecha);
    } else {
      const {liqd,pk,mn}=tablasUPS('S',tipo,fecha);
      fleteBase=getUPS(liqd,pk,mn,zona,pfRound);
    }
  }
  const surge=getSurge(pais,tipo,pfRound,fecha);
  // El IPF pasa A COSTO: no lleva ganancia ni combustible. Antes se sumaba al flete
  // antes del margen, así que con 120% de utilidad esos 2.50 le llegaban al cliente
  // como 5.50, y con el fuel encima como 7.26. Criterio de Felipe (29/07): los recargos
  // del courier se pasan al costo, igual que el surge y el DDP.
  const flete=fleteBase;
  const seguroObj=calcSeguro('UPS',fob,seguroPropio,asegurado);
  const manejo=parseFloat((manejoCount*27.65+contornoExtra).toFixed(2));
  const extras=[];
  if(manejoCount>0)  extras.push([`Manejo adicional (${manejoCount} bulto${manejoCount>1?'s':''})`,manejoCount*27.65]);
  if(contornoExtra>0)extras.push(['Paquete mayor tamaño — contorno >300 cm',contornoExtra]);
  // Recargo por demanda de bultos irregulares (ver UPS_DEMANDA_IRREG_DESDE).
  const mayorCount=Math.round(contornoExtra/120.10);
  const demandaIrreg=(fecha||hoyISO())>=UPS_DEMANDA_IRREG_DESDE
    ? parseFloat((manejoCount*UPS_DEMANDA_MANEJO+mayorCount*UPS_DEMANDA_MAYOR_TAMANO).toFixed(2)):0;
  if(demandaIrreg>0){
    const nb=manejoCount+mayorCount;
    extras.push([`Recargo por demanda — bultos irregulares (${nb} bulto${nb>1?'s':''})`,demandaIrreg]);
  }
  if(seguroObj.monto>0)extras.push(['Seguro',seguroObj.monto]);
  // Peso redondeado a 0,5 (y con el mínimo de mayor tamaño), el mismo que usa el flete: es
  // el peso facturable que UPS usa para el recargo por kilo (29/09/2026).
  const zeUPS=calcZonaEntrega('UPS',zonaEntrega,pfRound,pais);
  if(zeUPS)          extras.push([zeUPS.label,zeUPS.monto]);
  // Entrega residencial: 6.00. Verificado contra las facturas REALES de julio 2026
  // (auditoría del 28/08): UPS facturó "Residential 6.00" en las 50 apariciones, sin
  // excepción. Acá decía 5.65 con un comentario que aseguraba que 6.00 era la tarifa
  // nacional — la factura dice lo contrario. Subido a 6.00 con el OK de Felipe (28/08).
  if(residencial)    extras.push(['Entrega residencial',6.00]);
  if(ddp)            extras.push(['DDP',24.05]);
  if(feeUSA>0)       extras.push(['Tarifa de procesamiento internacional (EE.UU.)',feeUSA]);
  // Tarifa por kilo: el flete de venta es precio × peso facturable. Se usa pfRound, que es
  // el peso que UPS efectivamente factura (redondeo a 0,5 kg y mínimo de 40 kg del Paquete
  // de Mayor Tamaño), para que el cliente pague por los mismos kilos que paga el courier.
  const conGanLista     =usaPorKg?parseFloat((kgVenta*pfRound).toFixed(2)):flete*(1+profit);
  const conGan          =descuento>0?conDescuento(conGanLista):conGanLista;
  const descuentoMonto  =parseFloat((conGanLista-conGan).toFixed(2));
  const surgeVenta      =surgeDeVenta(surge);
  const subtotalConSurge=conGan+surgeVenta;
  const fuelMonto       =subtotalConSurge*fuel;
  const extrasTotal     =extras.reduce((s,r)=>s+r[1],0);
  const total           =subtotalConSurge+fuelMonto+extrasTotal;
  return{
    servicio:servicioLabel,zona,pf:pfRound,
    fleteBase,feeUSA,surge:surgeVenta,surgeAmt:surgeVenta,flete,
    conGan,conGanLista,descuentoPct:descuento*100,descuentoMonto,subtotalConSurge,fuelMonto,extras,extrasTotal,total,
    manejoCount,contornoExtra,contornoWarn,manejo,demandaIrreg,
    seguro:seguroObj.monto,goGreen:0,dhlDimExtra:0,
    minPesoAplicado,minPesoExtra,avisosTope:topesUPS,
    modoVenta:usaPorKg?'por_kg':'porcentaje',
    precioKgVenta:usaPorKg?kgVenta:null,
    pfVenta:usaPorKg?pfRound:null,
  };
}

// ── Export Node.js ────────────────────────────────────────────────────────────
if(typeof module!=='undefined'&&module.exports){
  module.exports={
    ZONAS_DHL,ZONAS_UPS,ZONAS_UPS_I,UPS_I_SIN_EXPEDITED,MSG_UPS_I_SIN_EXPEDITED,upsExpeditedDisponible,
    INDIA,ISMEA,CHINA_HK_MACAO,
    DHL_E_PKG,DHL_E_DOC,DHL_I_PKG,DHL_I_DOC,DHL_I_BIG_PK,DHL_I_BIG,
    DHL_E_50_PK,MSG_TARIFA_50,FLETE_AFORADO_KG,
    DHL_2027_DESDE,dhl2027,tablasDHL,
    DHL_E_PKG_27,DHL_E_DOC_27,DHL_I_PKG_27,DHL_I_DOC_27,DHL_E_PKG_BIG_27,DHL_I_PKG_MED_27,
    DHL_E_PK_300_27,DHL_E_50_PK_27,DHL_I_BIG_PK_27,DHL_I_BIG_27,
    UPS_E_LIQD,UPS_E_PK,UPS_E_MN,
    UPS_I_LIQD,UPS_I_PK,UPS_I_MN,
    UPS_SE_LIQD,UPS_SE_PK,UPS_SE_MN,
    UPS_SI_LIQD,UPS_SI_PK,UPS_SI_MN,
    UPS_SAVER_ES_IT,UPS_SAVER_ES_PK,UPS_SAVER_IT_PK,
    UPS_2027_DESDE,tablasUPS,ups2027,
    UPS_E_LIQD_27,UPS_E_PK_27,UPS_E_MN_27,UPS_I_LIQD_27,UPS_I_PK_27,UPS_I_MN_27,
    UPS_SE_LIQD_27,UPS_SE_PK_27,UPS_SE_MN_27,UPS_SI_LIQD_27,UPS_SI_PK_27,UPS_SI_MN_27,
    UPS_SAVER_ES_IT_27,UPS_SAVER_ES_PK_27,UPS_SAVER_IT_PK_27,
    resolverZona,
    getPesoVol,getDHL,getDHLBig,getDHLE50,getUPS,getUPSSaverEsIt,
    getSurge,getSurgeImportNuevo,getSurgeDHL,DHL_DEMANDA_DESDE,DHL_DEMANDA_HASTA,SURGE_IMPORT_NUEVO_DESDE,SURGE_IMPORT_NOV26_DESDE,UPS_DEMANDA_IRREG_DESDE,UPS_DEMANDA_MANEJO,UPS_DEMANDA_MAYOR_TAMANO,calcSeguroUPS,calcSeguroDHL,calcSeguro,seguroPropioMonto,DHL_PROTECCION_DOC,calcDHLExtras,calcUPSDimExtras,calcImpuestos,calcZonaEntrega,normalizarEntrega,
    TOPES_PIEZA,calcTopesPieza,MSG_CONTORNO_UPS,
    cotizarServicio,
  };
}
