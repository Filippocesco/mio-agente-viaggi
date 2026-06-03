// api/search.js
// Backend dell'agente di viaggio.
// Riceve  ?location=Rosolina&category=taxi  e restituisce i posti
// migliori usando la Google Places API (New).
//
// Deploy su Vercel: metti questo file in una cartella "api/" del progetto
// e imposta la variabile d'ambiente GOOGLE_PLACES_API_KEY con la tua chiave.

// Per ogni categoria della dashboard, il termine di ricerca da usare.
// Aggiungi qui le altre categorie quando le vorrai (hotel, farmacie, ecc.).
const CATEGORY_QUERIES = {
  taxi: "servizio taxi",
  ristoranti: "ristoranti",
  bar: "bar",
  locali: "locali notturni",
};

export default async function handler(req, res) {
  // Permette al frontend (la dashboard) di chiamare questo endpoint.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const location = (req.query.location || "").trim();
  const category = (req.query.category || "taxi").trim();

  if (!location) {
    return res.status(400).json({ error: "Manca il parametro 'location'." });
  }
  if (!process.env.GOOGLE_PLACES_API_KEY) {
    return res.status(500).json({ error: "Chiave API non configurata (GOOGLE_PLACES_API_KEY)." });
  }

  const term = CATEGORY_QUERIES[category] || category;
  const textQuery = `${term} a ${location}`;

  try {
    const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": process.env.GOOGLE_PLACES_API_KEY,
        // Campi che vogliamo indietro (il "field mask" è obbligatorio).
        "X-Goog-FieldMask": [
          "places.displayName",
          "places.rating",
          "places.userRatingCount",
          "places.priceLevel",
          "places.formattedAddress",
          "places.websiteUri",
          "places.googleMapsUri",
          "places.location",
        ].join(","),
      },
      body: JSON.stringify({
        textQuery,
        languageCode: "it",
        maxResultCount: 10,
      }),
    });

    const data = await r.json();
    if (!r.ok) {
      return res.status(r.status).json({
        error: data.error?.message || "Errore dalla Places API",
        raw: data,
      });
    }

    const risultati = (data.places || []).map((p) => ({
      nome: p.displayName?.text || "Senza nome",
      voto: p.rating ?? null,                 // es. 4.6
      numeroRecensioni: p.userRatingCount ?? 0,
      prezzo: p.priceLevel ?? null,           // es. "PRICE_LEVEL_INEXPENSIVE"
      indirizzo: p.formattedAddress || "",
      sito: p.websiteUri || null,             // <- il link "Entra sul sito"
      mappa: p.googleMapsUri || null,         // <- link a Google Maps
      coordinate: p.location || null,         // per calcolare la distanza in futuro
    }));

    // Ranking semplice: i meglio votati, dando peso anche al numero di recensioni
    // (un 5.0 con 2 recensioni vale meno di un 4.6 con 800).
    risultati.sort((a, b) => {
      const punteggio = (x) => (x.voto || 0) * Math.log10((x.numeroRecensioni || 0) + 1);
      return punteggio(b) - punteggio(a);
    });

    return res.status(200).json({ location, category, risultati });
  } catch (err) {
    return res.status(500).json({ error: String(err) });
  }
}

