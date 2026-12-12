# Security

Specmoor runs on Atlassian Forge with no egress and no external services. Its scopes are listed in `manifest.yml`; every Rovo action and MCP tool checks the caller's own access to the work item, and caller identity comes from the Forge context, never from inputs.

To report a security issue, open an issue at https://github.com/SujitSaiY2007/Codegeist-2026/issues without exploit details, and we will reply with a private way to share them.
