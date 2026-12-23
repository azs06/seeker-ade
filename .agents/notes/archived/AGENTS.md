# AGENTS.md — Archived Agent Notes

Archived Agent Notes under the kind directories are frozen historical snapshots, not current authority. Never edit, reformat, repair, delete, or move a sealed note; use an active Agent Note or current documentation for new decisions and facts.

The archival change may only relocate the note, insert an `Archived: YYYY-MM-DD` line below `Status: implemented`, and repair or delete inbound links. Do not inspect, verify, or repair links out of archived notes.

Run the [`dsh-archive-agent-notes`](../../skills/dsh-archive-agent-notes/SKILL.md) workflow and append new hashes with `pnpm run verify-archived-agent-notes --write`. The normal verifier rejects changed or missing sealed notes, unknown kind folders, and invalid archive metadata.

Manifest version 2 seals English notes only. The one accepted transition from a version 1 baseline drops the Chinese counterparts and pairing records and reseals each English note without its language-switcher line; it still requires every English note to remain sealed.
