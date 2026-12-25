const words = (
  'abeto acacia aceite acero agua aguja alameda albahaca aldea alfalfa algodon almendra ' +
  'almohada alondra altar amapola ancla anillo antena apio arado arbol arcilla ardilla arena ' +
  'armario arroyo arroz atalaya avellana avena azafran azulejo bahia balcon ballena bambu banco ' +
  'bandera barco barro bastidor baul bellota berenjena boceto bodega bolsillo bosque botella ' +
  'bravura brisa bronce brote brujula buho buzon caballo cabina cacao cadena cajon calabaza ' +
  'caldera cometa camino campana canasta canela cantera capitan caracol carbon carpeta carreta ' +
  'cartel casco castillo cebolla cedro ceniza cepillo cereza cesta ciervo cigarra cipres ciruela ' +
  'clavel cobre codorniz colina colmena compas concha copla coral corcho cordel corteza costura ' +
  'cristal cuaderno cuchara cueva dado dedal delfin desvan diario dibujo duna ebano encina ' +
  'enebro ensayo erizo escalera escoba esfera espejo espiga esponja establo estanque estrella ' +
  'faisan farol faro fieltro flauta flecha fresno fuente gacela galeon ganso garza gaviota ' +
  'girasol glaciar globo golondrina gorrion granate granero grillo guitarra harina helecho ' +
  'herradura hiedra higuera hilera hoguera hojalata hormiga horno huerto iguana isla jabon ' +
  'jardin jarron jazmin jilguero jinete ladrillo laguna lampara laurel lavanda lechuza lente ' +
  'lienzo limonero lince linterna llanura lluvia madera madeja maleta mandarina manzana marea ' +
  'marfil margarita mariposa martillo melodia membrillo menta mercado mimbre mirlo molino ' +
  'montura morera mosaico muelle musgo naranja navio nevada niebla nogal noria nube olivo ' +
  'orilla orquesta otero oveja paloma palmera panal pantano papiro parra pasillo pedal peldano ' +
  'pepita perla pesca petalo piedra pimienta pincel pinar pizarra planeta pluma polea pomelo ' +
  'pradera puente puerto quinta racimo rastrillo raton rebano refugio regadera reloj remanso ' +
  'resina retama ribera rocio romero rosal rueda sabana salina sandalia semilla sendero serrano ' +
  'sirena sombra sombrero tambor tapiz tejado telar templo tierra tijera tinaja tomillo topacio ' +
  'tormenta torre tortuga trebol trigal trineo trompeta tronco tulipan turron valle vapor vela ' +
  'velero ventana verano vereda viento viga violeta yegua zafiro zapato zarza zorzal'
).split(' ');

/** Three words and four digits, easy to read aloud: «mimbre-tejado-faro-7402». */
export function temporaryPassword() {
  const picked = [1, 2, 3].map(() => words[randomBelow(words.length)]);
  return [...picked, String(randomBelow(10_000)).padStart(4, '0')].join('-');
}

function randomBelow(limit: number) {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  return Math.floor((value / 2 ** 32) * limit);
}
