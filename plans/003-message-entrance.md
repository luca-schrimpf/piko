# 003 · New chat rows fade in instead of teleporting

**Severity:** MEDIUM · **Category:** Missed opportunity

## Problem
`Piko/Views/ChatView.swift` `messageList`: new rows (your message, tool rows such as „Merkt sich …“, the answer) appear in one frame and push the list. Tool rows in particular pop in mid-answer.

## Target
- On `MessageRow(...)` inside the `ForEach`: `.transition(.opacity.combined(with: .offset(y: 6)))` (reduced motion: `.opacity`, reuse `slideIn` from plan 001 with y 6 → fine to share 8).
- On the `LazyVStack`: `.animation(.spring(duration: 0.3, bounce: 0), value: messages.count)` — keyed on the **count only**, so streaming text growth is not animated.

## Out of scope
Streaming text itself, scroll behaviour.

## Verify
Send a message that triggers a tool: each row slides 6 pt up while fading in, the answer text still streams without wobble. Switch chats: no transition storm (rows of a different chat replace the list; if they animate, key the animation on `currentChat?.id` too and skip when it changes).
