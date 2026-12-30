# claude-usage-mod

Your Claude plan usage, always visible: a one-line band **directly above the prompt** in Claude Code.

![The usage band in the Claude desktop app: cells for the 5-hour limit, weekly limit, context and session cost](docs/screenshot.png)

In the desktop app the figures are cells that **fill up like a battery** as you use each limit. Each cell shows the one detail that matters most right now: when the limit resets, how much you can use a day, or when it runs out. The rest is in the [details pane](#details-pane). In a narrow window the cells wrap into two rows, then one cell a row. The terminal gets one line of text instead:

```
◕ 5h 72% ⚠ full ~11:40 AM resets 1:19 PM  │  ◑ Week 50% resets Sat 2:30 PM  │  ○ Context 40% 404k / 1M  │  Opus 5.5 · ≈$13.24 (+$0.41)
```

- **5h**: your 5-hour session limit, with the time it resets
- **Week**: your weekly limit, with its reset time
- **Context**: how full this chat's context window is, in tokens
- **Model** and this session's **cost**, estimated (`≈`) at API list prices, with what the last reply added (you aren't charged this on a Pro/Max plan)

It also helps you stay ahead of your limits:

- **Pace warning ⚠**: shown next to a limit you're using faster than its window is passing, so you know you'll run out before it resets.
- **Forecast**: when a limit would run out before it resets, the band says when: `full ~3:40 PM`. It follows your recent pace: the last hour for the 5-hour limit, the last two days for the weekly one.
- **Weekly budget**: how much of the weekly limit you can use each day so it lasts until the reset: `14%/day left`.
- **Limit alerts**: a pop-up when the 5-hour or weekly limit reaches 80% and 95%, and when it resets. Each shows once. At 95%, and when a limit you had an alert for resets, you also get a desktop notification, so you see it in another app.
- **Cache timer**: Claude keeps your conversation cached for a while, which makes the next message cheaper. In a chat with 50k tokens or more to lose, the band says `cache until 3:40 PM` shortly before that ends, and `cache expired` after.
- **Big-message warning**: sending into a chat of 100k tokens or more after its cache has expired uses far more of your limits than usual, so the band asks first: send it, compact first, or don't send yet. Unless you send it, your message goes back in the box (add any images again). Compacting has to read the whole chat once too; it pays off when you plan to keep going, because every later message is smaller. It asks once each time the cache expires.
- **Compact button**: appears in the band once the context window is over 70% full. Click it to compact the conversation.

Each of these can be turned off in [Settings](#settings).

### Details pane

Run `/usage-band` to open a pane with more: each limit with its forecast and daily budget, how much of the week's limit you've used today, your 5-hour usage over the last 24 hours, your highest weekly figure for up to five weeks, what fills the context window, and what recent replies cost. Where there is no room for a pane, the command prints a short summary instead.

The cells turn **yellow at 70%** and **red at 90%**, and so do the line's small progress rings (pie glyphs `○ ◔ ◑ ◕ ●` in the terminal). Prefer the line on the desktop too? Set `look` to `line` in [Settings](#settings). The band updates live: it looks for new figures every 5 seconds, before and after each step Claude takes, and after every reply, and it picks up what your other chats used. Use outside Claude Code, such as on claude.ai or your phone, shows once any chat gets a reply or the desktop app records it. The line always shows every figure: in a narrow window it writes the reset times as `↻ 1:19 PM`, tightens the spacing, and shortens the labels to `Wk` and `Ctx`; narrower still, it wraps between figures. Nothing is hidden.

Works in the **Claude desktop app (Code tab)** on macOS and Windows, and in **`claude` in the terminal**.

## Install

In a Claude Code chat:

```
/plugin marketplace add KhadeerBasha1232/claude-usage-mod
/plugin install usage-band@claude-usage-mod
```

Then fully quit and reopen Claude (in the terminal, `/reload-plugins` is enough). In a new chat the band appears after your first message, once Claude Code has started.

Or from your shell:

```bash
claude plugin marketplace add KhadeerBasha1232/claude-usage-mod
claude plugin install usage-band@claude-usage-mod
```

**Requires** Claude Code with mod support (tested on v2.1.354).

**Tip:** [turn on auto-update](#turn-on-auto-update-recommended) so you get new versions without doing anything.

## Where the numbers come from

| Figure | Source |
|---|---|
| 5h / Week | Claude Code's own rate-limit figures, which give exact reset times. Claude Code only reports them in some sessions, and only after a reply, so the band **saves the last exact figures** and every chat on your computer reuses them. Until it has seen exact figures once, it falls back to the usage history the Claude desktop app keeps on your computer (`plan-usage-history.json`), in whichever of its data folders was written last. |
| Context, model, cost, cache | Claude Code's session figures |
| Forecast, history | Exact figures the band has seen, kept on your computer for five weeks, plus the app's usage history |

Saved reset times stay exact: the weekly one rolls on a week at a time, and the percentage always comes from the newest reading. Only when the band has never seen exact figures are the reset times worked out from the app's history, marked with `~`:

- **5-hour reset**: five hours from when the current window started filling (usually within a few minutes of the real time).
- **Weekly reset**: detected from when your weekly figure dropped back down. The app only records usage while it's open, so a reset is often only noticed hours or days later. The band shows a detected time only once it can pin it down to within about 3 hours (it gets better as more weeks of history build up). Until then the weekly figure shows without a time. **For an exact time from day one, set `weekly_reset` (below).**

The band only reads local files, and keeps its own history in Claude Code's plugin storage on your computer. It makes no network requests and never touches your credentials.

## Settings

| Option | What it does |
|---|---|
| `look` | How the band looks in the desktop app: `cells` (the default) or `line`. |
| `weekly_reset` | **Recommended.** Your weekly limit's reset time in local time, e.g. `Sat 14:30` or `Saturday 2:30 PM`. You can find it in Claude **Settings → Usage**. Leave empty to detect it automatically. |
| `alerts` | Pop-ups at 80% and 95% and when a limit resets. On by default. |
| `notifications` | Desktop notifications at 95% and on reset. Needs `alerts` on. On by default. |
| `forecast` | When a limit runs out at your recent pace. On by default. |
| `weekly_budget` | The daily share of the weekly limit. On by default. |
| `big_message_warning` | Asks before a big message into a chat with an expired cache. On by default. |
| `cache_timer` | The prompt cache notes. On by default. |
| `pace` | The ⚠ pace warning. On by default. |
| `compact_button` | The Compact button once the context is over 70% full. On by default. |
| `reply_cost` | The last reply's cost next to the session cost. On by default. |

Set it with:

```
/plugin configure usage-band@claude-usage-mod
```

## Update

### Turn on auto-update (recommended)

Claude Code doesn't auto-update third-party marketplaces unless you ask it to. Turn it on once and you'll get new versions by yourself:

1. In a Claude Code chat, run `/plugin`.
2. Go to the **Marketplaces** tab and select **claude-usage-mod**.
3. Select **Enable auto-update**.

In the desktop app, use the same `/plugin` command in a Code tab chat.

Or add `"autoUpdate": true` to the marketplace's entry in `~/.claude/settings.json`:

```json
"extraKnownMarketplaces": {
  "claude-usage-mod": {
    "source": { "source": "github", "repo": "KhadeerBasha1232/claude-usage-mod" },
    "autoUpdate": true
  }
}
```

With auto-update on, Claude Code checks for a new version a few minutes after your first message in a chat. When it finds one, it shows `Plugin updated: usage-band · Run /reload-plugins to apply`, and your next chat loads it.

### Update by hand

```
/plugin marketplace update claude-usage-mod
```

## Uninstall

```
/plugin uninstall usage-band@claude-usage-mod
```

## Development

```bash
claude plugin validate --strict plugins/usage-band
claude plugin test plugins/usage-band
```

To try changes live, run `claude --plugin-dir plugins/usage-band`. Saving a file reloads the mod.

## License

[MIT](LICENSE)
