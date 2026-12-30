# Side chats

Codex-style **side chats** forked from your main conversation: investigate, ask questions, or explore ideas without disrupting the main thread — then send findings back to main when ready.

## What it adds

- **New side chat** (button in the main composer and command `rock3r.side-chats.new`): forks the main conversation at its latest entry into a new side-chat tab and opens it right beside main.
- **Side-conversation policy**: forked side chats inherit the conversation history as reference context only — they are instructed not to resume the parent's active task and to avoid mutations unless you explicitly ask for a change.
- **Send last answer to main**: inside any side-chat composer, sends the side chat's newest answer back into the main conversation as your message (`From side chat "<name>": …`).
- **Prompt mini toolbar**: hover over (or long-press on touch devices) any user prompt inside the transcript timeline to see:
  - **when** it was sent,
  - **Copy** (copies the prompt text),
  - **Fork** (creates a new side chat forked directly at that prompt).
  Answers already have their own Copy / Quote / time row, so the toolbar is prompts-only and only appears within the visible transcript bounds.
