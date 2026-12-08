// SkyForge server: serves the game and three.js from node_modules. Stage 3 will add accounts, careers and a database.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');

// three.js is an npm dependency; the browser imports it through an import map (see public/index.html).
app.use('/vendor/three', express.static(path.join(__dirname, 'node_modules/three'), { maxAge: '7d', immutable: true }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: process.env.NODE_ENV === 'production' ? '10m' : 0 }));

app.get('/api/health', (_req, res) => res.json({ ok: true, name: 'skyforge', time: new Date().toISOString() }));
for (const name of ['aircraft', 'airports']) {
  app.get(`/api/${name}`, (_req, res) => res.json(JSON.parse(fs.readFileSync(path.join(__dirname, `public/data/${name}.json`), 'utf8'))));
}

const port = process.env.PORT || 3000;
app.listen(port, '0.0.0.0', () => console.log(`SkyForge running on http://localhost:${port}`));
