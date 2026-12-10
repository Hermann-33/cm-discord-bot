# ADR-0020 — Weekly Drop information board

Status: Accepted for feature-branch implementation; release pending.

The bot maintains one opt-in Components V2 message. The website remains authoritative for eligibility, draws, awards and webhook notifications. The only new operations are weekly-drop.current.read and weekly-drop.results.read, signed by the existing client. No new commands, mutations or direct database connection.

The staged origin is explicitly allowlisted; its bypass header is scoped only to these two requests, with redirects rejected. Production never receives that header. Credentials are environment-only. The feature is default off; invalid configuration or refresh failure does not terminate the bot.

The configured guild, channel, bot author and board marker are checked before edits. Explicit bootstrap checks recent history and refuses ambiguous or potentially hidden prior boards. No automatic replacement. Refresh independently every five minutes; omit stale identities on read failure, suppress mentions, and compare rendered payload before editing. Discord write failure can leave stale content; operator must investigate.

Local and live acceptance is pending; do not merge or deploy until authorized.
