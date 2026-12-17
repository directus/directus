---
'@directus/api': major
'@directus/types': major
'@directus/sdk': major
'@directus/system-data': major
'@directus/app': patch
---

Removed the `system-prompt` MCP tool, which handed AI clients a persona prompt. The AI Assistant in the app keeps its own system prompt setting.

::: notice

Removed the `mcp_system_prompt_enabled` and `mcp_system_prompt` settings, and dropped their columns from `directus_settings` through a migration. Any custom MCP system prompt saved there is deleted. To keep that text, copy it before upgrading.

:::
