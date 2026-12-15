# 001 · Reduced motion in the chat

**Severity:** MEDIUM · **Category:** Accessibility · **Base:** no git repo (state of 13.12.2026)

## Problem
`Piko/Mascot/GhostView.swift` honours `accessibilityReduceMotion`, but the chat does not:
- `Piko/Views/ChatView.swift` ~L305/L312: approval card and error banner enter with `.opacity.combined(with: .offset(y: 8))` / `offset(y: 6)`.
- ~L268/L271: `withAnimation(.spring(duration: 0.35, bounce: 0)) { proxy.scrollTo("bottom", …) }` animates scrolling on every new message.

## Target
With *Reduce Motion* on: keep the opacity fades (they aid comprehension), drop movement.
1. In `ChatView` add `@Environment(\.accessibilityReduceMotion) private var reduceMotion`.
2. Add a helper `private var slideIn: AnyTransition { reduceMotion ? .opacity : .opacity.combined(with: .offset(y: 8)) }` and use it for the approval card, attachment chips and error banner (error banner keeps y 6 → just use 8 everywhere for consistency).
3. Scroll: `withAnimation(reduceMotion ? nil : .spring(duration: 0.35, bounce: 0)) { … }` in both `onChange` handlers.

## Out of scope
GhostView, other views.

## Verify
System Settings → Accessibility → Display → Reduce Motion on: the approval card fades in place, new messages jump to the bottom without a scroll animation. Off: unchanged.
