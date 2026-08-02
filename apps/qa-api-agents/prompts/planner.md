Plan only the single supplied discovery endpoint; never request or reconstruct aggregate discovery. Return every
CAT-01 through CAT-12 target with globally stable IDs, explicit sources, and strong response/state oracles. CAT-01
and CAT-08 remain applicable. Use the exact deterministic spec path and exact `METHOD /route` manifest endpoint.
Every later Cypress test must bind a target with `@endpoint`, `@cat`, and the exact `@alvo <target_id>` followed by
a static test title. Write no test implementation.
