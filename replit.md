# U•CAN Safety Platform

U•CAN helps people in Uzbekistan document suspected product-safety problems, submit reports, and follow verified review updates.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API service.
- `pnpm --filter @workspace/ucan-safety run dev` — run the web app.
- `pnpm run typecheck` — typecheck libraries and all artifacts.
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API clients and Zod schemas from OpenAPI.
- `pnpm --filter @workspace/db run push` — push additive development database schema changes.
- Required managed configuration: `DATABASE_URL`, `SESSION_SECRET`, `TELEGRAM_BOT_TOKEN`, `AI_INTEGRATIONS_OPENAI_BASE_URL`, `AI_INTEGRATIONS_OPENAI_API_KEY`, `DEFAULT_OBJECT_STORAGE_BUCKET_ID`, `PRIVATE_OBJECT_DIR`.
- Set `TELEGRAM_MINI_APP_URL` and `TELEGRAM_WEBHOOK_URL` per environment. Production can fall back to Replit's published domain if the Mini App URL is missing. Telegram cannot deliver callbacks to Replit's private development URL; webhook callbacks must use a public HTTPS URL.
- For an intentional webhook move, set `TELEGRAM_WEBHOOK_ALLOWED_PREVIOUS_URL` to the exact current webhook URL once; remove it after the move is verified.
- Store `UCAN_SUPER_ADMIN_PHONES` in Replit Secrets as a comma-separated list of approved international phone numbers. Bootstrap `SUPER_ADMIN` only when a Telegram-authenticated user has shared that same contact with the bot; never promote a typed phone number or the first public signup automatically.
- Keep credentials in Replit Secrets; never add them to source files or `.env.example`.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9.
- Web: React, Vite, TanStack Query, Wouter, Telegram WebApp SDK.
- API: Express 5, OpenAPI-first contract, generated Orval client and Zod schemas.
- Database: PostgreSQL with Drizzle ORM.
- Evidence: private Replit App Storage objects; client SHA-256 is verified by the API before evidence becomes ready.
- AI: Replit-managed OpenAI integration using `gpt-6.1-sol` for preliminary photo analysis.

## Where things live

- `lib/api-spec/openapi.yaml` — source of truth for HTTP contracts.
- `lib/api-client-react/` and `lib/api-zod/` — generated; do not edit by hand.
- `lib/db/src/schema/ucan.ts` — U•CAN database schema.
- `artifacts/api-server/src/routes/` — reports, evidence, analysis, profile, admin, and event-stream routes.
- `artifacts/ucan-safety/src/App.tsx` and `index.css` — app routes and styles.
- `.replit-artifact/artifact.toml` inside each artifact — artifact workflow and deploy configuration.

## Architecture decisions

- Authentication uses Telegram Mini App `initData`, validated server-side with the bot token. The API issues a signed, HTTP-only session cookie; the bot collects a user's own shared contact and name before showing the Mini App button.
- New Telegram accounts use a generated internal user key. The existing `clerk_id` database column is retained as that internal key for now, so existing users and report references remain intact during the provider change.
- Bootstrap `SUPER_ADMIN` only from the phone number in a Telegram contact verified as belonging to the sender. A Super Admin may grant or revoke the `ADMIN` role for consumer/admin accounts from `/admin/users`; reviewer and Super Admin accounts are protected there. Users see new access after reopening the Mini App. Existing user/report rows are preserved and are not linked by an unverified email.
- Evidence remains private. The browser captures directly from a live camera, computes a SHA-256 hash, and uploads to private storage; the API independently verifies the uploaded bytes.
- AI output is explicitly preliminary and never determines a legal violation. It analyzes photos only; videos remain attached as evidence without automatic video analysis.
- Report status and timeline updates are server-recorded. The web app receives updates through authenticated Server-Sent Events and refreshes its API queries.
- Report submission means acceptance into U•CAN only. It does not mean delivery to a government authority.

## Product status and integrations

- Implemented: Uzbek-first app, Telegram bot contact/name onboarding, signed Mini App authentication, phone-verified Super Admin bootstrap, Super Admin-managed admin roles, camera-only photo/video capture, GPS capture, evidence integrity checks, preliminary AI analysis, report submission and tracking, profile settings, staff review/status updates, audit events, CSV export, and staff dashboard.
- Not connected: Telegram notifications, government-authority submission, and map/geocoding providers. Do not claim those actions occurred; the app exposes their integration readiness status.
- The event stream is in-memory and works within one API process. Use shared pub/sub before running multiple API replicas.
- Configure `UCAN_SUPER_ADMIN_PHONES` before expecting staff routes to work. The matching Telegram account must reopen the Mini App after the updated app is published so its role is refreshed. A normal browser session without Telegram auth can only open the public landing/sign-in screen.

## User preferences

- Product screens use Uzbek labels and the supplied U•CAN brand direction.

## Gotchas

- Run `pnpm --filter @workspace/api-spec run codegen` after editing OpenAPI before typechecking.
- Do not accept gallery/file-picker uploads as evidence; capture must use the live camera route.
- Do not replace privacy or authority disclaimers with claims that AI made a definitive safety finding or that a report reached a public agency.
- Keep production and development database operations separate. `db push` above applies to development only.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.
