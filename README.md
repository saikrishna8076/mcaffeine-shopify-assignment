# Shopify Technical Assignment (`shopify-assignment`)

A complete, modular, production-minded implementation covering all three components of the Shopify Technical Assignment:

1. **Part 1 — Shopify Theme & Frontend** ([part1-shopify-theme/](./part1-shopify-theme))
2. **Part 2 — Node.js Backend & Shopify Admin GraphQL API** ([part2-shopify-backend/](./part2-shopify-backend))
3. **Part 3 — Centralized Multi-Store Master Logs System & Dashboard** ([part3-master-logs/](./part3-master-logs))

---

## Repository Structure

```text
shopify-assignment/
├── part1-shopify-theme/          # Reusable Shopify OS 2.0 section, 4 card snippets, CSS, JS, tests
├── part2-shopify-backend/        # Express + Shopify Admin GraphQL API (2026-10) + HMAC webhooks + Postman
├── part3-master-logs/            # Multi-store webhook ingestion, queue, PostgreSQL, REST APIs, Dashboard UI
├── docs/
│   ├── API_DOCUMENTATION.md      # Complete Part 2 & Part 3 API reference + sample payloads
│   └── ARCHITECTURE_AND_WALKTHROUGH.md  # Mermaid diagram, DB schema, 7 walkthrough topics & limitations
└── README.md
```

---

## Quick Verification & Test Commands

### Part 1 — Shopify Theme Verification
```bash
node part1-shopify-theme/tests/verify-theme.js
```

### Part 2 — Shopify GraphQL Backend Tests
```bash
cd part2-shopify-backend
npm install
cp .env.example .env
npm test
```

### Part 3 — Master Logs Backend & Dashboard Tests
```bash
cd part3-master-logs
npm install
cp .env.example .env
npm test
```

To run Part 3 live with PostgreSQL:
```bash
cd part3-master-logs
docker compose up -d          # Or point DATABASE_URL in .env to an existing PostgreSQL instance
npm run migrate
npm start                     # Dashboard available at http://localhost:3002
```

---

## Key Credentials & Environment Variables

Neither `.env` file is committed to Git. Before connecting to a live Shopify development store, fill in:
- **Part 2** (`part2-shopify-backend/.env`):
  - `SHOPIFY_STORE_DOMAIN` (e.g., `your-dev-store.myshopify.com`)
  - `SHOPIFY_ADMIN_ACCESS_TOKEN` (`shpat_...`)
  - `SHOPIFY_WEBHOOK_SECRET` (App Client Secret / Webhook signing secret)
  - `SHOPIFY_DEFAULT_LOCATION_ID` *(optional; auto-resolved if omitted)*
- **Part 3** (`part3-master-logs/.env`):
  - `DATABASE_URL` (PostgreSQL connection string)
  - `TOKEN_ENCRYPTION_KEY` (64-char hex AES-256-GCM key)
  - `SHOPIFY_WEBHOOK_SECRET` (Shopify app webhook signing secret)
  - `DASHBOARD_API_KEY` *(optional API protection key)*

---

## Documentation Index
- [Part 1 README](./part1-shopify-theme/README.md) — Theme installation, metafield definitions, Dynamic Sources, accessibility & responsive architecture.
- [Part 2 README](./part2-shopify-backend/README.md) — GraphQL `2026-10` mutations, inventory model, retry/backoff, HMAC verification & Postman collection.
- [Part 3 README](./part3-master-logs/README.md) — PostgreSQL setup, migrations, queue processing, dashboard usage & supported webhook topics.
- [API Documentation](./docs/API_DOCUMENTATION.md) — Full endpoint specs and redacted sample Shopify webhook payloads.
- [Architecture & Technical Walkthrough](./docs/ARCHITECTURE_AND_WALKTHROUGH.md) — System architecture diagram, database schema, all 7 walkthrough topics, platform limitations, and production roadmap.
