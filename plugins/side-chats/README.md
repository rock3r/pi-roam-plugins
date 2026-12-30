# Side chats

Codex-style **side chats** forked from your main conversation: investigate, ask questions, or explore ideas without disrupting the main thread — then send findings back to main when ready.

## What it adds

- **New side chat** (button in the main composer and command `rock3r.side-chats.new`): forks the main conversation at its latest entry into a new side-chat tab and opens it right beside main.
- **Side-conversation policy**: forked side chats inherit the conversation history as reference context only — they are instructed not to resume the parent's active task, not to spawn sub-agents, and to keep to non-mutating exploration unless you explicitly ask for a change.
- **Send last answer to main**: inside any side-chat composer, sends the side chat's newest answer back into the main conversation as your message (`From side chat "<name>": …`).
- **Message mini toolbar**: hover over (or long-press on touch devices) any user prompt or agent answer to see:
  - **when** it was sent/completed,
  - **Copy** (copies exact Markdown source for answers, or prompt text for user messages),
  - **Fork** (creates a new side chat forked directly at that message).
