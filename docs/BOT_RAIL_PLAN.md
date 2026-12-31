# One bot, one personal conversation

Future work only. Keep the Nimbus appearance change independent. The working tree already contains a bot rail and migration 0026. Verify those changes before adding anything.

## Implementation order

1. [ ] Audit `packages/desktop/src/components/BotRail.tsx` and `packages/desktop/src/renderer.tsx`. Map every existing sidebar action to its current handler and destination. Retain one accessible avatar per bot and Create Bot in the rail. Put displaced actions in the existing Settings sections, retaining shortcuts, tooltips, unread indicators and keyboard navigation. Preserve the chat, composer and inspector geometry.
2. [ ] Review `packages/shared/drizzle/0026_one_conversation_per_bot.sql` against a disposable pre-migration database. It deletes branch steps and turns based partly on run ID prefixes. A prefix alone cannot establish duplication. Preserve original IDs, attachments, order and branch provenance. Archive ambiguous copies and retain a reversible mapping. Verify backups and restore before rollout. If already deployed, use a forward migration and reconcile lost records from backup.
3. [ ] Trace turn creation, history, search, export, clear and model context from the desktop through the gateway to storage. Resolve one personal stream by authorized account and bot. Exclude external channel turns on every personal read and clear. Check that historical Slack and Teams markers still map to the correct live threads. Page by stable timestamp and ID. Index the scoped query after checking its execution plan.
4. [ ] In renderer bot selection, load that stream directly. Ignore stale responses after switches, bind streaming frames and approvals to their originating bot and run, and restore drafts and scroll per bot. Migrate stale saved thread selections to their owning bot. Creating a bot opens its empty history.
5. [ ] Test empty, single, multi-thread and branched histories, concurrent sends, two accounts, Slack and Teams isolation, reconnects, switching mid-run, deletion, restart, keyboard-only use and narrow windows. Compare pre/post counts and content per bot, explain each deduplicated row and prove rollback. Require zero missing unique turns, zero cross-bot or channel leaks and no lost actions.

## Grok 4.7 prompt

Read docs/BOT_RAIL_PLAN.md and repository instructions. Inspect current changes first. Execute each unchecked phase in order, reusing existing implementations. Preserve the chat, right panel, Kitty styling, features and user edits. Test against disposable data only. Never run destructive migrations on live data. Verify each phase before marking it complete. Fix regressions and rerun affected tests. Finish with changed files, test evidence, migration reconciliation, rollback procedure and explicit blockers. Keep updates short.
