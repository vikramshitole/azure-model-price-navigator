// Server-side search: the shared core wired to the live Azure Retail Prices API.
import { queryAll } from './pricesClient.js';
import { buildRegionDiscoveryFilter } from './filterBuilder.js';
import { createSearch } from './searchCore.js';

export { DEPLOYMENT_TYPES, ValidationError } from './searchCore.js';

export const searchSkus = createSearch((filter, { currencyCode }) => queryAll(filter, { currencyCode }));

/** Regions that offer Foundry Models, discovered from the API (cached by the client). */
export async function listRegions() {
  const res = await queryAll(buildRegionDiscoveryFilter());
  const map = new Map();
  for (const i of res.items) if (i.armRegionName) map.set(i.armRegionName, i.location);
  return [...map.entries()].map(([name, location]) => ({ name, location })).sort((a, b) => a.name.localeCompare(b.name));
}
