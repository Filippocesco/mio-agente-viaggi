// api/search.js
// Backend dell'agente di viaggio — riferimento = DOVE ALLOGGI (non il centro citta').
//
//   ?location=Hotel Danieli, Venezia&category=ristoranti&km=3
//   ?lat=45.4341&lng=12.3404&category=bar&km=1          (posizione GPS)
//   ...&sort=vicino   per ordinare per distanza
//
// Logica:
//  1. il centro e' il TUO punto (indirizzo/hotel geocodificato, oppure le coordinate GPS)
//  2. cerco la categoria attorno a quel punto
//  3. tengo solo i posti entro "km" da TE  +  calcolo la distanza reale
//  4. elimino i doppioni
// Usa solo la Places API (New), gia' attiva. Nessuna nuova API da abilitare.

const CATEGORY_QUERIES = {
  taxi: "servizio taxi",
  ristoranti: "ristoranti",
  bar: "bar",
  locali: "locali notturni",
  hotel: "hotel",
  attrazioni: "attrazioni turistiche",
};

const PLACES_URL = "https://places.googleapis.com/v1/places:searchText";
const MAX_KM_DEFAULT = 5; // raggio attorno a te (km)

function distanzaKm(a, b) {
  const R = 6371, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

async function textSearch(body, fieldMask, apiKey) {
  const r = await fetch(PLACES_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": fieldMask },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  return { ok: r.ok, status: r.status, data };
}

// geocodifica un indirizzo/hotel in coordinate (con la stessa Places API)
async function geocode(testo, apiKey) {
  const { ok, data } = await textSearch(
    { textQuery: testo, languageCode: "it", maxResultCount: 1 },
    "places.location",
    apiKey
  );
  const loc = ok && data.places && data.places[0] && data.places[0].location;
  return loc ? { lat: loc.latitude, lng: loc.longitude } : null;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const location = (req.query.location || "").trim();
  const category = (req.query.category || "taxi").trim();
  const sort = (req.query.sort || "voto").trim();
  const maxKm = Number(req.query.km) > 0 ? Number(req.query.km) : MAX_KM_DEFAULT;
  const lat = parseFloat(req.query.lat);
  const lng = parseFloat(req.query.lng);
  const haCoordinate = Number.isFinite(lat) && Number.isFinite(lng);

  if (!location && !haCoordinate)
    return res.status(400).json({ error: "Serve 'location' (indirizzo/hotel) oppure 'lat' e 'lng' (GPS)." });

  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "Chiave API non configurata (GOOGLE_PLACES_API_KEY)." });

  const term = CATEGORY_QUERIES[category] || category;

  try {
    // 1. il TUO punto di riferimento
    let centro = null;
    if (haCoordinate) centro = { lat, lng };
    else centro = await geocode(location, apiKey);

    // 2. cerca la categoria attorno a quel punto
    const biasRadius = Math.min(50000, Math.max(1000, maxKm * 1000));
    const body = {
      textQuery: centro ? term : `${term} a ${location}`,
      languageCode: "it",
      maxResultCount: 20,
    };
    if (centro) {
      body.locationBias = { circle: { center: { latitude: centro.lat, longitude: centro.lng }, radius: biasRadius } };
    }
    const fieldMask = [
      "places.id", "places.displayName", "places.rating", "places.userRatingCount",
      "places.priceLevel", "places.formattedAddress", "places.websiteUri",
      "places.googleMapsUri", "places.location",
    ].join(",");

    const { ok, status, data } = await textSearch(body, fieldMask, apiKey);
    if (!ok) return res.status(status).json({ error: data.error?.message || "Errore dalla Places API", raw: data });

    // 3. mappa + distanza da TE
    let risultati = (data.places || []).map((p) => {
      const coord = p.location ? { lat: p.location.latitude, lng: p.location.longitude } : null;
      const dist = (centro && coord) ? +distanzaKm(centro, coord).toFixed(1) : null;
      return {
        id: p.id,
        nome: p.displayName?.text || "Senza nome",
        voto: p.rating ?? null,
        numeroRecensioni: p.userRatingCount ?? 0,
        prezzo: p.priceLevel ?? null,
        indirizzo: p.formattedAddress || "",
        sito: p.websiteUri || null,
        mappa: p.googleMapsUri || null,
        coordinate: coord,
        distanzaKm: dist,
      };
    });

    // 4. elimina i doppioni
    const visti = new Set();
    risultati = risultati.filter((r) => {
      if (r.id && visti.has(r.id)) return false;
      if (r.id) visti.add(r.id);
      return true;
    });

    // 5. tieni solo quelli entro il raggio da TE
    if (centro) risultati = risultati.filter((r) => r.distanzaKm == null || r.distanzaKm <= maxKm);

    // 6. ordina
    if (sort === "vicino") {
      risultati.sort((a, b) => (a.distanzaKm ?? 1e9) - (b.distanzaKm ?? 1e9));
    } else {
      const punteggio = (x) => (x.voto || 0) * Math.log10((x.numeroRecensioni || 0) + 1);
      risultati.sort((a, b) => punteggio(b) - punteggio(a));
    }

    return res.status(200).json({ riferimento: centro, raggioKm: maxKm, category, ordine: sort, risultati });
  } catch (err) {
    return res.status(500).json({ error: String(err) });
  }
}
