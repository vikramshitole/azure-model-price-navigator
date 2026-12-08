// Serves the static build (docs/) locally, the way GitHub Pages would.
import express from 'express';
import path from 'node:path';

const dir = path.resolve(process.argv[2] ?? 'docs');
const port = Number(process.env.PORT ?? 8080);
express().use(express.static(dir)).listen(port, () => console.log(`Static site: http://localhost:${port}`));
