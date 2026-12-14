# ADR-0012: NestJS 11 with CommonJS in apps/api

- Status: Accepted
- Date: 2026-12-15

## Context
NestJS 12 ships only ES modules. ADR-0001 chooses Jest for the API, and Jest's ES module support is still experimental. TypeScript 7 is not yet supported by typescript-eslint or ts-jest.

## Decision
- `apps/api` uses NestJS 11 and compiles to CommonJS with `module: nodenext`, on TypeScript 5.9.
- ES-module-only packages (pg-boss, mupdf) are loaded with a dynamic `import()`. Unit tests inject a fake instead of loading them; integration tests run the built processes.

## Consequences
Moving to NestJS 12 is a separate piece of work that also changes the test runner setup.
