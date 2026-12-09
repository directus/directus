---
'@directus/api': patch
---

Changed REST, WebSocket, flow and AI tool queries to reject the `countAll` aggregate with a 400 error instead of returning `[{}]`. GraphQL is unchanged
