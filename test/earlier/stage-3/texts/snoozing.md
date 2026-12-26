<!-- until-stage-4: snoozing -->
## Keeping T3 quiet
T3 alerts me whenever a turn ends. Until the app takes care of that, keep it quiet by hand with `t3_thread_organize`: action `snooze`, and the time in `snoozedUntil`.
- **Threads you start:** snooze each one for 60 minutes right after you start or message it, because a message ends the snooze. Do it again at each check while it's still working.
- **This thread:** right before you end a turn that I didn't start and that has nothing for me, snooze it for 2 minutes. When you need me, or when I wrote the message, don't snooze it, so the alert reaches me.
- Let a snooze run out by itself. Don't use `unsnooze`, don't set an earlier time, and don't renew it once the turn has ended. T3 could send the alert after all.
- If T3 refuses because a message or a permission request is waiting, leave it.
<!-- /until-stage-4 -->
