import type { Config } from '../config';
import type { Db } from '../db';
import type { Clock } from '../util';
import { MockDiscovery, OsmDiscovery, type DiscoveryProvider } from './discovery';
import { createFlightService, type FlightService } from './flights';
import { GazetteerGeocoder, NominatimGeocoder, ResilientGeocoder, type Geocoder } from './geo';
import { Upstream, type FetchFn } from './http';
import { EstimateRouter, OsrmRouter, type Router } from './routing';

export interface Providers {
  upstream: Upstream;
  geocoder: Geocoder;
  router: Router;
  flights: FlightService;
  discovery: DiscoveryProvider;
}

export function createProviders(cfg: Config, db: Db, clock: Clock, fetchFn: FetchFn = (u, i) => fetch(u, i)): Providers {
  const up = new Upstream(db, fetchFn, `Homeward/1.0 (${cfg.contactEmail})`, clock);
  const geocoder: Geocoder = cfg.providers.geocoder === 'mock' ? new GazetteerGeocoder() : new ResilientGeocoder(new NominatimGeocoder(up, cfg.urls.geocoder));
  const router: Router = cfg.providers.router === 'estimate' ? new EstimateRouter() : new OsrmRouter(up, cfg.urls.router);
  const discovery: DiscoveryProvider = cfg.providers.discovery === 'mock' ? new MockDiscovery() : new OsmDiscovery(up, cfg.urls.overpass, cfg.urls.wikipedia);
  return { upstream: up, geocoder, router, flights: createFlightService(cfg, up, () => clock.now()), discovery };
}

export type { FetchFn };
