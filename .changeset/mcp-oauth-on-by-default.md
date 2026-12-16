---
'@directus/api': major
'@directus/env': major
'@directus/app': patch
---

Turned MCP OAuth on by default, with clients identifying themselves through a metadata URL (CIMD). Kept dynamic client registration off and MCP itself opt-in.

::: notice

Enabled MCP OAuth and CIMD for every project, including existing ones, through a migration and new `MCP_OAUTH_ENABLED` and `MCP_OAUTH_CIMD_ENABLED` defaults of `true`. To keep OAuth off, set `MCP_OAUTH_ENABLED=false`, or turn it off again in Settings → AI. MCP OAuth was also kept off, with a startup warning that names the problem, when `PUBLIC_URL` isn't a full URL.

:::
