# create-pikku

A CLI tool for generating new Pikku projects from templates.

## Installation

```bash
# Using npm create (recommended)
npm create pikku@latest

# Using npx
npx create-pikku

# Install globally
npm install -g create-pikku
```

## Usage

### Default Mode

Running without arguments scaffolds the default starter template, keeps the
default frontend, installs dependencies with [Bun](https://bun.sh), runs Pikku
setup and runs `bun run dev`:

```bash
npm create pikku@latest
```

By default this creates `./my-app`. Use `--name` to override it.

The starter template is downloaded from
[`pikkujs/starter-template`](https://github.com/pikkujs/starter-template) at its
latest `main`, never a pinned commit. `--version <ref>` downloads another
branch, tag or commit of that repository instead. For a recipe,
`--version` names a ref of `pikkujs/pikku`; for another template, a ref of its
own repository (`pikkujs/nextjs-app-starter` for `nextjs-full`, see below for
`online-shop`).

If a downloaded template is empty or has no `package.json`, `create-pikku` exits
with a non-zero status and creates no project.

The starter template uses Bun. It accepts no `--package-manager` other than `bun`
and no `--yarn-link`, and `create-pikku` stops before downloading if you pass
either, or if it is going to install and `bun` cannot be run.

`create-pikku` does not create the starter's database. Before the first
`bun run dev`, run these in the project, as `create-pikku` prints them:

```bash
bunx --bun pikku db generate
bunx --bun pikku db migrate
```

With `--skip-install`, run `bun install` and `bunx --bun pikku all` before them.

For every template, if installing or a setup step fails, `create-pikku` exits with
a non-zero status and does not report the setup as complete. The project files
stay in place.

### Templates and recipes

`create-pikku` offers two kinds of project:

- **Templates** are full apps, each downloaded from its own repository:
  `starter` (the default), `online-shop` and `nextjs-full`. Pass `--template`.
- **Recipes** are only the parts needed to run Pikku in one place (Express,
  AWS Lambda, BullMQ, …), downloaded from `recipes/` in `pikkujs/pikku`. Pass
  `--recipe`. `--template` still accepts a recipe name, as it always has.

`--variations` asks which kind first, then which one.

### The online shop

```bash
bun create pikku --template online-shop --name my-shop
```

The shop is downloaded from
[`pikkujs/template-online-shop`](https://github.com/pikkujs/template-online-shop)
at its `pikku-0.13` branch (`--version <ref>` names another). That repository
also feeds the examples on pikku.dev, so before anything is written to your
project, `create-pikku` removes what exists only for the website:

- every `@snippet` marker line (`// @snippet start …`, `-- @snippet end …`,
  `hide`, `show`, `keep`, `skip`);
- `**/*.example.*`, `**/client-examples.ts` and `pikku.example.config.json`;
- every root `package.json` script except `prebuild`, `build`, `dev`, `test`,
  `tsc`, `lint`, `format`, `format:check`, `db:generate`, `db:migrate`,
  `db:reset` and `validate`.

If a file that stays imports a file that would be removed, or a script that
stays runs one that would be removed, `create-pikku` stops and creates no
project, naming the import.

A template can state these rules itself in a `template.json` at its root,
which replaces the defaults above and is removed from the project:

```json
{
  "strip": {
    "files": ["**/*.example.*", "pikku.example.config.json"],
    "snippetMarkers": true,
    "scripts": { "keep": ["prebuild", "build", "dev", "test", "tsc"] }
  }
}
```

`files` are globs matched against the whole path from the template root (`**`
spans directories, `*` does not). Without `scripts`, every script stays; without
`snippetMarkers: true`, the markers stay. An unknown key is an error.

Like the starter, the shop uses Bun only. After creating it:

```bash
cd my-shop
bunx --bun pikku db migrate
bun run dev
```

### Variations Mode

Use `--variations` to access the full template picker and interactive options:

```bash
npm create pikku@latest -- --variations
```

### CLI Mode

Specify all options upfront to skip interactive prompts:

```bash
npm create pikku@latest -- --template express --name my-app --install --package-manager npm
```

## CLI Options

| Option                        | Short | Description                           | Example                  |
| ----------------------------- | ----- | ------------------------------------- | ------------------------ |
| `--template <template>`       | `-t`  | Full app to create (or a recipe name) | `--template online-shop` |
| `--recipe <recipe>`           | `-r`  | Recipe to create                      | `--recipe express`       |
| `--name <name>`               | `-n`  | Project name                          | `--name my-app`          |
| `--install`                   | `-i`  | Install dependencies automatically    | `--install`              |
| `--package-manager <manager>` | `-p`  | Package manager to use                | `--package-manager yarn` |
| `--version <version>`         | `-v`  | Template ref (branch, tag or commit)  | `--version main`         |
| `--yarn-link <path>`          |       | Link to local Pikku development       | `--yarn-link ../pikku`   |
| `--variations`                |       | Show all template variations          | `--variations`           |
| `--frontend <frontend>`       |       | Frontend to keep for starter template | `--frontend app`         |
| `--help`                      | `-h`  | Display help information              | `--help`                 |

## Available Templates

| Template      | Description                                                   |
| ------------- | ------------------------------------------------------------- |
| `starter`     | Opinionated starter (default; `starter-template` still works) |
| `online-shop` | Online shop: catalogue, basket, checkout workflow, emails     |
| `nextjs-full` | Next.js book application                                      |

## Available Recipes

### Server Recipes

| Template               | Description                   | Features                        |
| ---------------------- | ----------------------------- | ------------------------------- |
| `aws-lambda`           | AWS Lambda template           | HTTP, Scheduled tasks           |
| `aws-lambda-websocket` | Serverless WebSocket template | Channels (WebSockets)           |
| `cloudflare-workers`   | Cloudflare Workers template   | HTTP, Scheduled tasks           |
| `cloudflare-websocket` | Cloudflare WebSocket template | Channels (WebSockets)           |
| `express`              | Express.js server template    | HTTP, Scheduled tasks, SSE      |
| `express-middleware`   | Express middleware template   | HTTP, Scheduled tasks, SSE      |
| `fastify`              | Fastify server template       | HTTP, SSE                       |
| `fastify-plugin`       | Fastify plugin template       | HTTP, SSE                       |
| `uws`                  | uWebSockets.js template       | HTTP, Channels, Scheduled tasks |
| `ws`                   | WebSocket server template     | HTTP, Channels, Scheduled tasks |

### Queue Recipes

| Template  | Description                 | Features         |
| --------- | --------------------------- | ---------------- |
| `bullmq`  | BullMQ Redis queue template | Queue processing |
| `pg-boss` | PostgreSQL queue template   | Queue processing |

### Full-Stack Recipes

| Recipe     | Description                             | Features         |
| ---------- | --------------------------------------- | ---------------- |
| `nextjs`   | Next.js hello world                     | HTTP, Full-stack |
| `tanstack` | TanStack Start frontend served by Pikku | HTTP, Full-stack |

### Specialized Recipes

| Template     | Description                   | Features |
| ------------ | ----------------------------- | -------- |
| `mcp-server` | Model Context Protocol server | MCP      |

## Package Managers

Supported package managers:

- `npm` - Most popular package manager
- `yarn` - What Pikku usually uses
- `bun` - Experimental support (required by the starter template)
- `pnpm` - Not currently available

## Examples

### Basic Express App

```bash
npm create pikku@latest -- --template express --name my-express-app --package-manager npm --install
```

### AWS Lambda with Scheduled Tasks

```bash
npm create pikku@latest -- --template aws-lambda --name my-lambda-app --package-manager yarn --install
```

### Development with Local Pikku

```bash
npm create pikku@latest -- --template express-middleware --name test-app --package-manager yarn --yarn-link /path/to/pikku --install
```

### Starter Template

```bash
npm create pikku@latest -- --template starter --frontend app --name my-app
```

## Features

The CLI automatically filters files based on the template's supported features:

- **HTTP**: REST API endpoints and HTTP handlers
- **Scheduled**: Cron-like scheduled task execution
- **Channels**: WebSocket-like real-time communication
- **SSE**: Server-Sent Events for streaming
- **Queue**: Background job processing
- **MCP**: Model Context Protocol endpoints
- **Full-stack**: Complete web applications

Only files relevant to the selected template's features will be included in your project.

## Development

For local development and testing:

```bash
# Build the package
yarn build

# Test with a specific template
node ./dist/index.js --template express-middleware --name test-app --install
```
