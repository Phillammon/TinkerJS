# TinkerJS

TinkerJS is a KoL crafting bot. Its player balances and chat-beacon timestamp are
stored in a local SQLite database.

## Run with Docker Compose

1. Copy `.env.example` to `.env` and set `KOL_USER` and `KOL_PASS`.
2. Build and start the bot:

   ```sh
   docker compose up --build -d
   ```

Compose stores the database in the persistent `tinker-data` volume. Back up
that volume to preserve the bot's state.

## Import historical JSON state

The importer accepts the existing JSON format with `daily` and `banked` maps.
It replaces the craft balances in the configured database and imports the
union of player IDs in those maps. Run it before starting the bot; importing
again replaces the current balances.

To import the repository's historical state into the Compose database:

```sh
docker compose run --rm \
  --volume "$PWD/tinker_crafts.json:/app/import/tinker_crafts.json:ro" \
  --entrypoint node app \
  dist/import-state.js /app/import/tinker_crafts.json
```

For a local installation, set `DATABASE_FILE` if needed and run:

```sh
npm run build
npm run import-state -- /path/to/tinker_crafts.json
```

The import validates the file and applies all balance changes in a transaction.
By default, the database path is `./data/tinker.sqlite`.
