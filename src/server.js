import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { searchSkus, listRegions, DEPLOYMENT_TYPES, ValidationError } from './search.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT ?? 3000);

app.use(express.static(path.join(__dirname, '..', 'public')));

const asyncRoute = (fn) => (req, res) =>
  fn(req, res).catch((err) => {
    const status = err instanceof ValidationError ? 400 : err.status && err.status < 500 ? 502 : 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: err.message });
  });

app.get('/api/deployment-types', (_req, res) => res.json(DEPLOYMENT_TYPES));

app.get(
  '/api/regions',
  asyncRoute(async (_req, res) => res.json(await listRegions())),
);

// GET /api/skus?model=gpt-4o&region=eastus&deployment=global:standard&currency=USD
app.get(
  '/api/skus',
  asyncRoute(async (req, res) => {
    const { model, region, deployment, currency } = req.query;
    res.json(
      await searchSkus({
        model: String(model ?? ''),
        region: String(region ?? '').toLowerCase(),
        deployment: deployment ? String(deployment) : undefined,
        currencyCode: currency ? String(currency).toUpperCase() : 'USD',
      }),
    );
  }),
);

app.listen(PORT, () => console.log(`Azure SKU finder running at http://localhost:${PORT}`));
