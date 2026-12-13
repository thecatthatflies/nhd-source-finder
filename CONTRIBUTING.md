# Contributing

Thanks for helping. This is a student project, so small and friendly changes are the best kind.

## Getting set up

See the "Run it on your own computer" section of the [README](README.md).

## Before you open a pull request

- `cd engine && cargo test` passes
- `cd web && npm test` passes
- The site still works with no web fonts and no inline scripts or styles (the security policy blocks them)
- Wording stays plain and kind. Write for a student, not a developer

## Adding a database

1. Add an entry to the list in `engine/src/connectors.rs`.
2. Write a function that turns the database's response into `Record`s.
3. If it needs an API key, mark it `key_required` and read the key from an environment variable.
4. Check that its results come out with sensible dates, kinds and authors.

## Style

Rust follows `cargo fmt`. Front end code is plain ES modules with no build step. Commit messages say what changed and why in a sentence or two.
