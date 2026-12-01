# Live X probe — 2026-12-01

Read-only inspection of the signed-in X web app to refresh `core/selectors.js`.
No text was entered, no post was published and no scheduled post was confirmed.
The schedule dialog was dismissed with Escape.

The probe used the `browse` browser bridge on a normal Chrome profile. Account
handles, post text and media URLs are deliberately omitted.

## What changed

X has removed almost every `data-testid` attribute the legacy selectors relied
on. On the home timeline the only remaining test ids were
`premium-signup-tab` and `SearchBox_Search_Input`.

| Old selector | 2026-12-01 reality |
| --- | --- |
| `article[data-testid="tweet"]` | `article` (8 on the home timeline) |
| `[data-testid="tweetText"]` | `div[lang][dir="auto"]` (exactly 1 per article) |
| `[data-testid="tweetPhoto"]` | `video[poster*="/media/"], img[src*="/media/"]` |
| `[data-testid="videoPlayer"]` | `video[poster*="amplify_video_thumb"], img[src*="amplify_video_thumb"]` |
| `[data-testid="tweetTextarea_0"]` | `textarea[aria-label="What's happening?"]` |
| `[data-testid="tweetButton"]` | `form button:not([aria-label])` (exactly 1: the primary Post button) |
| `[data-testid="scheduleOption"]` | `button[aria-label="Schedule post"]` |
| `[data-testid="AppTabBar_Profile_Link"]` | `a[aria-label="Profile"]` |
| `[data-testid="SideNav_AccountSwitcher_Button"]` | `button[aria-label="Account menu"]` |
| `[data-testid="like"]` | `button[aria-label$=". Like"]` (label like `1783 Likes. Like`) |
| `[data-testid="unlike"]` | `button[aria-label$=". Unlike"]` |

`a[href*="/status/"]` still works. Each article carries two: the timestamp link
and an `/analytics` link.

Every media post now contains a `<video>` element, including photo posts. The
poster URL is the reliable discriminator: `amplify_video_thumb` for video,
`/media/` for a photo. `video` alone is not a video-only signal any more.

## Schedule picker

The legacy six `<select id="SELECTOR_1..6">` controls are gone. The dialog is a
custom calendar:

| Part | Selector |
| --- | --- |
| Dialog | `[role="dialog"]` |
| Month trigger | `[role="dialog"] button[data-slot="xds-menu-trigger"]` (`aria-haspopup="menu"`) |
| Previous / next month | `button[aria-label="Previous month"]`, `button[aria-label="Next month"]` |
| Calendar grid | `[role="dialog"] [role="grid"]` |
| Day | `[role="dialog"] [role="grid"] button[aria-label]` (`Tuesday, December 1, 2026`; past days disabled) |
| Time input | `[role="dialog"] input[type="time"]` (`aria-label="Enter a time"`) |
| Time list | `[role="dialog"] [role="listbox"][aria-label="Time"]` |
| Time option | `[role="dialog"] [role="listbox"][aria-label="Time"] [role="option"]` (15-minute steps) |
| Confirm | `[role="dialog"] button[data-slot="xds-button"].bg-btn-primary` |

The dialog also shows a timezone label such as `GMT+1`; it is text, not an input.

## Compose modal and reply composer

`https://x.com/compose/post` opens a `[role="dialog"]` titled `Create post`.

| Part | Selector |
| --- | --- |
| Dialog | `[role="dialog"]` |
| Composer form | `[role="dialog"] form` |
| Text box | `[role="dialog"] form textarea[aria-label="What's happening?"]` |
| Submit | `[role="dialog"] form button.bg-btn-primary` (text `Post`, disabled while empty) |
| Drafts | a plain `button` labelled `Drafts` (no stable attribute) |

The inline home composer and the modal share the same `aria-label`, so a
`[role="dialog"] form` scope is needed to disambiguate. The status page reply
box is `textarea[aria-label="Post your reply"]` with a submit button whose text
is `Reply`.

## Account menu

| Part | Selector |
| --- | --- |
| Trigger | `button[aria-label="Account menu"]` |
| Menu | `[role="menu"]` |
| Add account | `a[role="menuitem"][href*="mode=login"]` |
| Log out | `a[role="menuitem"][href="/logout"]` |

A single-account session lists only "Add an existing account" and "Log out", so
there is no in-menu account list to read.

## Engagement buttons

| Part | Selector |
| --- | --- |
| Like | `button[aria-label$=". Like"]` (label like `1793 Likes. Like`) |
| Repost | `button[aria-label$=". Repost"]` |
| Bookmark | `button[aria-label$=". Bookmark"], button[aria-label="Bookmark"]` |
| Share | `button[aria-label="Share"]` |

The unlike and remove-bookmark labels were not observed because that would mean
changing account state, so they remain guesses with test-id fallbacks.

## Still unverified

- The account-switcher menu contents with two or more accounts.
- Harvesting a status page with a quoted post or a link card (none appeared).
- Submit detection after a post and the Unsent Posts check.
- Whether the picker timezone follows the account or the browser.

These need another read-only pass and, for publishing, a real user action.
