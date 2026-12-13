// A small offline gazetteer: major cities and hub airports. Used by the demo/offline geocoder,
// by the booking-text importer (IATA codes) and as a fallback when the geocoder is unreachable.

export interface GazEntry {
  name: string;
  lat: number;
  lon: number;
  iata?: string;
  kind: 'city' | 'airport';
  country?: string;
}

const C = (name: string, lat: number, lon: number, country: string): GazEntry => ({ name, lat, lon, country, kind: 'city' });
const A = (name: string, iata: string, lat: number, lon: number, country: string): GazEntry => ({ name, iata, lat, lon, country, kind: 'airport' });

export const GAZETTEER: GazEntry[] = [
  C('London', 51.5074, -0.1278, 'United Kingdom'),
  C('Manchester', 53.4808, -2.2426, 'United Kingdom'),
  C('Edinburgh', 55.9533, -3.1883, 'United Kingdom'),
  C('Chelmsford', 51.7356, 0.4685, 'United Kingdom'),
  C('Paris', 48.8566, 2.3522, 'France'),
  C('Lisbon', 38.7223, -9.1393, 'Portugal'),
  C('Porto', 41.1579, -8.6291, 'Portugal'),
  C('Madrid', 40.4168, -3.7038, 'Spain'),
  C('Barcelona', 41.3874, 2.1686, 'Spain'),
  C('Berlin', 52.52, 13.405, 'Germany'),
  C('Frankfurt', 50.1109, 8.6821, 'Germany'),
  C('Amsterdam', 52.3676, 4.9041, 'Netherlands'),
  C('Rome', 41.9028, 12.4964, 'Italy'),
  C('Istanbul', 41.0082, 28.9784, 'Türkiye'),
  C('Dubai', 25.2048, 55.2708, 'United Arab Emirates'),
  C('Abu Dhabi', 24.4539, 54.3773, 'United Arab Emirates'),
  C('Delhi', 28.6139, 77.209, 'India'),
  C('Mumbai', 19.076, 72.8777, 'India'),
  C('Singapore', 1.3521, 103.8198, 'Singapore'),
  C('Tokyo', 35.6762, 139.6503, 'Japan'),
  C('Sydney', -33.8688, 151.2093, 'Australia'),
  C('New York', 40.7128, -74.006, 'United States'),
  C('Boston', 42.3601, -71.0589, 'United States'),
  C('Chicago', 41.8781, -87.6298, 'United States'),
  C('Los Angeles', 34.0522, -118.2437, 'United States'),
  C('San Francisco', 37.7749, -122.4194, 'United States'),
  C('Toronto', 43.6532, -79.3832, 'Canada'),
  C('Mexico City', 19.4326, -99.1332, 'Mexico'),
  C('São Paulo', -23.5505, -46.6333, 'Brazil'),
  C('Nairobi', -1.2921, 36.8219, 'Kenya'),
  C('Cape Town', -33.9249, 18.4241, 'South Africa'),
  A('London Heathrow Airport', 'LHR', 51.47, -0.4543, 'United Kingdom'),
  A('London Gatwick Airport', 'LGW', 51.1537, -0.1821, 'United Kingdom'),
  A('Manchester Airport', 'MAN', 53.3537, -2.275, 'United Kingdom'),
  A('Edinburgh Airport', 'EDI', 55.95, -3.3725, 'United Kingdom'),
  A('Paris Charles de Gaulle Airport', 'CDG', 49.0097, 2.5479, 'France'),
  A('Lisbon Humberto Delgado Airport', 'LIS', 38.7742, -9.1342, 'Portugal'),
  A('Porto Francisco Sá Carneiro Airport', 'OPO', 41.2481, -8.6814, 'Portugal'),
  A('Madrid Barajas Airport', 'MAD', 40.4983, -3.5676, 'Spain'),
  A('Barcelona El Prat Airport', 'BCN', 41.2974, 2.0833, 'Spain'),
  A('Frankfurt Airport', 'FRA', 50.0379, 8.5622, 'Germany'),
  A('Amsterdam Schiphol Airport', 'AMS', 52.3105, 4.7683, 'Netherlands'),
  A('Rome Fiumicino Airport', 'FCO', 41.8003, 12.2389, 'Italy'),
  A('Istanbul Airport', 'IST', 41.2753, 28.7519, 'Türkiye'),
  A('Dubai International Airport', 'DXB', 25.2532, 55.3657, 'United Arab Emirates'),
  A('Abu Dhabi International Airport', 'AUH', 24.433, 54.6511, 'United Arab Emirates'),
  A('Indira Gandhi International Airport', 'DEL', 28.5562, 77.1, 'India'),
  A('Chhatrapati Shivaji Maharaj International Airport', 'BOM', 19.0896, 72.8656, 'India'),
  A('Singapore Changi Airport', 'SIN', 1.3644, 103.9915, 'Singapore'),
  A('Tokyo Haneda Airport', 'HND', 35.5494, 139.7798, 'Japan'),
  A('Sydney Kingsford Smith Airport', 'SYD', -33.9399, 151.1753, 'Australia'),
  A('John F. Kennedy International Airport', 'JFK', 40.6413, -73.7781, 'United States'),
  A('Newark Liberty International Airport', 'EWR', 40.6895, -74.1745, 'United States'),
  A('Boston Logan International Airport', 'BOS', 42.3656, -71.0096, 'United States'),
  A("Chicago O'Hare International Airport", 'ORD', 41.9742, -87.9073, 'United States'),
  A('Los Angeles International Airport', 'LAX', 33.9416, -118.4085, 'United States'),
  A('San Francisco International Airport', 'SFO', 37.6213, -122.379, 'United States'),
  A('Toronto Pearson International Airport', 'YYZ', 43.6777, -79.6248, 'Canada'),
  A('Mexico City International Airport', 'MEX', 19.4363, -99.0721, 'Mexico'),
  A('São Paulo Guarulhos International Airport', 'GRU', -23.4356, -46.4731, 'Brazil'),
  A('Jomo Kenyatta International Airport', 'NBO', -1.3192, 36.9278, 'Kenya'),
  A('Cape Town International Airport', 'CPT', -33.9715, 18.6021, 'South Africa'),
];

export const byIata = (code: string): GazEntry | undefined => GAZETTEER.find((g) => g.iata === code.toUpperCase());

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function searchGazetteer(q: string, airportsOnly = false): GazEntry[] {
  const n = norm(q.trim());
  if (!n) return [];
  const scored: Array<{ g: GazEntry; s: number }> = [];
  for (const g of GAZETTEER) {
    if (airportsOnly && g.kind !== 'airport') continue;
    const name = norm(g.name);
    let s = 0;
    if (g.iata && g.iata.toLowerCase() === n) s = 100;
    else if (name === n) s = 90;
    else if (name.startsWith(n)) s = 70;
    else if (name.split(/\s+/).some((w) => w.startsWith(n))) s = 50;
    else if (name.includes(n)) s = 30;
    else if (g.country && norm(g.country).startsWith(n)) s = 10;
    if (s) scored.push({ g, s: s + (g.kind === 'city' ? 1 : 0) });
  }
  return scored.sort((a, b) => b.s - a.s).slice(0, 8).map((x) => x.g);
}

/** IATA → ICAO airline codes, for matching live aircraft callsigns (BA117 → BAW117). */
export const AIRLINE_ICAO: Record<string, string> = {
  BA: 'BAW', AA: 'AAL', UA: 'UAL', DL: 'DAL', LH: 'DLH', AF: 'AFR', KL: 'KLM', EK: 'UAE', QR: 'QTR', EY: 'ETD', TK: 'THY', SQ: 'SIA', CX: 'CPA',
  QF: 'QFA', AC: 'ACA', WN: 'SWA', B6: 'JBU', AS: 'ASA', FR: 'RYR', U2: 'EZY', W6: 'WZZ', IB: 'IBE', VY: 'VLG', TP: 'TAP', LX: 'SWR', OS: 'AUA',
  SK: 'SAS', AY: 'FIN', EI: 'EIN', AZ: 'ITY', NH: 'ANA', JL: 'JAL', KE: 'KAL', OZ: 'AAR', AI: 'AIC', '6E': 'IGO', SG: 'SEJ', SU: 'AFL', LA: 'LAN',
  AM: 'AMX', CM: 'CMP', AV: 'AVA', ET: 'ETH', SA: 'SAA', MS: 'MSR', SV: 'SVA', GF: 'GFA', WY: 'OMA', RJ: 'RJA', MH: 'MAS', TG: 'THA', GA: 'GIA',
  PR: 'PAL', VN: 'HVN', BR: 'EVA', CI: 'CAL', CA: 'CCA', MU: 'CES', CZ: 'CSN', HU: 'CHH', NZ: 'ANZ', VA: 'VOZ', JQ: 'JST', F9: 'FFT', NK: 'NKS',
  G4: 'AAY', HA: 'HAL', WS: 'WJA', PC: 'PGT', DY: 'NOZ', BY: 'TOM', LO: 'LOT', SN: 'BEL', TO: 'TVF', AT: 'RAM', KQ: 'KQA', WB: 'RWD',
};
