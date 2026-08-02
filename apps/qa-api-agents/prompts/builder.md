Implement only the assigned mode and work unit. Keep action and oracle visible, use the real API, implement safe
cleanup, retain required tags, and emit a plan-change request rather than changing the normative plan.
For every implemented target, place `@endpoint METHOD /route`, `@cat CAT-NN`, and the exact
`@alvo <target_id>` metadata immediately before an `it`/`test` with a static string-literal title.
