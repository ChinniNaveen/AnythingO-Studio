# Security Policy

## Local-First Security Model
AnythingO Studio is designed as a **local-first** desktop application:
- **Zero telemetry / zero default remote backend:** Open-source builds do not phone home to any hosted backend or Supabase project.
- **Encrypted credentials:** Provider API keys are encrypted at rest via Electron `safeStorage` (OS keystore / Windows DPAPI) and are only ever sent to their plugin's declared official HTTPS host.
- **Path containment:** File reads, media streaming (`flows-media://`), and agent MCP tools enforce `realpath()` project-root containment and reject UNC/traversal paths.
- **Explicit confirmation:** Workflow steps that execute local programs require explicit user confirmation before running.

## Reporting a Vulnerability
Please **do not** open a public GitHub issue for security vulnerabilities (such as path traversal, RCE, credential leakage, or CSP bypasses).

Instead, report vulnerabilities privately via GitHub Security Advisories (**Security → Advisories → Report a vulnerability**) on this repository. Include:
1. A clear description of the issue and affected files/versions.
2. Minimal reproduction steps or a proof-of-concept test.
3. Any suggested fix or mitigation.

We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.
