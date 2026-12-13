# contributing

thanks for helping. this is a student project, so small and friendly changes are the best kind.

## getting set up

see the "run it on your own computer" section of the [readme](README.md).

## before you open a pull request

- `cd engine && cargo test` passes
- `cd web && npm test` passes
- the site still works with no web fonts and no inline scripts or styles (the security policy blocks them)
- wording stays plain and kind. write for a student, not a developer

## adding a database

1. add an entry to the list in `engine/src/connectors.rs`.
2. write a function that turns the database's response into `Record`s.
3. if it needs an api key, mark it `key_required` and read the key from an environment variable.
4. check that its results come out with sensible dates, kinds and authors.

## style

rust follows `cargo fmt`. front end code is plain es modules with no build step. commit messages say what changed and why in a sentence or two.
