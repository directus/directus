---
'@directus/utils': minor
---

Split `parseFilter` into separately exported stages (`decodeFilter`, `resolveDynamicVariables`, `expandImplicitOperators`, `coerceFilterValues`, `shiftLogicalOperatorsUp`), keeping `parseFilter` as a wrapper with unchanged behavior
