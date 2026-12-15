# U•CAN Safety Platform

U•CAN helps people in Uzbekistan document suspected product-safety problems, submit reports, and follow verified review updates.

## Features

- Uzbek-first, mobile-friendly web app designed to open as a Telegram Mini App.
- Telegram bot onboarding with name and verified contact sharing, followed by Telegram-authenticated app access.
- Product-safety reports with camera-captured photo/video evidence, GPS capture, and evidence-integrity checks.
- Preliminary AI analysis of photos. AI output is advisory and does not determine whether a product violates the law.
- Report timelines, staff review tools, audit events, and CSV export.
- Private evidence storage and phone-verified Super Admin bootstrap with role management for staff.

Telegram notifications, government-authority submission, and map/geocoding providers are not connected. Submitting a report records it in U•CAN; it does not send the report to a government authority.

## Technology

- pnpm workspaces, Node.js 24, TypeScript 5.9
- React, Vite, TanStack Query, Wouter, and the Telegram WebApp SDK
- Express 5 with an OpenAPI contract and generated TypeScript/Zod clients
- PostgreSQL with Drizzle ORM
- Replit App Storage for private evidence files
- Replit-managed OpenAI integration for preliminary photo analysis

## Requirements

- Node.js 24
- pnpm
- PostgreSQL
- A Telegram bot and its bot token
- Replit App Storage and Replit AI Integration configuration for the corresponding features

## Configuration

Set these values in Replit Secrets or the environment manager for your deployment. Do not commit credential values:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection |
| `SESSION_SECRET` | Signing authenticated sessions |
| `TELEGRAM_BOT_TOKEN` | Telegram bot and Mini App authentication |
| `TELEGRAM_MINI_APP_URL` | Public HTTPS Mini App URL; production can fall back to the published Replit domain |
| `TELEGRAM_WEBHOOK_URL` | Public HTTPS Telegram webhook URL |
| `UCAN_SUPER_ADMIN_PHONES` | Comma-separated approved international phone numbers for Super Admin bootstrap |
| `DEFAULT_OBJECT_STORAGE_BUCKET_ID` | Replit App Storage bucket |
| `PRIVATE_OBJECT_DIR` | Private evidence-object directory |
| `PUBLIC_OBJECT_SEARCH_PATHS` | App Storage search paths used by public app assets |
| `AI_INTEGRATIONS_OPENAI_BASE_URL` | Replit-managed OpenAI integration endpoint |
| `AI_INTEGRATIONS_OPENAI_API_KEY` | Replit-managed OpenAI integration credential |

Only a Telegram contact verified as belonging to the sender can match `UCAN_SUPER_ADMIN_PHONES`. Never promote a user from a typed phone number or from public signup alone.

## Run locally

Install dependencies from the workspace root:

```sh
pnpm install --frozen-lockfile
```

Configure the environment variables above, then run the API and web app in separate terminals:

```sh
pnpm --filter @workspace/api-server run dev
```

```sh
pnpm --filter @workspace/ucan-safety run dev
```

For local Telegram onboarding, configure a public HTTPS Mini App URL and webhook URL. Telegram cannot send webhook callbacks to a private development address.

Development database schema changes can be applied with:

```sh
pnpm --filter @workspace/db run push
```

This command is for the development database only. Keep development and production database operations separate.

## Checks

```sh
pnpm run typecheck
pnpm test:ucan:smoke
pnpm test:ucan:telegram-auth
```

Regenerate API clients after changing the OpenAPI contract:

```sh
pnpm --filter @workspace/api-spec run codegen
```

## Workspace layout

- `artifacts/ucan-safety/` — web app
- `artifacts/api-server/` — API, Telegram bot/webhook, reports, evidence, and admin routes
- `lib/api-spec/openapi.yaml` — HTTP contract source of truth
- `lib/api-client-react/` and `lib/api-zod/` — generated API clients and schemas
- `lib/db/` — database schema and access
- `scripts/` — smoke checks and Telegram authentication checks

See [`replit.md`](replit.md) for additional operating notes and architecture decisions.
