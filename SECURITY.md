# Security policy

Buzzillion tracks security fixes on `main`. Report a suspected vulnerability privately to the repository owner through a trusted channel. If GitHub offers a **Report a vulnerability** button in the repository Security tab, use that form. Use issue templates for ordinary bugs.

Include the affected commit, impact, and enough detail to reproduce using your own test data. Redact credentials, session cookies, email addresses, and other personal data. Coordinate public disclosure with the maintainer after a fix is available.

The Supabase secret key belongs only in server-side deployment settings or `.env.local`. If a credential is exposed, revoke or rotate it with its provider and notify the maintainer. Review [ARCHITECTURE.md](ARCHITECTURE.md#accounts-data-boundaries-and-persistence) for authorization and persistence boundaries.

## Private beta operations

Beta admission is separate from the player session. Use hosted invitation-only mode, explicitly configured HTTPS origins, and server-only privileged keys. Record invite revocations, access-control incidents, and deployment revisions in the operator runbook. Provider-side signup and email delivery require separate configuration.

Use [PRODUCTION_CHECKLIST.md](PRODUCTION_CHECKLIST.md) for launch gates, [DEPLOYMENT.md](DEPLOYMENT.md) for environment setup, and [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) for credential rotation and data recovery.
