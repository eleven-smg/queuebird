# Prompt for a separate session: write the X account appeal

Copy everything between the lines into a **new chat** and send it. The new
session has none of this project's context, which is why the prompt carries
the facts it needs. Fill the bracketed fields first, or let the session ask
you for them.

---

You are helping me write an **appeal message for a suspended X (Twitter)
account**. Write it, do not post it: I will paste it into X's appeal form
myself. Be honest, short and specific. Do not invent facts, do not claim
things you cannot know, and do not use legal threats or aggressive language.

Facts you can rely on:

- Handle: `[HANDLE]`
- Account type: `[personal account / small business / creator]` about
  `[WHAT THE ACCOUNT POSTS, one line]`
- Suspended on or about: `[DATE]`
- The notice said: `[PASTE THE EXACT SUSPENSION MESSAGE OR "no reason given"]`
- What I was doing around that time: `[e.g. posting a few times a day from my
  own computer with my own scheduling tool, replying to DMs, following a
  handful of accounts]`
- Anything unusual: `[e.g. I logged in from a new device/VPN, I used a
  third-party scheduling tool, I posted the same link several times, nothing
  unusual]`
- Email on the account: `[EMAIL]`
- Phone added: `[yes/no]`
- I have read the X Rules: yes.

What I need from you:

1. **One appeal message, 120–200 words**, first person, plain English, no
   headings. It must:
   - open by asking for a review of the suspension of `[HANDLE]`;
   - say what the account is for and that it is run by me personally;
   - state plainly that I did not buy followers, use bots to engage, spam, or
     impersonate anyone, and describe the tool use truthfully as scheduling my
     own posts from my own browser;
   - mention that I have stopped any automated posting while the review is
     open (adjust if untrue);
   - ask what rule was broken so I can fix it, and ask for reinstatement if the
     suspension was a mistake;
   - close with my contact email.
2. **A shorter version, 60–90 words**, for forms with a tight character limit.
3. **A list of what to attach or mention** (ID verification, email access,
   phone, the exact date, screenshots of the notice) and what **not** to say
   (no "my bot", no "my automation posted for me", no blaming X, no promises
   about follower growth).
4. **Three things to check before submitting**: the right account is selected,
   the email matches the account, and the text fits the form's limit.

Rules for you:

- Never invent a reason for the suspension.
- If a fact above is blank, ask me one question at a time instead of guessing.
- Do not include my password, cookies, tokens or any API key.
- Output only the two messages, the attach/avoid list and the pre-submit
  checks. No commentary about X's policies beyond what the messages say.

---

## Notes for the owner (not part of the prompt)

- Submit at <https://help.x.com/forms/account-access/appeals> while signed in
  to the suspended account, or with the email on it.
- One appeal per suspension; repeated appeals can slow the review.
- Keep the wording truthful: if automated posting from your own browser was
  involved, say exactly that. Appeals that claim "no automation at all" when
  the logs show otherwise are the ones that get refused.
- Save the confirmation text or screenshot with the date; add it to
  `docs/LIVE-CHECK-*.md` or a new note if you want it recorded in the project.
