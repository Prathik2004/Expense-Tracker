<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Trip expense storage

Trip workspaces and their expenses are stored in the `trip_expense_logs` MongoDB collection in the database configured by the existing `MONGODB_URI`. The collection is created by MongoDB when the first trip is saved. Trip endpoints are authenticated under `/trip-expenses`.

## INDmoney MCP connection

The backend acts only as an MCP client and uses the official INDmoney endpoint. The integration is disabled by default. To enable the connection:

1. Set `INDMONEY_MCP_ENABLED=true`.
2. Set `INDMONEY_REDIRECT_URI` to the exact public backend callback URL ending in `/integrations/indmoney/callback`, and `FRONTEND_URL` to the public frontend URL users return to after connecting. INDmoney currently approves only loopback redirect URIs (and a few known MCP clients) for dynamic client registration. When it rejects the configured public callback, the backend registers `http://127.0.0.1:53682/integrations/indmoney/callback` instead and the Integrations page asks the user to paste the address INDmoney sends them to (`POST /integrations/indmoney/complete`); each connection remembers which callback it was authorized with. With `NODE_ENV=production` the backend refuses to start if `INDMONEY_REDIRECT_URI` is missing or public plain HTTP, or if `FRONTEND_URL` is missing, not HTTPS, or a localhost address; local development may use the backend's localhost callback and falls back to `http://localhost:3000` for the frontend. Dynamically registered INDmoney clients are stored per callback URL (`indmoney_oauth_clients`), so changing `INDMONEY_REDIRECT_URI`, or sharing one database between local and deployed backends, registers a separate client instead of reusing one whose redirect URI points elsewhere.
3. Generate a unique encryption key with the command shown in `.env.example` and store it as `INTEGRATION_ENCRYPTION_KEY` in the backend's secret manager. Do not commit the key or put it in Vercel frontend variables.
4. Restart the backend. On the first Connect action, the official MCP SDK discovers INDmoney's published OAuth metadata and dynamically registers the Expensify client with the configured callback. The user then signs in directly with INDmoney. Expensify requests only the published `portfolio:read` scope.

The backend encrypts OAuth tokens, PKCE state, dynamically registered client information, and the latest fetched holdings snapshot before storing them in MongoDB. The callback validates the one-time OAuth state and issuer. **Sync Now** calls only the fixed `networth_holdings` MCP tool for the signed-in user's account, using asset types advertised in that tool's input schema. It requires the tool's `readOnlyHint` and rejects a destructive hint; it never accepts arbitrary tool names, never passes `family_member`, and never calls `save_analysis` or any trade/order/write tool. The authenticated `GET /integrations/indmoney/snapshot` endpoint returns normalized values from that saved snapshot to the same user. It also unwraps JSON and text-wrapped MCP responses; unrecognized payloads include only a non-sensitive response-shape hint. The Portfolio page displays recognized holdings separately from manual entries, while its headline value, invested amount, return, and ROI use the latest sync across all returned asset types.

## MCP server for Claude (read-only)

The backend serves a remote MCP server (Streamable HTTP) at `POST /mcp` so Claude can read a user's data. It is strictly read-only: no tool creates, edits, or deletes anything.

**Authentication.** Users create personal access tokens on the **MCP** page (`/settings/mcp`) in the web app. Each token:

- is 256 bits of randomness with the prefix `expmcp_`, shown once, and stored only as a SHA-256 hash;
- has an expiry (7–365 days), and can be renamed, re-scoped, or revoked at any time (changes apply on the next request);
- is accepted only at `/mcp`. Session JWTs are rejected at `/mcp`, and MCP tokens are rejected by the rest of the API, including token management;
- is limited to 10 active per user, rate-limited per token (`MCP_RATE_LIMIT_PER_MINUTE`, default 60), and repeated bad tokens from one IP are throttled.

**Permissions.** Each token has one or more read scopes, which the user switches on and off: `profile:read`, `transactions:read`, `budgets:read`, `goals:read`, `liquid_funds:read`, `lending:read`, `portfolio:read`, `trips:read`, `notifications:read`. The server is built per request from the token, so tools outside its scopes are never listed or callable. `get_access_info` is always available and tells Claude what it can see.

**Auditing.** Every tool call is logged in `mcp_audit_logs` (kept 90 days) and shown under each token's **Recent activity**. Creating a token sends a security notification.

**Connecting.** Claude Code:

```bash
claude mcp add --transport http expensify https://<backend>/mcp --header "Authorization: Bearer <token>"
```

Claude Desktop uses `mcp-remote` with the same URL and header; the settings page shows a ready-to-paste config after a token is created. Browser `Origin` headers must be `https://claude.ai`, `https://claude.com`, `FRONTEND_URL`, or listed in `MCP_ALLOWED_ORIGINS`.

Code lives in `src/mcp`: `mcp.controller.ts` (endpoint and auth), `mcp-tools.ts` (tool catalogue), `mcp-read.service.ts` (the only data access, read methods only), and `mcp-token.service.ts` (token lifecycle and audit).

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
